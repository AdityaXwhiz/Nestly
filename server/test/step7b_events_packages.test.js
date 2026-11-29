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
const { packagesRepository } = await import('../src/modules/packages/repository.js');
const { eventsRepository } = await import('../src/modules/events/repository.js');
const { ordersRepository } = await import('../src/modules/orders/repository.js');
const { searchService } = await import('../src/modules/search/service.js');
const { publishOutbox, setPublisher, SqsPublisher } = await import(
  '../src/modules/outbox/publisher.js'
);
const { setupQueues, purgeAllQueues } = await import('../src/infrastructure/sqs/setupQueues.js');
const { createSearchIndexConsumer } = await import(
  '../src/workers/consumers/searchIndexConsumer.js'
);
const { openSearchClient } = await import('../src/infrastructure/opensearch/client.js');
const { ensureAliasesExist } = await import('../src/infrastructure/opensearch/setupIndices.js');
const { getPropertiesIndexAlias } = await import('../src/infrastructure/opensearch/mappings.js');
const { env } = await import('../src/config/env.js');
const { checkAllInvariants } = await import('../scripts/verifyInvariants.js');

async function waitFor(fn, { timeoutMs = 8000, intervalMs = 60 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

describe('Step 7b: Event Plans, Curated Packages, Order Expansion & Property Event Types', () => {
  const createdUserIds = [];
  const createdPropertyIds = [];
  const createdProviderIds = [];
  const createdServiceIds = [];
  const createdPackageIds = [];
  const createdEventIds = [];
  const createdOrderIds = [];

  const osPrefix = env.OPENSEARCH_INDEX_PREFIX;
  const propsAlias = getPropertiesIndexAlias(osPrefix);
  let searchConsumer = null;

  let adminUser;
  let hostUser;
  let providerUser;
  let customerA;
  let customerB;

  const uniqueEmail = () => `evpkg_${crypto.randomUUID().slice(0, 8)}@example.com`;

  async function createUser(role = 'CUSTOMER') {
    const email = uniqueEmail();
    const password = 'Password123!';
    let userId;

    if (role === 'ADMIN') {
      const passwordHash = await bcrypt.hash(password, 10);
      const admin = await usersRepository.createUser({ email, role: 'ADMIN', passwordHash });
      userId = admin.id;
    } else {
      const reg = await request(app).post('/api/v1/auth/register').send({ email, password, role, full_name: 'Test User' });
      assert.equal(reg.status, 201);
      userId = reg.body.user.id;
    }
    createdUserIds.push(userId);

    const login = await request(app).post('/api/v1/auth/login').send({ email, password });
    assert.equal(login.status, 200);
    return { id: userId, email, role, token: login.body.accessToken };
  }

  async function createServiceForProvider({
    title,
    category = 'catering',
    kind = 'exclusive',
    priceMinor = 150000,
    capacity = null,
    currency = 'INR',
  }) {
    const res = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({
        name: title,
        description: `${title} description for curated packages`,
        category,
        kind,
        price_minor: priceMinor,
        currency,
        ...(kind === 'capacity' ? { capacity: capacity || 5 } : {}),
      });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    createdServiceIds.push(res.body.service.id);
    return res.body.service;
  }

  before(async () => {
    await setupQueues();
    await purgeAllQueues();
    setPublisher(new SqsPublisher());

    if (openSearchClient) {
      await ensureAliasesExist({ client: openSearchClient, indexPrefix: osPrefix });
    }

    searchConsumer = createSearchIndexConsumer({ waitTimeSeconds: 0, visibilityTimeoutSec: 5 });
    searchConsumer.start();

    adminUser = await createUser('ADMIN');
    hostUser = await createUser('HOST');
    providerUser = await createUser('PROVIDER');
    customerA = await createUser('CUSTOMER');
    customerB = await createUser('CUSTOMER');

    const provRes = await request(app)
      .post('/api/v1/providers')
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({ business_name: 'Royal Event Collective', bio: 'Curated event services' });
    assert.equal(provRes.status, 201);
    createdProviderIds.push(provRes.body.id);
  });

  beforeEach(async () => {
    await redis.flushall();
    clearUserAuthCache();
  });

  after(async () => {
    try {
      await searchConsumer?.stop();

      for (const id of createdOrderIds) {
        await ordersRepository.deleteById(id).catch(() => {});
      }
      for (const id of createdPackageIds) {
        await packagesRepository.deleteById(id).catch(() => {});
      }
      for (const id of createdEventIds) {
        await eventsRepository.deleteById(id).catch(() => {});
      }
      for (const id of createdServiceIds) {
        await servicesRepository.deleteById(id).catch(() => {});
      }
      for (const id of createdProviderIds) {
        await providersRepository.deleteById(id).catch(() => {});
      }
      for (const id of createdPropertyIds) {
        await propertiesRepository.deleteById(id).catch(() => {});
        if (openSearchClient) {
          await openSearchClient.delete({ index: propsAlias, id }).catch(() => {});
        }
      }
      for (const id of createdUserIds) {
        await clearUserAuthCache(id);
        await usersRepository.deleteById(id).catch(() => {});
      }
      await pool.query('TRUNCATE TABLE outbox, processed_events CASCADE');
      await purgeAllQueues();
    } finally {
      await pool.end();
      redis.disconnect();
    }
  });

  it('validates shared event_type enum and indexes/filters property supported_event_types across OpenSearch and PostgreSQL', async () => {
    const tag = crypto.randomUUID().slice(0, 6);

    // Invalid event_type rejected
    const badProp = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${hostUser.token}`)
      .send({
        title: `${tag} BadTypeLawn`,
        description: 'Invalid event type tag check',
        location: 'Jaipur',
        capacity: 50,
        pricing_minor: 100000,
        supported_event_types: ['music_festival'],
      });
    assert.equal(badProp.status, 400);
    assert.equal(badProp.body.error.code, 'VALIDATION_ERROR');

    // Valid event types (normalizes "baby shower" -> "baby_shower" and deduplicates)
    const propRes1 = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${hostUser.token}`)
      .send({
        title: `${tag} PalaceLawn`,
        description: 'Grand lawn suited for weddings and baby showers',
        location: 'Jaipur',
        capacity: 150,
        pricing_minor: 500000,
        currency: 'INR',
        supported_event_types: ['wedding', 'baby shower', 'baby_shower', 'reception'],
      });
    assert.equal(propRes1.status, 201);
    const prop1 = propRes1.body.property;
    createdPropertyIds.push(prop1.id);
    assert.deepEqual(prop1.supported_event_types, ['wedding', 'baby_shower', 'reception']);

    const propRes2 = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${hostUser.token}`)
      .send({
        title: `${tag} ConferenceHall`,
        description: 'Corporate meetup and workshop auditorium',
        location: 'Jaipur',
        capacity: 80,
        pricing_minor: 300000,
        currency: 'INR',
        supported_event_types: ['corporate'],
      });
    assert.equal(propRes2.status, 201);
    const prop2 = propRes2.body.property;
    createdPropertyIds.push(prop2.id);

    // PG list filter by event_type
    const listWedding = await request(app).get(`/api/v1/properties?event_type=baby%20shower`);
    assert.equal(listWedding.status, 200);
    assert.ok(listWedding.body.properties.some((p) => p.id === prop1.id));
    assert.equal(listWedding.body.properties.some((p) => p.id === prop2.id), false);

    // Search fallback filter
    const pgSearch = await searchService.searchProperties(
      { q: tag, event_type: 'baby_shower' },
      { client: null },
    );
    assert.equal(pgSearch.properties.length, 1);
    assert.equal(pgSearch.properties[0].id, prop1.id);
    assert.deepEqual(pgSearch.properties[0].supported_event_types, ['wedding', 'baby_shower', 'reception']);

    // OpenSearch indexing + filter
    await publishOutbox({ batchSize: 100 });
    if (openSearchClient) {
      await waitFor(async () => {
        await openSearchClient.indices.refresh({ index: propsAlias });
        const d1 = await openSearchClient.get({ index: propsAlias, id: prop1.id }).catch(() => null);
        const d2 = await openSearchClient.get({ index: propsAlias, id: prop2.id }).catch(() => null);
        const s1 = d1?.body?._source || d1?._source;
        const s2 = d2?.body?._source || d2?._source;
        return s1 && s2 ? true : false;
      });

      const osSearch = await request(app).get(
        `/api/v1/search/properties?q=${encodeURIComponent(tag)}&event_type=wedding`,
      );
      assert.equal(osSearch.status, 200);
      assert.equal(osSearch.body.degraded, false);
      assert.equal(osSearch.body.properties.length, 1);
      assert.equal(osSearch.body.properties[0].id, prop1.id);
      assert.deepEqual(osSearch.body.properties[0].supported_event_types, ['wedding', 'baby_shower', 'reception']);
    }
  });

  it('enforces package ADMIN creation, rejects separate price fields, and hides packages with any non-ACTIVE service', async () => {
    const svcPhoto = await createServiceForProvider({
      title: 'Wedding Cinema',
      category: 'photography',
      kind: 'exclusive',
      priceMinor: 250000,
    });
    const svcDecor = await createServiceForProvider({
      title: 'Floral Mandap Decor',
      category: 'decoration',
      kind: 'exclusive',
      priceMinor: 180000,
    });

    const payload = {
      name: 'Wedding Essentials Bundle',
      event_type: 'wedding',
      description: 'Complete photography and floral mandap setup',
      cover_image_url: 'https://cdn.example.com/packages/wedding.webp',
      services: [
        { service_id: svcPhoto.id, quantity: 1 },
        { service_id: svcDecor.id, quantity: 2 },
      ],
    };

    // Non-admin blocked from creating/editing packages
    for (const nonAdmin of [customerA, hostUser, providerUser]) {
      const denied = await request(app)
        .post('/api/v1/packages')
        .set('Authorization', `Bearer ${nonAdmin.token}`)
        .send(payload);
      assert.equal(denied.status, 403);
    }

    // Separate package price or discount rejected cleanly
    const pricedAttempt = await request(app)
      .post('/api/v1/packages')
      .set('Authorization', `Bearer ${adminUser.token}`)
      .send({ ...payload, price_minor: 1000 });
    assert.equal(pricedAttempt.status, 400);
    assert.equal(pricedAttempt.body.error.code, 'VALIDATION_ERROR');

    // ADMIN creates package cleanly
    const createRes = await request(app)
      .post('/api/v1/packages')
      .set('Authorization', `Bearer ${adminUser.token}`)
      .send(payload);
    assert.equal(createRes.status, 201);
    const pkg = createRes.body.package;
    createdPackageIds.push(pkg.id);

    assert.equal(pkg.name, 'Wedding Essentials Bundle');
    assert.equal(pkg.event_type, 'wedding');
    assert.equal(pkg.price_minor, undefined);
    assert.equal(pkg.discount, undefined);
    assert.equal(pkg.services.length, 2);

    // Audit row created
    const auditCreate = await pool.query(
      `SELECT action FROM audit_logs WHERE entity = 'PACKAGE' AND entity_id = $1 AND action = 'PACKAGE_CREATE'`,
      [pkg.id],
    );
    assert.equal(auditCreate.rows.length, 1);

    // Public list & detail visible while all services are ACTIVE
    const pubList = await request(app).get('/api/v1/packages?event_type=wedding');
    assert.equal(pubList.status, 200);
    assert.ok(pubList.body.packages.some((p) => p.id === pkg.id));

    const pubDetail = await request(app).get(`/api/v1/packages/${pkg.id}`);
    assert.equal(pubDetail.status, 200);
    assert.equal(pubDetail.body.package.id, pkg.id);

    // Provider deactivates svcDecor -> package immediately vanishes from public endpoints
    const deactRes = await request(app)
      .put(`/api/v1/services/${svcDecor.id}`)
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({ status: 'INACTIVE' });
    assert.equal(deactRes.status, 200);

    const pubListWhileInactive = await request(app).get('/api/v1/packages');
    assert.equal(pubListWhileInactive.status, 200);
    assert.equal(pubListWhileInactive.body.packages.some((p) => p.id === pkg.id), false);

    const pubDetailWhileInactive = await request(app).get(`/api/v1/packages/${pkg.id}`);
    assert.equal(pubDetailWhileInactive.status, 404);

    // Reactivate service -> package visible again; ADMIN edits package
    await request(app)
      .put(`/api/v1/services/${svcDecor.id}`)
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({ status: 'ACTIVE' });

    const editRes = await request(app)
      .patch(`/api/v1/packages/${pkg.id}`)
      .set('Authorization', `Bearer ${adminUser.token}`)
      .send({
        name: 'Grand Reception Bundle',
        event_type: 'reception',
        services: [{ service_id: svcPhoto.id, quantity: 1 }],
      });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.package.name, 'Grand Reception Bundle');
    assert.equal(editRes.body.package.event_type, 'reception');
    assert.equal(editRes.body.package.services.length, 1);
  });

  it('enforces owner-only CRUD on customer events', async () => {
    const start = '2027-02-10T10:00:00.000Z';
    const end = '2027-02-12T18:00:00.000Z';

    // Non-customer role rejected
    const hostEventAttempt = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${hostUser.token}`)
      .send({
        name: 'Host Private Event',
        event_type: 'corporate',
        during: { start, end },
        guest_count: 30,
      });
    assert.equal(hostEventAttempt.status, 403);

    // Customer A creates event plan
    const createRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({
        name: 'Aarav & Ananya Anniversary',
        event_type: 'anniversary',
        during: { start, end },
        guest_count: 45,
        notes: 'Need outdoor acoustic music and vegetarian menu',
      });
    assert.equal(createRes.status, 201);
    const ev = createRes.body.event;
    createdEventIds.push(ev.id);
    assert.equal(ev.customer_id, customerA.id);
    assert.equal(ev.notes, 'Need outdoor acoustic music and vegetarian menu');

    // Customer B lists own events (does not see Customer A's event) and gets 403 on GET/PATCH/DELETE
    const listB = await request(app)
      .get('/api/v1/events/mine')
      .set('Authorization', `Bearer ${customerB.token}`);
    assert.equal(listB.status, 200);
    assert.equal(listB.body.events.some((e) => e.id === ev.id), false);

    assert.equal(
      (await request(app).get(`/api/v1/events/${ev.id}`).set('Authorization', `Bearer ${customerB.token}`)).status,
      403,
    );
    assert.equal(
      (
        await request(app)
          .patch(`/api/v1/events/${ev.id}`)
          .set('Authorization', `Bearer ${customerB.token}`)
          .send({ guest_count: 100 })
      ).status,
      403,
    );
    assert.equal(
      (await request(app).delete(`/api/v1/events/${ev.id}`).set('Authorization', `Bearer ${customerB.token}`)).status,
      403,
    );

    // Owner GET, PATCH, DELETE work cleanly
    const listA = await request(app)
      .get('/api/v1/events?event_type=anniversary')
      .set('Authorization', `Bearer ${customerA.token}`);
    assert.equal(listA.status, 200);
    assert.ok(listA.body.events.some((e) => e.id === ev.id));

    const getA = await request(app)
      .get(`/api/v1/events/${ev.id}`)
      .set('Authorization', `Bearer ${customerA.token}`);
    assert.equal(getA.status, 200);
    assert.equal(getA.body.event.name, 'Aarav & Ananya Anniversary');

    const patchA = await request(app)
      .patch(`/api/v1/events/${ev.id}`)
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ guest_count: 60, status: 'DRAFT' });
    assert.equal(patchA.status, 200);
    assert.equal(patchA.body.event.guest_count, 60);

    const delA = await request(app)
      .delete(`/api/v1/events/${ev.id}`)
      .set('Authorization', `Bearer ${customerA.token}`);
    assert.equal(delA.status, 200);
    assert.equal(delA.body.deleted, true);
  });

  it('expands packages into order snapshots from DB prices, verifies event ownership, and returns 422 naming inactive/full items', async () => {
    // 1. Property + services
    const propRes = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${hostUser.token}`)
      .send({
        title: 'Emerald Courtyard',
        description: 'Boutique courtyard for curated celebrations',
        location: 'Udaipur',
        capacity: 100,
        pricing_minor: 400000,
        currency: 'INR',
        supported_event_types: ['birthday', 'wedding'],
      });
    assert.equal(propRes.status, 201);
    const prop = propRes.body.property;
    createdPropertyIds.push(prop.id);

    const svcDj = await createServiceForProvider({
      title: 'Acoustic Live Band',
      category: 'music',
      kind: 'exclusive',
      priceMinor: 120000,
    });
    const svcBuffet = await createServiceForProvider({
      title: 'Artisan Dinner Buffet',
      category: 'catering',
      kind: 'capacity',
      capacity: 3,
      priceMinor: 80000,
    });

    // 2. Admin creates package with quantity=2 for buffet and quantity=1 for live band
    const pkgRes = await request(app)
      .post('/api/v1/packages')
      .set('Authorization', `Bearer ${adminUser.token}`)
      .send({
        name: 'Milestone Birthday Bundle',
        event_type: 'birthday',
        description: 'Live acoustic music and dinner buffet',
        services: [
          { service_id: svcDj.id, quantity: 1 },
          { service_id: svcBuffet.id, quantity: 2 },
        ],
      });
    assert.equal(pkgRes.status, 201);
    const pkg = pkgRes.body.package;
    createdPackageIds.push(pkg.id);

    // 3. Customer A creates an event plan
    const during = {
      start: '2027-03-15T10:00:00.000Z',
      end: '2027-03-17T10:00:00.000Z', // 2 days
    };
    const evRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({
        name: '40th Birthday Bash',
        event_type: 'birthday',
        during,
        guest_count: 50,
      });
    assert.equal(evRes.status, 201);
    const ev = evRes.body.event;
    createdEventIds.push(ev.id);

    // 4. Using another user's event_id -> 403 FORBIDDEN
    const wrongEventOrder = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerB.token}`)
      .send({
        property_id: prop.id,
        event_id: ev.id,
        package_id: pkg.id,
        during,
        guest_count: 50,
      });
    assert.equal(wrongEventOrder.status, 403);

    // 5. Client-sent price fields are strictly rejected (400)
    const tamperedOrder = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({
        property_id: prop.id,
        package_id: pkg.id,
        during,
        guest_count: 50,
        total_amount_minor: 1,
      });
    assert.equal(tamperedOrder.status, 400);
    assert.equal(tamperedOrder.body.error.code, 'VALIDATION_ERROR');

    // 6. Full capacity service in package (reserved=2, capacity=3, package requests qty=2 -> 2+2 > 3) -> 422 ITEM_INVALID naming item
    await pool.query(
      `INSERT INTO service_capacity (service_id, slot, capacity, reserved)
       VALUES ($1, '2027-03-15', 3, 2)
       ON CONFLICT (service_id, slot) DO UPDATE SET reserved = 2, capacity = 3`,
      [svcBuffet.id],
    );
    const fullOrderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({
        property_id: prop.id,
        event_id: ev.id,
        package_id: pkg.id,
        during,
        guest_count: 50,
      });
    assert.equal(fullOrderRes.status, 422);
    assert.equal(fullOrderRes.body.error.code, 'ITEM_INVALID');
    assert.ok(
      fullOrderRes.body.error.details.issues.some(
        (iss) =>
          iss.resource_id === svcBuffet.id &&
          iss.title === 'Artisan Dinner Buffet' &&
          iss.message.includes('Artisan Dinner Buffet'),
      ),
    );

    // Restore available slot capacity (reserved=0)
    await pool.query(
      `UPDATE service_capacity SET reserved = 0 WHERE service_id = $1 AND slot = '2027-03-15'`,
      [svcBuffet.id],
    );

    // 7. Inactive service inside package -> 422 ITEM_INVALID naming the inactive item
    const deactDjRes = await request(app)
      .put(`/api/v1/services/${svcDj.id}`)
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({ status: 'INACTIVE' });
    assert.equal(deactDjRes.status, 200);

    const inactiveOrderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({
        property_id: prop.id,
        event_id: ev.id,
        package_id: pkg.id,
        during,
        guest_count: 50,
      });
    assert.equal(inactiveOrderRes.status, 422);
    assert.equal(inactiveOrderRes.body.error.code, 'ITEM_INVALID');
    assert.ok(
      inactiveOrderRes.body.error.details.issues.some(
        (iss) =>
          iss.resource_id === svcDj.id &&
          iss.title === 'Acoustic Live Band' &&
          iss.message.includes('Acoustic Live Band'),
      ),
    );

    // Reactivate service
    await request(app)
      .put(`/api/v1/services/${svcDj.id}`)
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({ status: 'ACTIVE' });

    // 8. Valid package + event order creation expands snapshots accurately
    // Property: 400,000 * 2 = 800,000
    // DJ: 120,000 * 1 = 120,000
    // Buffet: 80,000 * 2 = 160,000
    // Total = 1,080,000 INR
    const okOrderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({
        property_id: prop.id,
        event_id: ev.id,
        package_id: pkg.id,
        during,
        guest_count: 50,
      });
    assert.equal(okOrderRes.status, 201, JSON.stringify(okOrderRes.body));
    const order = okOrderRes.body;
    createdOrderIds.push(order.id);

    assert.equal(order.event_id, ev.id);
    assert.equal(order.package_id, pkg.id);
    assert.equal(order.total_amount_minor, 1080000);
    assert.equal(order.items.length, 3);

    const djItem = order.items.find((i) => i.resource_id === svcDj.id);
    const buffetItem = order.items.find((i) => i.resource_id === svcBuffet.id);
    assert.equal(djItem.quantity, 1);
    assert.equal(djItem.unit_price_minor, 120000);
    assert.equal(buffetItem.quantity, 2);
    assert.equal(buffetItem.unit_price_minor, 80000);
    assert.equal(buffetItem.slot, '2027-03-15');

    // Hold works cleanly on package-expanded order
    const holdRes = await request(app)
      .post(`/api/v1/orders/${order.id}/hold`)
      .set('Authorization', `Bearer ${customerA.token}`);
    assert.equal(holdRes.status, 200);
    assert.equal(holdRes.body.status, 'HELD');

    // Changing service price later never changes stored order snapshot (BR-04)
    const priceChangeRes = await request(app)
      .put(`/api/v1/services/${svcDj.id}`)
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({ price_minor: 999999 });
    assert.equal(priceChangeRes.status, 200);

    const refetchOrder = await request(app)
      .get(`/api/v1/orders/${order.id}`)
      .set('Authorization', `Bearer ${customerA.token}`);
    assert.equal(refetchOrder.status, 200);
    assert.equal(refetchOrder.body.total_amount_minor, 1080000);

    // Check all 19 invariants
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
    assert.equal(
      invReport.results.find((r) => r.id === 'event_package_order_integrity').passed,
      true,
    );
  });
});
