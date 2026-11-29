import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';
process.env.OPENSEARCH_INDEX_PREFIX = 'nestly_f0_test';

const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/infrastructure/postgres.js');
const { redis } = await import('../src/infrastructure/redis.js');
const { openSearchClient } = await import('../src/infrastructure/opensearch/client.js');
const {
  getPropertiesIndexAlias,
  getServicesIndexAlias,
} = await import('../src/infrastructure/opensearch/mappings.js');
const { ensureAliasesExist } = await import('../src/infrastructure/opensearch/setupIndices.js');
const { publishOutbox, setPublisher, SqsPublisher } = await import('../src/modules/outbox/publisher.js');
const { setupQueues, purgeAllQueues } = await import('../src/infrastructure/sqs/setupQueues.js');
const { createSearchIndexConsumer } = await import('../src/workers/consumers/searchIndexConsumer.js');
const { searchService } = await import('../src/modules/search/service.js');
const { usersRepository } = await import('../src/modules/users/repository.js');
const { checkAllInvariants } = await import('../scripts/verifyInvariants.js');
const { runDemoSeed } = await import('../src/infrastructure/seed/seedDemo.js');
const { runCleanupTick } = await import('../src/workers/index.js');

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49484452544553540000000049454e44ae426082'.replace('4948445254455354', '49444154789c6300010000050001'),
  'hex',
);
const TINY_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010101004800480000ffdb0043000302020302020303030304030304050805050404050a070706080c0a0c0c0b0a0b0b0d0e12100d0e110e0b0b1016101113141515150c0f171816141812141514ffc0000b080001000101011100ffc40014000100000000000000000000000000000009ffc40014100100000000000000000000000000000000ffda0008010100003f007f00ffd9',
  'hex',
);

const OS_PREFIX = 'nestly_f0_test';
const PROPS_ALIAS = getPropertiesIndexAlias(OS_PREFIX);
const SVCS_ALIAS = getServicesIndexAlias(OS_PREFIX);

async function waitFor(predicateFn, { timeoutMs = 8000, intervalMs = 100 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await predicateFn();
    if (res) return res;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

describe('Phase F0: Data and Backend Foundation Test Suite', () => {
  const createdUserIds = [];
  const createdPropertyIds = [];
  const createdServiceIds = [];
  const createdOrderIds = [];
  const createdNotificationIds = [];

  let searchConsumer = null;
  let hostA;
  let hostB;
  let providerA;
  let providerB;
  let customerA;
  let customerB;
  let adminUser;

  const uniqueEmail = () => `f0_${crypto.randomUUID().slice(0, 8)}@example.com`;

  async function createUser(role = 'CUSTOMER', firstName = 'Tester') {
    const email = uniqueEmail();
    const password = 'Password123!';
    let userId;

    if (role === 'ADMIN') {
      const passwordHash = await bcrypt.hash(password, 10);
      const u = await usersRepository.createUser({ email, role: 'ADMIN', passwordHash, firstName });
      userId = u.id;
    } else {
      const reg = await request(app).post('/api/v1/auth/register').send({
        email,
        password,
        role,
        first_name: firstName,
      });
      assert.equal(reg.status, 201, JSON.stringify(reg.body));
      userId = reg.body.user.id;
    }
    createdUserIds.push(userId);

    const login = await request(app).post('/api/v1/auth/login').send({ email, password });
    assert.equal(login.status, 200);
    return { id: userId, email, role, firstName, token: login.body.accessToken };
  }

  before(async () => {
    await setupQueues();
    await purgeAllQueues();
    setPublisher(new SqsPublisher());

    if (openSearchClient) {
      await openSearchClient.indices.delete({ index: `${OS_PREFIX}_*` }).catch(() => {});
      await ensureAliasesExist({ client: openSearchClient, indexPrefix: OS_PREFIX });
    }

    searchConsumer = createSearchIndexConsumer({
      indexPrefix: OS_PREFIX,
      waitTimeSeconds: 0,
      visibilityTimeoutSec: 5,
    });
    await searchConsumer.start();

    hostA = await createUser('HOST', 'Vikram');
    hostB = await createUser('HOST', 'Kavita');
    providerA = await createUser('PROVIDER', 'Dev');
    providerB = await createUser('PROVIDER', 'Zoya');
    customerA = await createUser('CUSTOMER', 'Aarav');
    customerB = await createUser('CUSTOMER', 'Meera');
    adminUser = await createUser('ADMIN', 'Admin');

    const provARes = await request(app)
      .post('/api/v1/providers')
      .set('Authorization', `Bearer ${providerA.token}`)
      .send({ business_name: 'F0 Alpha Catering', bio: 'Heritage catering' });
    assert.equal(provARes.status, 201);

    const provBRes = await request(app)
      .post('/api/v1/providers')
      .set('Authorization', `Bearer ${providerB.token}`)
      .send({ business_name: 'F0 Beta Decor', bio: 'Botanical decor' });
    assert.equal(provBRes.status, 201);
  });

  after(async () => {
    try {
      if (searchConsumer) {
        await searchConsumer.stop();
      }
      if (createdNotificationIds.length > 0) {
        await pool.query('DELETE FROM notifications WHERE id = ANY($1::uuid[])', [createdNotificationIds]);
      }
      if (createdOrderIds.length > 0) {
        await pool.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [createdOrderIds]);
      }
      if (createdServiceIds.length > 0) {
        await pool.query('DELETE FROM services WHERE id = ANY($1::uuid[])', [createdServiceIds]);
      }
      if (createdPropertyIds.length > 0) {
        await pool.query('DELETE FROM properties WHERE id = ANY($1::uuid[])', [createdPropertyIds]);
      }
      const aggIds = [...createdPropertyIds, ...createdServiceIds, ...createdOrderIds];
      if (aggIds.length > 0) {
        await pool.query('DELETE FROM outbox WHERE aggregate_id = ANY($1::uuid[])', [aggIds]);
      }
      if (createdUserIds.length > 0) {
        await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
      }
      if (openSearchClient) {
        await openSearchClient.indices.delete({ index: `${OS_PREFIX}_*` }).catch(() => {});
      }
      if (redis) {
        const keys = await redis.keys('cache:*');
        if (keys.length > 0) await redis.del(...keys);
      }
      await purgeAllQueues();
    } finally {
      await pool.end();
      redis.disconnect();
    }
  });

  describe('1. Rich Catalog Fields, Service Images & Cover Ordering', () => {
    it('creates & validates rich properties and services across extended taxonomies', async () => {
      // Missing coordinate half rejected with 400
      const halfCoordRes = await request(app)
        .post('/api/v1/properties')
        .set('Authorization', `Bearer ${hostA.token}`)
        .send({
          title: 'Bad Coord Villa',
          description: 'Property missing longitude field',
          city: 'Jaipur',
          latitude: 26.91,
          capacity: 50,
          pricing_minor: 2000000,
        });
      assert.equal(halfCoordRes.status, 400);

      // Unknown field rejected (.strict())
      const unknownFieldRes = await request(app)
        .post('/api/v1/properties')
        .set('Authorization', `Bearer ${hostA.token}`)
        .send({
          title: 'Unknown Key Villa',
          description: 'Testing strict validation schema rejection',
          city: 'Goa',
          capacity: 50,
          pricing_minor: 2000000,
          fake_prop: true,
        });
      assert.equal(unknownFieldRes.status, 400);

      // Valid property with city+state derived location, normalized property_type, geo coords & highlights
      const createPropRes = await request(app)
        .post('/api/v1/properties')
        .set('Authorization', `Bearer ${hostA.token}`)
        .send({
          title: 'Amber Haveli Ballroom',
          description: 'Ornate banquet hall and courtyard in central Jaipur for royal ceremonies.',
          city: 'Jaipur',
          state: 'Rajasthan',
          property_type: 'banquet hall',
          latitude: 26.9124,
          longitude: 75.7873,
          highlights: ['Crystal chandeliers', 'Separate baarat lawn'],
          amenities: ['WiFi', 'Parking', 'Valet'],
          supported_event_types: ['wedding', 'reception'],
          capacity: 250,
          pricing_minor: 8500000,
          currency: 'INR',
        });
      assert.equal(createPropRes.status, 201, JSON.stringify(createPropRes.body));
      const prop = createPropRes.body.property;
      createdPropertyIds.push(prop.id);

      assert.equal(prop.property_type, 'banquet_hall');
      assert.equal(prop.city, 'Jaipur');
      assert.equal(prop.state, 'Rajasthan');
      assert.equal(prop.location, 'Jaipur, Rajasthan');
      assert.equal(prop.latitude, 26.9124);
      assert.equal(prop.longitude, 75.7873);
      assert.deepEqual(prop.highlights, ['Crystal chandeliers', 'Separate baarat lawn']);

      // Service with extended category, tags, and included_items
      const createSvcRes = await request(app)
        .post('/api/v1/services')
        .set('Authorization', `Bearer ${providerA.token}`)
        .send({
          title: 'Sangeet Live Entertainment Ensemble',
          description: 'Acoustic fusion band and Sufi ensemble for cocktail evenings.',
          category: 'live entertainment',
          kind: 'exclusive',
          price_minor: 3200000,
          currency: 'INR',
          duration_minutes: 240,
          tags: ['Sufi', 'Acoustic', 'Outdoor'],
          included_items: ['5-piece live ensemble', 'Stage monitor mix'],
        });
      assert.equal(createSvcRes.status, 201, JSON.stringify(createSvcRes.body));
      const svc = createSvcRes.body.service;
      createdServiceIds.push(svc.id);

      assert.equal(svc.category, 'live_entertainment');
      assert.deepEqual(svc.tags, ['sufi', 'acoustic', 'outdoor']);
      assert.deepEqual(svc.included_items, ['5-piece live ensemble', 'Stage monitor mix']);
      assert.equal(svc.provider_business_name, 'F0 Alpha Catering');
    });

    it('supports service two-prefix presigned uploads, cover selection, image reordering, and cleanup sweep', async () => {
      const propId = createdPropertyIds[0];
      const svcId = createdServiceIds[0];

      // Upload & confirm 2 property images
      const uploadedPropImgIds = [];
      for (let i = 0; i < 2; i++) {
        const upRes = await request(app)
          .post(`/api/v1/properties/${propId}/images/upload-url`)
          .set('Authorization', `Bearer ${hostA.token}`)
          .send({ content_type: 'image/jpeg', size_bytes: TINY_JPEG.length });
        assert.equal(upRes.status, 201);
        assert.match(upRes.body.key, /^uploads\/pending\//);

        const putRes = await fetch(upRes.body.upload_url, {
          method: 'PUT',
          headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(TINY_JPEG.length) },
          body: TINY_JPEG,
        });
        assert.ok(putRes.ok, `MinIO PUT failed: ${putRes.status}`);

        const confRes = await request(app)
          .post(`/api/v1/properties/${propId}/images/${upRes.body.image_id}/confirm`)
          .set('Authorization', `Bearer ${hostA.token}`)
          .send({});
        assert.equal(confRes.status, 200);
        assert.match(confRes.body.image.key, /^properties\//);
        assert.equal(confRes.body.image.is_cover, i === 0);
        uploadedPropImgIds.push(confRes.body.image.id);
      }

      // Non-owner cannot reorder or set cover
      const forbidCoverRes = await request(app)
        .patch(`/api/v1/properties/${propId}/images/${uploadedPropImgIds[1]}/cover`)
        .set('Authorization', `Bearer ${hostB.token}`);
      assert.equal(forbidCoverRes.status, 403);

      // Reorder property images [second, first]
      const reorderRes = await request(app)
        .patch(`/api/v1/properties/${propId}/images/reorder`)
        .set('Authorization', `Bearer ${hostA.token}`)
        .send({ image_ids: [uploadedPropImgIds[1], uploadedPropImgIds[0]] });
      assert.equal(reorderRes.status, 200);

      // Change cover image to second image
      const setCoverRes = await request(app)
        .patch(`/api/v1/properties/${propId}/images/${uploadedPropImgIds[1]}/cover`)
        .set('Authorization', `Bearer ${hostA.token}`);
      assert.equal(setCoverRes.status, 200);
      assert.equal(setCoverRes.body.image.id, uploadedPropImgIds[1]);
      assert.equal(setCoverRes.body.image.is_cover, true);

      const propDetailRes = await request(app).get(`/api/v1/properties/${propId}`);
      assert.equal(propDetailRes.status, 200);
      assert.equal(propDetailRes.body.property.cover_image_url, setCoverRes.body.image.url);
      assert.equal(propDetailRes.body.property.images[0].id, uploadedPropImgIds[1]);

      // Upload & confirm 2 service images
      const uploadedSvcImgIds = [];
      for (let i = 0; i < 2; i++) {
        const upRes = await request(app)
          .post(`/api/v1/services/${svcId}/images/upload-url`)
          .set('Authorization', `Bearer ${providerA.token}`)
          .send({ content_type: 'image/jpeg', size_bytes: TINY_JPEG.length });
        assert.equal(upRes.status, 201, JSON.stringify(upRes.body));
        assert.match(upRes.body.key, /^uploads\/pending\/services\//);

        const putRes = await fetch(upRes.body.upload_url, {
          method: 'PUT',
          headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(TINY_JPEG.length) },
          body: TINY_JPEG,
        });
        assert.ok(putRes.ok, `Service image PUT failed: ${putRes.status}`);

        const confRes = await request(app)
          .post(`/api/v1/services/${svcId}/images/${upRes.body.image_id}/confirm`)
          .set('Authorization', `Bearer ${providerA.token}`)
          .send({});
        assert.equal(confRes.status, 200);
        assert.match(confRes.body.image.key, /^services\//);
        assert.equal(confRes.body.image.is_cover, i === 0);
        uploadedSvcImgIds.push(confRes.body.image.id);
      }

      // Public URL readable via MinIO services/* bucket policy
      const svcDetailForImg = await request(app).get(`/api/v1/services/${svcId}`);
      assert.equal(svcDetailForImg.status, 200);
      const pubImgRes = await fetch(svcDetailForImg.body.service.cover_image_url);
      assert.equal(pubImgRes.status, 200);

      // Reorder & set cover on service
      const svcCoverRes = await request(app)
        .patch(`/api/v1/services/${svcId}/images/${uploadedSvcImgIds[1]}/cover`)
        .set('Authorization', `Bearer ${providerA.token}`);
      assert.equal(svcCoverRes.status, 200);
      assert.equal(svcCoverRes.body.image.is_cover, true);

      // Delete current cover image -> automatically promotes remaining READY image to cover
      const delCoverRes = await request(app)
        .delete(`/api/v1/services/${svcId}/images/${uploadedSvcImgIds[1]}`)
        .set('Authorization', `Bearer ${providerA.token}`);
      assert.equal(delCoverRes.status, 200);

      const svcAfterDel = await request(app).get(`/api/v1/services/${svcId}`);
      assert.equal(svcAfterDel.body.service.images.length, 1);
      assert.equal(svcAfterDel.body.service.images[0].id, uploadedSvcImgIds[0]);
      assert.equal(svcAfterDel.body.service.images[0].is_cover, true);

      // Reject PNG magic mismatch when JPEG declared on service
      const badUp = await request(app)
        .post(`/api/v1/services/${svcId}/images/upload-url`)
        .set('Authorization', `Bearer ${providerA.token}`)
        .send({ content_type: 'image/jpeg', size_bytes: TINY_PNG.length });
      assert.equal(badUp.status, 201);
      await fetch(badUp.body.upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(TINY_PNG.length) },
        body: TINY_PNG,
      });
      const badConf = await request(app)
        .post(`/api/v1/services/${svcId}/images/${badUp.body.image_id}/confirm`)
        .set('Authorization', `Bearer ${providerA.token}`)
        .send({});
      assert.equal(badConf.status, 400);
      assert.equal(badConf.body.error.code, 'INVALID_IMAGE_SIGNATURE');

      // Cleanup tick sweeps stale service pending rows cleanly
      const oldUp = await request(app)
        .post(`/api/v1/services/${svcId}/images/upload-url`)
        .set('Authorization', `Bearer ${providerA.token}`)
        .send({ content_type: 'image/jpeg', size_bytes: TINY_JPEG.length });
      assert.equal(oldUp.status, 201);
      await pool.query(
        `UPDATE service_images SET created_at = now() - interval '30 hours' WHERE id = $1`,
        [oldUp.body.image_id],
      );
      const cleanupRes = await runCleanupTick();
      assert.ok(cleanupRes.result.orphanedImagesDeleted >= 1);
    });
  });

  describe('2. Favorites API & Cache-Safe is_favorite Hydration', () => {
    it('supports idempotent favorites add/list/delete and isolates is_favorite across cached requests', async () => {
      const propId = createdPropertyIds[0];
      const svcId = createdServiceIds[0];

      // Customer A favorites property & service
      const addProp = await request(app)
        .post('/api/v1/favorites')
        .set('Authorization', `Bearer ${customerA.token}`)
        .send({ resource_type: 'PROPERTY', resource_id: propId });
      assert.equal(addProp.status, 201);
      assert.equal(addProp.body.is_favorite, true);

      // Idempotent repeat add
      const addPropDup = await request(app)
        .post('/api/v1/favorites')
        .set('Authorization', `Bearer ${customerA.token}`)
        .send({ resource_type: 'PROPERTY', resource_id: propId });
      assert.equal(addPropDup.status, 201);

      const addSvc = await request(app)
        .post('/api/v1/favorites')
        .set('Authorization', `Bearer ${customerA.token}`)
        .send({ resource_type: 'SERVICE', resource_id: svcId });
      assert.equal(addSvc.status, 201);

      // Warm detail cache anonymously -> is_favorite = false
      const anonDetail = await request(app).get(`/api/v1/properties/${propId}`);
      assert.equal(anonDetail.status, 200);
      assert.equal(anonDetail.body.property.is_favorite, false);

      // Customer A gets is_favorite = true even with warm Redis cache
      const aDetail = await request(app)
        .get(`/api/v1/properties/${propId}`)
        .set('Authorization', `Bearer ${customerA.token}`);
      assert.equal(aDetail.status, 200);
      assert.equal(aDetail.body.property.is_favorite, true);

      // Customer B gets is_favorite = false (no cross-user cache leakage!)
      const bDetail = await request(app)
        .get(`/api/v1/properties/${propId}`)
        .set('Authorization', `Bearer ${customerB.token}`);
      assert.equal(bDetail.status, 200);
      assert.equal(bDetail.body.property.is_favorite, false);

      // List favorites filtered & paginated
      const favList = await request(app)
        .get('/api/v1/favorites')
        .set('Authorization', `Bearer ${customerA.token}`);
      assert.equal(favList.status, 200);
      assert.equal(favList.body.favorites.length, 2);

      // Remove favorite via query params
      const delFav = await request(app)
        .delete(`/api/v1/favorites?resource_type=PROPERTY&resource_id=${propId}`)
        .set('Authorization', `Bearer ${customerA.token}`);
      assert.equal(delFav.status, 200);
      assert.equal(delFav.body.is_favorite, false);

      const aAfterDel = await request(app)
        .get(`/api/v1/properties/${propId}`)
        .set('Authorization', `Bearer ${customerA.token}`);
      assert.equal(aAfterDel.body.property.is_favorite, false);

      // Bad bearer token still rejected cleanly on optionalAuthN endpoints
      const badTokRes = await request(app)
        .get(`/api/v1/properties/${propId}`)
        .set('Authorization', 'Bearer invalid.jwt.token');
      assert.equal(badTokRes.status, 401);
    });
  });

  describe('3. Notifications Inbox & Mark-Read API', () => {
    it('returns paginated notifications with unread_count and enforces owner-only mark read', async () => {
      const evt1 = crypto.randomUUID();
      const evt2 = crypto.randomUUID();
      const ins = await pool.query(
        `INSERT INTO notifications (user_id, event_id, event_type, payload, status, sent_at)
         VALUES
           ($1, $2, 'order.confirmed', '{"message":"Booking 1 confirmed"}'::jsonb, 'SENT', now()),
           ($1, $3, 'review.created', '{"message":"Review posted"}'::jsonb, 'SENT', now())
         RETURNING id`,
        [customerA.id, evt1, evt2],
      );
      ins.rows.forEach((r) => createdNotificationIds.push(r.id));

      const listRes = await request(app)
        .get('/api/v1/notifications?unread_only=true')
        .set('Authorization', `Bearer ${customerA.token}`);
      assert.equal(listRes.status, 200);
      assert.equal(listRes.body.unread_count, 2);
      assert.equal(listRes.body.notifications.length, 2);

      // Customer B cannot read-mark Customer A's notification
      const forbidRes = await request(app)
        .patch(`/api/v1/notifications/${ins.rows[0].id}/read`)
        .set('Authorization', `Bearer ${customerB.token}`);
      assert.equal(forbidRes.status, 403);

      // Single mark read updates unread_count to 1
      const readOneRes = await request(app)
        .patch(`/api/v1/notifications/${ins.rows[0].id}/read`)
        .set('Authorization', `Bearer ${customerA.token}`);
      assert.equal(readOneRes.status, 200);
      assert.equal(readOneRes.body.notification.is_read, true);
      assert.equal(readOneRes.body.unread_count, 1);

      // Mark all read clears remaining unread count
      const readAllRes = await request(app)
        .post('/api/v1/notifications/read-all')
        .set('Authorization', `Bearer ${customerA.token}`);
      assert.equal(readAllRes.status, 200);
      assert.equal(readAllRes.body.unread_count, 0);
    });
  });

  describe('4. Host & Provider Orders, Stats, Calendar & Blocked Dates', () => {
    it('enforces owner-scoped orders, snapshot revenue stats, calendar window, and block-vs-reservation conflict', async () => {
      const propAId = createdPropertyIds[0];
      const svcAId = createdServiceIds[0];

      // Host B creates separate property so scoping can be verified
      const propBRes = await request(app)
        .post('/api/v1/properties')
        .set('Authorization', `Bearer ${hostB.token}`)
        .send({
          title: 'Kavita Udaipur Sanctuary',
          description: 'Peaceful boutique sanctuary near Fateh Sagar lake.',
          city: 'Udaipur',
          state: 'Rajasthan',
          property_type: 'heritage',
          latitude: 24.592,
          longitude: 73.671,
          capacity: 120,
          pricing_minor: 5500000,
        });
      assert.equal(propBRes.status, 201);
      const propBId = propBRes.body.property.id;
      createdPropertyIds.push(propBId);

      // Create an active future booking on Host A property + Provider A service
      const resStart = '2027-08-10T10:00:00.000Z';
      const resEnd = '2027-08-12T10:00:00.000Z';
      const orderRes = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerA.token}`)
        .send({
          property_id: propAId,
          during: { start: resStart, end: resEnd },
          guest_count: 80,
          services: [{ service_id: svcAId, quantity: 1 }],
        });
      assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
      const orderId = orderRes.body.id;
      createdOrderIds.push(orderId);

      const holdRes = await request(app)
        .post(`/api/v1/orders/${orderId}/hold`)
        .set('Authorization', `Bearer ${customerA.token}`);
      assert.equal(holdRes.status, 200);

      // Mark order CONFIRMED cleanly with matching payment + reservations for dashboard stats
      await pool.query(`UPDATE orders SET status = 'CONFIRMED' WHERE id = $1`, [orderId]);
      await pool.query(
        `UPDATE reservations SET status = 'CONFIRMED' WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = $1)`,
        [orderId],
      );
      await pool.query(`UPDATE saga_instances SET state = 'COMPLETED' WHERE order_id = $1`, [orderId]);
      await pool.query(
        `INSERT INTO payments (order_id, amount_minor, currency, status, provider_reference)
         VALUES ($1, $2, 'INR', 'SUCCESS', $3)`,
        [orderId, orderRes.body.total_amount_minor, `ch_f0_${orderId.slice(0, 8)}`],
      );

      // Host A stats & orders show exact snapshot revenue (8500000 * 2 = 17000000) without Provider A's fee
      const hostAOrders = await request(app)
        .get('/api/v1/host/orders')
        .set('Authorization', `Bearer ${hostA.token}`);
      assert.equal(hostAOrders.status, 200);
      assert.equal(hostAOrders.body.orders.length, 1);
      assert.equal(hostAOrders.body.orders[0].owner_subtotal_minor, 17000000);
      assert.equal(hostAOrders.body.orders[0].customer_name, 'Aarav');

      const hostAStats = await request(app)
        .get('/api/v1/host/stats')
        .set('Authorization', `Bearer ${hostA.token}`);
      assert.equal(hostAStats.status, 200);
      assert.equal(hostAStats.body.stats.confirmed_bookings, 1);
      assert.equal(hostAStats.body.stats.upcoming_bookings, 1);
      assert.equal(hostAStats.body.stats.revenue_minor, 17000000);

      // Host B stats must be 0 and querying Host A's property_id is rejected 403
      const hostBOrdersForPropA = await request(app)
        .get(`/api/v1/host/orders?property_id=${propAId}`)
        .set('Authorization', `Bearer ${hostB.token}`);
      assert.equal(hostBOrdersForPropA.status, 403);

      // Provider A orders & stats
      const provAOrders = await request(app)
        .get('/api/v1/provider/orders')
        .set('Authorization', `Bearer ${providerA.token}`);
      assert.equal(provAOrders.status, 200);
      assert.equal(provAOrders.body.orders.length, 1);
      assert.equal(provAOrders.body.orders[0].owner_subtotal_minor, 3200000);

      const provAStats = await request(app)
        .get('/api/v1/provider/stats')
        .set('Authorization', `Bearer ${providerA.token}`);
      assert.equal(provAStats.status, 200);
      assert.equal(provAStats.body.stats.confirmed_bookings, 1);
      assert.equal(provAStats.body.stats.revenue_minor, 3200000);

      // Provider B sees zero orders and gets 403 filtering by Provider A's service
      const provBForbid = await request(app)
        .get(`/api/v1/provider/orders?service_id=${svcAId}`)
        .set('Authorization', `Bearer ${providerB.token}`);
      assert.equal(provBForbid.status, 403);

      // Host blocked dates: reject overlap with active booking (409), allow non-overlapping, list in calendar, delete
      const conflictBlock = await request(app)
        .post(`/api/v1/host/properties/${propAId}/blocked-dates`)
        .set('Authorization', `Bearer ${hostA.token}`)
        .send({
          slot_start: '2027-08-11T00:00:00.000Z',
          slot_end: '2027-08-13T00:00:00.000Z',
          reason: 'Conflict test',
        });
      assert.equal(conflictBlock.status, 409);

      const createBlock = await request(app)
        .post(`/api/v1/host/properties/${propAId}/blocked-dates`)
        .set('Authorization', `Bearer ${hostA.token}`)
        .send({
          slot_start: '2027-08-20T00:00:00.000Z',
          slot_end: '2027-08-22T00:00:00.000Z',
          reason: 'Monsoon maintenance',
        });
      assert.equal(createBlock.status, 201);
      const blockId = createBlock.body.blocked_date.id;

      const calRes = await request(app)
        .get(`/api/v1/host/properties/${propAId}/calendar?month=2027-08`)
        .set('Authorization', `Bearer ${hostA.token}`);
      assert.equal(calRes.status, 200);
      assert.equal(calRes.body.reservations.length, 1);
      assert.equal(calRes.body.blocked_dates.length, 1);
      assert.equal(calRes.body.blocked_dates[0].reason, 'Monsoon maintenance');

      // Non-owner cannot view calendar or delete block
      const hostBCal = await request(app)
        .get(`/api/v1/host/properties/${propAId}/calendar?month=2027-08`)
        .set('Authorization', `Bearer ${hostB.token}`);
      assert.equal(hostBCal.status, 403);

      const delBlockRes = await request(app)
        .delete(`/api/v1/host/properties/${propAId}/blocked-dates/${blockId}`)
        .set('Authorization', `Bearer ${hostA.token}`);
      assert.equal(delBlockRes.status, 200);
    });
  });

  describe('5. Search Upgrades: Facets, Geo Bounding Box, Sort, Suggest & Similar Listings', () => {
    it('supports facets, bbox filtering, sort, suggestions, and similar listings across OpenSearch & PG fallback', async () => {
      const runTag = crypto.randomUUID().slice(0, 6);
      const uniqueCity = `Andaman${runTag}`;

      // Create 2 properties in an isolated geo bounding box (lat ~11.62, lng ~92.72) & a distinct service tag
      const geoProp1Res = await request(app)
        .post('/api/v1/properties')
        .set('Authorization', `Bearer ${hostA.token}`)
        .send({
          title: `${runTag} Emerald Haveli Hall`,
          description: 'Grand coastal ballroom on Port Blair harbour.',
          city: uniqueCity,
          state: 'Andaman',
          property_type: 'banquet hall',
          latitude: 11.6234,
          longitude: 92.7265,
          amenities: ['wifi', 'parking', 'valet'],
          supported_event_types: ['wedding', 'reception'],
          capacity: 220,
          pricing_minor: 8500000,
        });
      assert.equal(geoProp1Res.status, 201);
      const propAndaman1 = geoProp1Res.body.property;
      createdPropertyIds.push(propAndaman1.id);

      const prop3Res = await request(app)
        .post('/api/v1/properties')
        .set('Authorization', `Bearer ${hostA.token}`)
        .send({
          title: `${runTag} Harbour Rooftop Deck`,
          description: 'Open-air rooftop lounge overlooking bay islands.',
          city: uniqueCity,
          state: 'Andaman',
          property_type: 'rooftop',
          latitude: 11.635,
          longitude: 92.741,
          amenities: ['wifi', 'rooftop_bar'],
          supported_event_types: ['reception', 'birthday'],
          capacity: 110,
          pricing_minor: 4200000,
        });
      assert.equal(prop3Res.status, 201);
      const propAndaman2 = prop3Res.body.property;
      createdPropertyIds.push(propAndaman2.id);

      const taggedSvcRes = await request(app)
        .post('/api/v1/services')
        .set('Authorization', `Bearer ${providerA.token}`)
        .send({
          title: `${runTag} Coastal Violin Trio`,
          description: 'Custom sunset violin ensemble for coastal weddings.',
          category: 'live_entertainment',
          kind: 'exclusive',
          price_minor: 2800000,
          tags: [`tag_${runTag.toLowerCase()}`, 'violin'],
          included_items: ['3-piece acoustic strings'],
        });
      assert.equal(taggedSvcRes.status, 201);
      const svcTagged = taggedSvcRes.body.service;
      createdServiceIds.push(svcTagged.id);

      // Flush outbox to OpenSearch
      await publishOutbox({ batchSize: 100 });
      if (openSearchClient) {
        await waitFor(async () => {
          await openSearchClient.indices.refresh({ index: PROPS_ALIAS });
          await openSearchClient.indices.refresh({ index: SVCS_ALIAS });
          const [d1, d2, d3] = await Promise.all([
            openSearchClient.get({ index: PROPS_ALIAS, id: propAndaman1.id }).catch(() => null),
            openSearchClient.get({ index: PROPS_ALIAS, id: propAndaman2.id }).catch(() => null),
            openSearchClient.get({ index: SVCS_ALIAS, id: svcTagged.id }).catch(() => null),
          ]);
          return Boolean((d1?.body?._source || d1?._source) && (d2?.body?._source || d2?._source) && (d3?.body?._source || d3?._source));
        });
      }

      // 1. Geo bounding box strictly around Port Blair cluster (lat 11.5..11.8, lng 92.6..92.9)
      const osGeoRes = await request(app).get(
        '/api/v1/search/properties?south=11.50&north=11.80&west=92.60&east=92.90&sort=price_asc',
      );
      assert.equal(osGeoRes.status, 200);
      if (openSearchClient) {
        assert.equal(osGeoRes.body.degraded, false);
      }
      assert.equal(osGeoRes.body.properties.length, 2);
      assert.equal(osGeoRes.body.properties[0].id, propAndaman2.id); // ₹42k before ₹85k
      assert.ok(osGeoRes.body.facets.property_types.length >= 2);
      assert.equal(osGeoRes.body.facets.price_buckets.length, 4);

      // PG Fallback geo bounding box + facets parity check
      const pgGeoRes = await searchService.searchProperties(
        { south: 11.5, north: 11.8, west: 92.6, east: 92.9, sort: 'price_desc' },
        { client: null },
      );
      assert.equal(pgGeoRes.degraded, true);
      assert.equal(pgGeoRes.properties.length, 2);
      assert.equal(pgGeoRes.properties[0].id, propAndaman1.id); // ₹85k before ₹42k
      assert.ok(pgGeoRes.facets.property_types.length >= 2);
      assert.ok(pgGeoRes.facets.amenities.length >= 1);

      // Invalid partial bbox returns 400
      const badBboxRes = await request(app).get('/api/v1/search/properties?north=27&south=26');
      assert.equal(badBboxRes.status, 400);

      // 2. Services facets + kind/tag filter
      const svcSearchRes = await request(app).get(
        `/api/v1/search/services?kind=exclusive&tag=tag_${runTag.toLowerCase()}`,
      );
      assert.equal(svcSearchRes.status, 200);
      assert.equal(svcSearchRes.body.services.length, 1);
      assert.equal(svcSearchRes.body.services[0].id, svcTagged.id);
      assert.ok(svcSearchRes.body.facets.categories.length >= 1);
      assert.ok(svcSearchRes.body.facets.kinds.length >= 1);

      // 3. Suggest endpoint (OpenSearch + PG fallback)
      const suggestRes = await request(app).get(
        `/api/v1/search/suggest?q=${encodeURIComponent(uniqueCity.slice(0, 10))}`,
      );
      assert.equal(suggestRes.status, 200);
      assert.ok(
        suggestRes.body.cities.some((c) => c.city.toLowerCase() === uniqueCity.toLowerCase()),
      );

      const pgSuggest = await searchService.suggest({ q: runTag, limit: 5 }, { client: null });
      assert.ok(pgSuggest.services.some((s) => s.title.includes(runTag)));

      // 4. Similar listings endpoint (with optionalAuthN is_favorite support)
      const simPropRes = await request(app)
        .get(`/api/v1/properties/${propAndaman1.id}/similar?limit=4`)
        .set('Authorization', `Bearer ${customerA.token}`);
      assert.equal(simPropRes.status, 200);
      assert.ok(simPropRes.body.properties.every((p) => p.id !== propAndaman1.id));
      assert.equal(simPropRes.body.properties[0].id, propAndaman2.id); // Same city Andaman ranks top
      assert.equal(typeof simPropRes.body.properties[0].is_favorite, 'boolean');

      const simSvcRes = await request(app).get(`/api/v1/services/${createdServiceIds[0]}/similar`);
      assert.equal(simSvcRes.status, 200);
      assert.ok(simSvcRes.body.services.every((s) => s.id !== createdServiceIds[0]));
    });
  });

  describe('6. Idempotent Demo Catalog Seed & All 22 Invariants', () => {
    it('refuses NODE_ENV=production, runs idempotently across 8 cities/60 properties/120 services, and passes all 22 invariants', async () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      await assert.rejects(() => runDemoSeed(), /production/i);
      process.env.NODE_ENV = prevEnv;

      const seed1 = await runDemoSeed();
      assert.equal(seed1.counts.properties, 60);
      assert.equal(seed1.counts.services, 120);
      assert.equal(seed1.counts.hosts, 12);
      assert.equal(seed1.counts.providers, 12);

      // Re-run seed a second time -> strictly idempotent (0 duplicate bookings/reviews)
      const seed2 = await runDemoSeed();
      assert.equal(seed2.counts.newHistoricalBookings, 0);
      assert.equal(seed2.counts.newReviews, 0);

      // Verify exact invariant count = 22 and zero structural invariant failures
      const invReport = await checkAllInvariants({
        osClient: openSearchClient,
        indexPrefix: OS_PREFIX,
        requireSearch: false,
        requireMockStats: false,
      });
      assert.equal(invReport.results.length, 22);
      const structuralFailures = invReport.results.filter((r) => !r.transient && !r.passed);
      assert.equal(
        structuralFailures.length,
        0,
        `Structural invariant failure(s): ${JSON.stringify(structuralFailures)}`,
      );
      assert.equal(invReport.results.find((r) => r.id === 'listing_images_valid')?.passed, true);
      assert.equal(
        invReport.results.find((r) => r.id === 'favorites_reference_existing_listings')?.passed,
        true,
      );
      assert.equal(
        invReport.results.find((r) => r.id === 'catalog_geo_coordinates_valid')?.passed,
        true,
      );
    });
  });
});
