import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/infrastructure/postgres.js');
const { redis } = await import('../src/infrastructure/redis.js');
const { clearUserAuthCache } = await import('../src/infrastructure/redis/userAuthCache.js');
const { usersRepository } = await import('../src/modules/users/repository.js');
const { propertiesRepository } = await import('../src/modules/properties/repository.js');
const { providersRepository } = await import('../src/modules/providers/repository.js');
const { servicesRepository } = await import('../src/modules/services/repository.js');
const { setReviewClock, resetReviewClock } = await import('../src/modules/reviews/service.js');
const { publishOutbox, setPublisher, SqsPublisher } = await import(
  '../src/modules/outbox/publisher.js'
);
const { setupQueues, purgeAllQueues } = await import('../src/infrastructure/sqs/setupQueues.js');
const { createSearchIndexConsumer } = await import(
  '../src/workers/consumers/searchIndexConsumer.js'
);
const { createNotificationConsumer } = await import(
  '../src/workers/consumers/notificationConsumer.js'
);
const { notificationsService, fakeMailer } = await import(
  '../src/modules/notifications/service.js'
);
const { searchService } = await import('../src/modules/search/service.js');
const { openSearchClient } = await import('../src/infrastructure/opensearch/client.js');
const { ensureAliasesExist } = await import('../src/infrastructure/opensearch/setupIndices.js');
const {
  getPropertiesIndexAlias,
  getServicesIndexAlias,
} = await import('../src/infrastructure/opensearch/mappings.js');
const { env } = await import('../src/config/env.js');
const { register, registry } = await import('../src/infrastructure/metrics/index.js');
const { checkAllInvariants } = await import('../scripts/verifyInvariants.js');

const metricsReg = registry || register;

async function waitFor(fn, { timeoutMs = 8000, intervalMs = 60 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

describe('Step 14C: Reviews for Completed Bookings, Aggregates, Search & Notifications', () => {
  const createdUserIds = [];
  const createdPropertyIds = [];
  const createdProviderIds = [];
  const createdServiceIds = [];
  const createdOrderIds = [];

  const osPrefix = env.OPENSEARCH_INDEX_PREFIX;
  const propsAlias = getPropertiesIndexAlias(osPrefix);
  const svcsAlias = getServicesIndexAlias(osPrefix);

  let searchConsumer = null;
  let notifConsumer = null;

  let adminUser;
  let hostUser;
  let providerUser;
  let customerA;
  let customerB;

  const uniqueEmail = () => `rev_${crypto.randomUUID().slice(0, 8)}@example.com`;

  async function createUser(role = 'CUSTOMER', firstName = undefined) {
    const email = uniqueEmail();
    const password = 'Password123!';
    let userId;

    if (role === 'ADMIN' || firstName === undefined) {
      const passwordHash = await bcrypt.hash(password, 10);
      const created = await usersRepository.createUser({
        email,
        role,
        firstName: role === 'ADMIN' ? (firstName || 'Admin') : null,
        fullName: role === 'ADMIN' ? (firstName || 'Admin') : null,
        passwordHash,
      });
      userId = created.id;
    } else {
      const reg = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email,
          password,
          role,
          full_name: firstName,
        });
      assert.equal(reg.status, 201);
      userId = reg.body.user.id;
    }
    createdUserIds.push(userId);

    const login = await request(app).post('/api/v1/auth/login').send({ email, password });
    assert.equal(login.status, 200);
    return {
      id: userId,
      email,
      role,
      token: login.body.accessToken,
    };
  }

  async function createTestProperty(host, { title, location = 'Goa', pricingMinor = 100000 } = {}) {
    const prop = await propertiesRepository.createProperty({
      hostId: host.id,
      title,
      description: `${title} waterfront retreat with spacious lawn`,
      location,
      capacity: 12,
      pricingMinor,
      currency: 'INR',
      amenities: ['wifi', 'pool'],
      status: 'ACTIVE',
    });
    createdPropertyIds.push(prop.id);
    return prop;
  }

  async function createTestService(provUser, { title, pricingMinor = 40000 } = {}) {
    let provider = await providersRepository.findByUserId(provUser.id);
    if (!provider) {
      provider = await providersRepository.createProvider({
        userId: provUser.id,
        businessName: `Events Co ${crypto.randomUUID().slice(0, 5)}`,
        bio: 'Premium event services',
      });
      createdProviderIds.push(provider.id);
    }

    const svc = await servicesRepository.createService({
      providerId: provider.id,
      title,
      description: `${title} gourmet event package`,
      category: 'catering',
      kind: 'exclusive',
      capacity: 50,
      priceMinor: pricingMinor,
      currency: 'INR',
      status: 'ACTIVE',
    });
    createdServiceIds.push(svc.id);
    return svc;
  }

  async function insertOrderWithItems({
    userId,
    status = 'CONFIRMED',
    startDaysOffset = -4,
    endDaysOffset = -1,
    items = [],
  }) {
    const startIso = new Date(Date.now() + startDaysOffset * 24 * 60 * 60 * 1000).toISOString();
    const endIso = new Date(Date.now() + endDaysOffset * 24 * 60 * 60 * 1000).toISOString();
    const during = `[${startIso},${endIso})`;
    const totalMinor = items.reduce((sum, item) => sum + item.unitPriceMinor * (item.quantity || 1), 0);

    const orderRes = await pool.query(
      `INSERT INTO orders (user_id, during, guest_count, total_amount_minor, currency, status)
       VALUES ($1, $2::tstzrange, 2, $3, 'INR', $4)
       RETURNING id`,
      [userId, during, totalMinor, status],
    );
    const orderId = orderRes.rows[0].id;
    createdOrderIds.push(orderId);

    const insertedItems = [];
    for (const item of items) {
      const itemRes = await pool.query(
        `INSERT INTO order_items (
           order_id, resource_type, resource_id, quantity, unit_price_minor, currency, title, pricing_unit
         )
         VALUES ($1, $2, $3, $4, $5, 'INR', $6, $7)
         RETURNING id, order_id, resource_type, resource_id, title`,
        [
          orderId,
          item.resourceType,
          item.resourceId,
          item.quantity || 1,
          item.unitPriceMinor,
          item.title,
          item.resourceType === 'PROPERTY' ? 'PER_DAY' : 'PER_UNIT',
        ],
      );
      const insertedItem = itemRes.rows[0];
      insertedItems.push(insertedItem);

      if (status === 'CONFIRMED' || status === 'HELD') {
        await pool.query(
          `INSERT INTO reservations (
             order_item_id, resource_type, resource_id, during, status, is_exclusive, quantity
           )
           VALUES ($1, $2, $3, $4::tstzrange, $5, $6, $7)`,
          [
            insertedItem.id,
            item.resourceType,
            item.resourceId,
            during,
            status,
            true,
            item.quantity || 1,
          ],
        );
      }
    }

    if (status === 'CONFIRMED') {
      await pool.query(
        `INSERT INTO payments (order_id, amount_minor, currency, status, provider_reference)
         VALUES ($1, $2, 'INR', 'SUCCESS', $3)`,
        [orderId, totalMinor, `prov_ref_${orderId.slice(0, 8)}`],
      );
    }

    return { orderId, items: insertedItems };
  }

  before(async () => {
    await setupQueues();
    await purgeAllQueues();
    setPublisher(new SqsPublisher());

    if (openSearchClient) {
      await ensureAliasesExist(openSearchClient, osPrefix);
    }

    searchConsumer = createSearchIndexConsumer({ waitTimeSeconds: 0, visibilityTimeoutSec: 5 });
    notifConsumer = createNotificationConsumer({ waitTimeSeconds: 0, visibilityTimeoutSec: 5 });
    searchConsumer.start();
    notifConsumer.start();

    adminUser = await createUser('ADMIN', 'Moderator');
    hostUser = await createUser('HOST', 'Vikram');
    providerUser = await createUser('PROVIDER', 'Meera');
    customerA = await createUser('CUSTOMER', 'Aarav Mehta');
    customerB = await createUser('CUSTOMER'); // no first_name -> defaults to Verified Guest
  });

  beforeEach(async () => {
    resetReviewClock();
    fakeMailer.reset();
    await redis.flushall();
    clearUserAuthCache();
  });

  after(async () => {
    resetReviewClock();
    try {
      await searchConsumer?.stop();
      await notifConsumer?.stop();

      if (createdOrderIds.length > 0) {
        await pool.query('DELETE FROM reviews WHERE order_id = ANY($1::uuid[])', [createdOrderIds]);
        await pool.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [createdOrderIds]);
      }
      if (createdPropertyIds.length > 0) {
        await pool.query('DELETE FROM properties WHERE id = ANY($1::uuid[])', [createdPropertyIds]);
        if (openSearchClient) {
          for (const id of createdPropertyIds) {
            await openSearchClient.delete({ index: propsAlias, id }).catch(() => {});
          }
        }
      }
      if (createdServiceIds.length > 0) {
        await pool.query('DELETE FROM services WHERE id = ANY($1::uuid[])', [createdServiceIds]);
        if (openSearchClient) {
          for (const id of createdServiceIds) {
            await openSearchClient.delete({ index: svcsAlias, id }).catch(() => {});
          }
        }
      }
      if (createdProviderIds.length > 0) {
        await pool.query('DELETE FROM providers WHERE id = ANY($1::uuid[])', [createdProviderIds]);
      }
      if (createdUserIds.length > 0) {
        await pool.query('DELETE FROM notifications WHERE user_id = ANY($1::uuid[])', [createdUserIds]);
        await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
      }
      await pool.query('TRUNCATE TABLE outbox, processed_events CASCADE');
      await purgeAllQueues();
    } finally {
      await pool.end();
      redis.disconnect();
    }
  });

  it('enforces BR-08 eligibility, input limits, control-char stripping, and parallel duplicate prevention', async () => {
    const prop = await createTestProperty(hostUser, { title: 'Eligibility Seaside Villa' });

    // 1. Non-confirmed order (HELD with past dates) -> rejected
    const heldOrder = await insertOrderWithItems({
      userId: customerA.id,
      status: 'HELD',
      startDaysOffset: -12,
      endDaysOffset: -10,
      items: [{ resourceType: 'PROPERTY', resourceId: prop.id, unitPriceMinor: 100000, title: prop.title }],
    });

    const heldRes = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ order_item_id: heldOrder.items[0].id, rating: 5, comment: 'Tried before confirm' });
    assert.equal(heldRes.status, 409);
    assert.equal(heldRes.body.error.code, 'ORDER_NOT_CONFIRMED');

    // 2. Cancelled order (even past end date) -> rejected
    const cancelledOrder = await insertOrderWithItems({
      userId: customerA.id,
      status: 'CANCELLED',
      startDaysOffset: -5,
      endDaysOffset: -2,
      items: [{ resourceType: 'PROPERTY', resourceId: prop.id, unitPriceMinor: 100000, title: prop.title }],
    });

    const cancelledRes = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ order_item_id: cancelledOrder.items[0].id, rating: 4 });
    assert.equal(cancelledRes.status, 409);
    assert.equal(cancelledRes.body.error.code, 'ORDER_NOT_CONFIRMED');

    // 3. CONFIRMED order whose end time is STILL in the future -> rejected
    const futureOrder = await insertOrderWithItems({
      userId: customerA.id,
      status: 'CONFIRMED',
      startDaysOffset: -1,
      endDaysOffset: 2,
      items: [{ resourceType: 'PROPERTY', resourceId: prop.id, unitPriceMinor: 100000, title: prop.title }],
    });

    const futureRes = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ order_item_id: futureOrder.items[0].id, rating: 5 });
    assert.equal(futureRes.status, 409);
    assert.equal(futureRes.body.error.code, 'BOOKING_NOT_COMPLETED');

    // 4. Completed CONFIRMED order: wrong user, wrong role, bad validation
    const completedOrder = await insertOrderWithItems({
      userId: customerA.id,
      status: 'CONFIRMED',
      startDaysOffset: -6,
      endDaysOffset: -3,
      items: [{ resourceType: 'PROPERTY', resourceId: prop.id, unitPriceMinor: 100000, title: prop.title }],
    });
    const orderItemId = completedOrder.items[0].id;

    const wrongCustomerRes = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerB.token}`)
      .send({ order_item_id: orderItemId, rating: 5 });
    assert.equal(wrongCustomerRes.status, 403);

    const hostRoleRes = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${hostUser.token}`)
      .send({ order_item_id: orderItemId, rating: 5 });
    assert.equal(hostRoleRes.status, 403);

    const badRatingRes = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ order_item_id: orderItemId, rating: 6 });
    assert.equal(badRatingRes.status, 400);

    const tooLongRes = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ order_item_id: orderItemId, rating: 5, comment: 'x'.repeat(1001) });
    assert.equal(tooLongRes.status, 400);

    const extraFieldRes = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ order_item_id: orderItemId, rating: 5, status: 'HIDDEN' });
    assert.equal(extraFieldRes.status, 400);

    // 5. Parallel duplicate submissions on SAME order_item_id -> strictly one 201 and one 409
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/v1/reviews')
        .set('Authorization', `Bearer ${customerA.token}`)
        .send({
          order_item_id: orderItemId,
          rating: 5,
          comment: 'Amazing \u0000\u0007\u001b stay <script>alert(1)</script>',
        }),
      request(app)
        .post('/api/v1/reviews')
        .set('Authorization', `Bearer ${customerA.token}`)
        .send({
          order_item_id: orderItemId,
          rating: 4,
          comment: 'Duplicate attempt',
        }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    const winner = r1.status === 201 ? r1 : r2;
    const loser = r1.status === 409 ? r1 : r2;
    assert.equal(loser.body.error.code, 'DUPLICATE_REVIEW');
    assert.equal(winner.body.review.reviewer_first_name, 'Aarav');
    assert.equal(winner.body.review.comment, 'Amazing  stay <script>alert(1)</script>');
    assert.equal(winner.body.review.user_id, undefined);
    assert.equal(winner.body.review.order_id, undefined);

    // Confirm atomic aggregate incremented strictly once
    const propRow = await propertiesRepository.findById(prop.id);
    assert.equal(Number(propRow.rating_count), 1);
    assert.equal(Number(propRow.rating_sum), Number(winner.body.review.rating));
  });

  it('supports atomic update within 14 days, rejects expired edits, customer delete, and ADMIN hide + audit log', async () => {
    const prop = await createTestProperty(hostUser, { title: 'Moderation Review Villa' });

    const orderA = await insertOrderWithItems({
      userId: customerA.id,
      status: 'CONFIRMED',
      startDaysOffset: -10,
      endDaysOffset: -7,
      items: [{ resourceType: 'PROPERTY', resourceId: prop.id, unitPriceMinor: 100000, title: prop.title }],
    });
    const orderB = await insertOrderWithItems({
      userId: customerB.id,
      status: 'CONFIRMED',
      startDaysOffset: -5,
      endDaysOffset: -2,
      items: [{ resourceType: 'PROPERTY', resourceId: prop.id, unitPriceMinor: 100000, title: prop.title }],
    });

    // Submit 2 reviews: Customer A (rating 3), Customer B (rating 5 -> sum=8, count=2, avg=4)
    const revARes = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ order_item_id: orderA.items[0].id, rating: 3, comment: 'Okay stay' });
    assert.equal(revARes.status, 201);
    const revAId = revARes.body.review.id;

    const revBRes = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerB.token}`)
      .send({ order_item_id: orderB.items[0].id, rating: 5, comment: 'Wonderful host!' });
    assert.equal(revBRes.status, 201);
    const revBId = revBRes.body.review.id;

    // Public listing: newest first, paginated, first-name only & privacy checks
    const listRes = await request(app).get(`/api/v1/properties/${prop.id}/reviews?page=1&limit=1`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.summary.rating_count, 2);
    assert.equal(listRes.body.summary.rating_avg, 4);
    assert.equal(listRes.body.pagination.total, 2);
    assert.equal(listRes.body.pagination.totalPages, 2);
    assert.equal(listRes.body.reviews.length, 1);
    assert.equal(listRes.body.reviews[0].id, revBId); // newest first
    assert.equal(listRes.body.reviews[0].reviewer_first_name, 'Verified Guest');
    assert.equal(listRes.body.reviews[0].email, undefined);
    assert.equal(listRes.body.reviews[0].user_id, undefined);
    assert.equal(listRes.body.reviews[0].order_id, undefined);
    assert.equal(listRes.body.reviews[0].order_item_id, undefined);

    // Verify order GET attaches owner review for UI editing
    const getOrderRes = await request(app)
      .get(`/api/v1/orders/${orderA.orderId}`)
      .set('Authorization', `Bearer ${customerA.token}`);
    assert.equal(getOrderRes.status, 200);
    assert.equal(getOrderRes.body.items[0].review.id, revAId);
    assert.equal(getOrderRes.body.items[0].review.status, 'VISIBLE');

    // Other customer cannot edit revA
    const otherEditRes = await request(app)
      .patch(`/api/v1/reviews/${revAId}`)
      .set('Authorization', `Bearer ${customerB.token}`)
      .send({ rating: 1 });
    assert.equal(otherEditRes.status, 403);

    // Customer A edits revA rating 3 -> 1 within 14 days => sum becomes 1+5=6, count=2, avg=3
    const editRes = await request(app)
      .patch(`/api/v1/reviews/${revAId}`)
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ rating: 1, comment: 'Updated after issue' });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.rating_summary.rating_sum, 6);
    assert.equal(editRes.body.rating_summary.rating_count, 2);
    assert.equal(editRes.body.rating_summary.rating_avg, 3);

    // 14-day window boundary: day 15 -> rejected with 409 REVIEW_EDIT_WINDOW_EXPIRED
    setReviewClock(() => new Date(Date.now() + 14 * 24 * 60 * 60 * 1000 + 60_000));
    const expiredEditRes = await request(app)
      .patch(`/api/v1/reviews/${revAId}`)
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ rating: 2 });
    assert.equal(expiredEditRes.status, 409);
    assert.equal(expiredEditRes.body.error.code, 'REVIEW_EDIT_WINDOW_EXPIRED');
    resetReviewClock();

    // Non-owner customer cannot delete revB
    const stealDelRes = await request(app)
      .delete(`/api/v1/reviews/${revBId}`)
      .set('Authorization', `Bearer ${customerA.token}`);
    assert.equal(stealDelRes.status, 403);

    // Customer A deletes own review (revA) -> status DELETED, aggregates become sum=5, count=1
    const ownerDelRes = await request(app)
      .delete(`/api/v1/reviews/${revAId}`)
      .set('Authorization', `Bearer ${customerA.token}`);
    assert.equal(ownerDelRes.status, 200);
    assert.equal(ownerDelRes.body.review.status, 'DELETED');
    assert.equal(ownerDelRes.body.rating_summary.rating_sum, 5);
    assert.equal(ownerDelRes.body.rating_summary.rating_count, 1);

    // Second delete rejected cleanly with 404 (no double subtraction)
    const ownerDelAgain = await request(app)
      .delete(`/api/v1/reviews/${revAId}`)
      .set('Authorization', `Bearer ${customerA.token}`);
    assert.equal(ownerDelAgain.status, 404);

    // ADMIN hides revB with reason -> status HIDDEN, audit row created, sum=0, count=0
    const adminHideRes = await request(app)
      .delete(`/api/v1/reviews/${revBId}`)
      .set('Authorization', `Bearer ${adminUser.token}`)
      .send({ reason: 'Violated community guidelines' });
    assert.equal(adminHideRes.status, 200);
    assert.equal(adminHideRes.body.review.status, 'HIDDEN');
    assert.equal(adminHideRes.body.rating_summary.rating_sum, 0);
    assert.equal(adminHideRes.body.rating_summary.rating_count, 0);

    const auditRes = await pool.query(
      `SELECT action, entity, entity_id, reason, before_state, after_state
       FROM audit_logs
       WHERE entity = 'REVIEW' AND entity_id = $1`,
      [revBId],
    );
    assert.equal(auditRes.rows.length, 1);
    assert.equal(auditRes.rows[0].action, 'REVIEW_HIDE');
    assert.equal(auditRes.rows[0].reason, 'Violated community guidelines');
    assert.equal(auditRes.rows[0].before_state.status, 'VISIBLE');
    assert.equal(auditRes.rows[0].after_state.status, 'HIDDEN');

    // Public list is now empty
    const afterListRes = await request(app).get(`/api/v1/properties/${prop.id}/reviews`);
    assert.equal(afterListRes.status, 200);
    assert.equal(afterListRes.body.reviews.length, 0);
    assert.equal(afterListRes.body.summary.rating_count, 0);
  });

  it('indexes rating_avg/rating_count to search (min_rating + sort=rating in OpenSearch & PG), sends owner notification, records metrics & passes invariants', async () => {
    const tag = crypto.randomUUID().slice(0, 6);
    const propHigh = await createTestProperty(hostUser, {
      title: `${tag} TopRatedEstate`,
      pricingMinor: 200000,
    });
    const propLow = await createTestProperty(hostUser, {
      title: `${tag} BudgetEstate`,
      pricingMinor: 100000,
    });
    const svcRated = await createTestService(providerUser, {
      title: `${tag} EliteCatering`,
      pricingMinor: 50000,
    });

    // Emit initial catalog events so search docs exist first
    await publishOutbox({ batchSize: 50 });

    const comboOrder = await insertOrderWithItems({
      userId: customerA.id,
      status: 'CONFIRMED',
      startDaysOffset: -7,
      endDaysOffset: -3,
      items: [
        { resourceType: 'PROPERTY', resourceId: propHigh.id, unitPriceMinor: 200000, title: propHigh.title },
        { resourceType: 'PROPERTY', resourceId: propLow.id, unitPriceMinor: 100000, title: propLow.title },
        { resourceType: 'SERVICE', resourceId: svcRated.id, unitPriceMinor: 50000, title: svcRated.title },
      ],
    });

    // Multi-item order: customer can review each item independently (propHigh=5, propLow=2, svcRated=4)
    const revPropHigh = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ order_item_id: comboOrder.items[0].id, rating: 5, comment: 'Five stars estate' });
    assert.equal(revPropHigh.status, 201);

    const revPropLow = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ order_item_id: comboOrder.items[1].id, rating: 2, comment: 'Needs maintenance' });
    assert.equal(revPropLow.status, 201);

    const revSvc = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ order_item_id: comboOrder.items[2].id, rating: 4, comment: 'Delicious food' });
    assert.equal(revSvc.status, 201);

    // Public service reviews endpoint check
    const svcReviewsRes = await request(app).get(`/api/v1/services/${svcRated.id}/reviews`);
    assert.equal(svcReviewsRes.status, 200);
    assert.equal(svcReviewsRes.body.summary.rating_count, 1);
    assert.equal(svcReviewsRes.body.summary.rating_avg, 4);
    assert.equal(svcReviewsRes.body.reviews[0].reviewer_first_name, 'Aarav');

    // Publish outbox -> search-index updates ratings in OpenSearch & notifications emails owners
    const published = await publishOutbox({ batchSize: 100 });
    const propReviewEvent = published.find(
      (e) => e.eventType === 'review.created' && e.aggregateId === revPropHigh.body.review.id,
    );
    const svcReviewEvent = published.find(
      (e) => e.eventType === 'review.created' && e.aggregateId === revSvc.body.review.id,
    );
    assert.ok(propReviewEvent);
    assert.ok(svcReviewEvent);

    // Wait for notifications sent once each to host (PROPERTY) and provider (SERVICE)
    await waitFor(async () => {
      const nHost = await notificationsService.listByEventId(propReviewEvent.eventId);
      const nProv = await notificationsService.listByEventId(svcReviewEvent.eventId);
      return (
        nHost.length === 1 &&
        nHost[0].status === 'SENT' &&
        nHost[0].user_id === hostUser.id &&
        nProv.length === 1 &&
        nProv[0].status === 'SENT' &&
        nProv[0].user_id === providerUser.id
      );
    });

    const hostSentEmail = fakeMailer.sentMessages.find(
      (m) => m.userId === hostUser.id && m.eventId === propReviewEvent.eventId,
    );
    assert.ok(hostSentEmail, 'Host received review.created email');
    assert.match(hostSentEmail.payload.message, /Aarav/);
    assert.match(hostSentEmail.payload.message, /5-star review/);
    assert.equal(hostSentEmail.payload.message.includes(customerA.email), false);
    assert.equal(hostSentEmail.payload.reviewerEmail, undefined);

    if (openSearchClient) {
      await waitFor(async () => {
        await openSearchClient.indices.refresh({ index: propsAlias });
        await openSearchClient.indices.refresh({ index: svcsAlias });
        const pHigh = await openSearchClient.get({ index: propsAlias, id: propHigh.id }).catch(() => null);
        const pLow = await openSearchClient.get({ index: propsAlias, id: propLow.id }).catch(() => null);
        const s = await openSearchClient.get({ index: svcsAlias, id: svcRated.id }).catch(() => null);
        const pHighSrc = pHigh?.body?._source || pHigh?._source;
        const pLowSrc = pLow?.body?._source || pLow?._source;
        const sSrc = s?.body?._source || s?._source;
        return (
          Number(pHighSrc?.rating_count) === 1 &&
          Number(pLowSrc?.rating_count) === 1 &&
          Number(sSrc?.rating_count) === 1
        );
      });

      const osFilteredProps = await request(app).get(
        `/api/v1/search/properties?q=${encodeURIComponent(tag)}&min_rating=4&sort=rating`,
      );
      assert.equal(osFilteredProps.status, 200);
      assert.equal(osFilteredProps.body.degraded, false);
      assert.equal(osFilteredProps.body.properties.length, 1);
      assert.equal(osFilteredProps.body.properties[0].id, propHigh.id);
      assert.equal(Number(osFilteredProps.body.properties[0].rating_avg), 5);
      assert.equal(Number(osFilteredProps.body.properties[0].rating_count), 1);

      const osSortedProps = await request(app).get(
        `/api/v1/search/properties?q=${encodeURIComponent(tag)}&sort=rating`,
      );
      assert.equal(osSortedProps.status, 200);
      assert.equal(osSortedProps.body.properties.length, 2);
      assert.equal(osSortedProps.body.properties[0].id, propHigh.id);
      assert.equal(osSortedProps.body.properties[1].id, propLow.id);

      const osFilteredSvcs = await request(app).get(
        `/api/v1/search/services?q=${encodeURIComponent(tag)}&min_rating=4&sort=rating`,
      );
      assert.equal(osFilteredSvcs.status, 200);
      assert.equal(osFilteredSvcs.body.degraded, false);
      assert.equal(osFilteredSvcs.body.services.length, 1);
      assert.equal(osFilteredSvcs.body.services[0].id, svcRated.id);
      assert.equal(Number(osFilteredSvcs.body.services[0].rating_avg), 4);
    }

    // PostgreSQL fallback search parity (min_rating + sort=rating)
    const pgPropsFiltered = await searchService.searchProperties(
      { q: tag, min_rating: 4, sort: 'rating' },
      { client: null },
    );
    assert.equal(pgPropsFiltered.degraded, true);
    assert.equal(pgPropsFiltered.properties.length, 1);
    assert.equal(pgPropsFiltered.properties[0].id, propHigh.id);
    assert.equal(pgPropsFiltered.properties[0].rating_avg, 5);

    const pgPropsSorted = await searchService.searchProperties(
      { q: tag, sort: 'rating' },
      { client: null },
    );
    assert.equal(pgPropsSorted.properties[0].id, propHigh.id);
    assert.equal(pgPropsSorted.properties[1].id, propLow.id);

    const pgServicesFiltered = await searchService.searchServices(
      { q: tag, min_rating: 4, sort: 'rating' },
      { client: null },
    );
    assert.equal(pgServicesFiltered.services.length, 1);
    assert.equal(pgServicesFiltered.services[0].id, svcRated.id);
    assert.equal(pgServicesFiltered.services[0].rating_avg, 4);

    // Metrics recorded
    const metricsText = await metricsReg.metrics();
    assert.match(metricsText, /nestly_reviews_total\{action="created",outcome="success"\}/);

    // Check all 18 invariants
    const invReport = await checkAllInvariants({
      osClient: openSearchClient,
      indexPrefix: osPrefix,
      requireSearch: Boolean(openSearchClient),
      requireMockStats: false,
    });
    const structuralFails = invReport.results.filter((r) => !r.transient && !r.passed);
    assert.equal(
      structuralFails.length,
      0,
      `Structural invariant failures: ${JSON.stringify(structuralFails)}`,
    );
    assert.equal(invReport.results.length, 22);
    assert.equal(invReport.results.find((r) => r.id === 'review_aggregates_consistent').passed, true);
    assert.equal(
      invReport.results.find((r) => r.id === 'reviews_only_for_completed_confirmed_orders').passed,
      true,
    );
  });
});
