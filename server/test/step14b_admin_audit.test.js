import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/infrastructure/postgres.js');
const { redis } = await import('../src/infrastructure/redis.js');
const {
  setUserAuthCacheClock,
  resetUserAuthCacheClock,
  clearUserAuthCache,
} = await import('../src/infrastructure/redis/userAuthCache.js');
const { usersRepository } = await import('../src/modules/users/repository.js');
const { propertiesRepository } = await import('../src/modules/properties/repository.js');
const { providersRepository } = await import('../src/modules/providers/repository.js');
const { servicesRepository } = await import('../src/modules/services/repository.js');
const { ordersRepository } = await import('../src/modules/orders/repository.js');
const { paymentsRepository } = await import('../src/modules/payments/repository.js');
const { paymentProvider } = await import('../src/infrastructure/payment/index.js');
const { FakePaymentProvider } = await import('../src/infrastructure/payment/fakeProvider.js');
const { adminService } = await import('../src/modules/admin/service.js');
const { bootstrapAdmin } = await import('../scripts/createAdmin.js');
const { publishOutbox, setPublisher, SqsPublisher } = await import(
  '../src/modules/outbox/publisher.js'
);
const { setupQueues, purgeAllQueues } = await import('../src/infrastructure/sqs/setupQueues.js');
const { createSearchIndexConsumer } = await import(
  '../src/workers/consumers/searchIndexConsumer.js'
);
const { openSearchClient } = await import('../src/infrastructure/opensearch/client.js');
const {
  ensureAliasesExist,
} = await import('../src/infrastructure/opensearch/setupIndices.js');
const {
  getPropertiesIndexAlias,
  getServicesIndexAlias,
} = await import('../src/infrastructure/opensearch/mappings.js');
const { env } = await import('../src/config/env.js');
const { register, registry } = await import('../src/infrastructure/metrics/index.js');
const { checkAllInvariants } = await import('../scripts/verifyInvariants.js');

const metricsReg = registry || register;

async function waitFor(fn, { timeoutMs = 6000, intervalMs = 60 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

describe('Step 14B: Admin Moderation, User Suspension Cache & Immutable Audit Logs', () => {
  const createdUserIds = [];
  const createdPropertyIds = [];
  const createdProviderIds = [];
  const createdServiceIds = [];
  const createdOrderIds = [];

  const fakeProvider = new FakePaymentProvider();
  const osPrefix = env.OPENSEARCH_INDEX_PREFIX;
  const propsAlias = getPropertiesIndexAlias(osPrefix);
  const svcsAlias = getServicesIndexAlias(osPrefix);
  let searchConsumer = null;

  let adminUser;
  let customerUser;
  let customer2User;
  let hostUser;
  let providerUser;

  const uniqueEmail = () => `mod_${crypto.randomUUID().slice(0, 8)}@example.com`;

  async function createUser(role = 'CUSTOMER') {
    const email = uniqueEmail();
    const password = 'Password123!';
    let userId;

    if (role === 'ADMIN') {
      const passwordHash = await bcrypt.hash(password, 10);
      const admin = await usersRepository.createUser({ email, role: 'ADMIN', passwordHash });
      userId = admin.id;
    } else {
      const reg = await request(app)
        .post('/api/v1/auth/register')
        .send({ email, password, role, full_name: 'Test User' });
      assert.equal(reg.status, 201);
      userId = reg.body.user.id;
    }
    createdUserIds.push(userId);

    const login = await request(app).post('/api/v1/auth/login').send({ email, password });
    assert.equal(login.status, 200);
    return {
      id: userId,
      email,
      password,
      role,
      token: login.body.accessToken,
    };
  }

  async function countAuditRowsForEntity(entityId) {
    const res = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM audit_logs WHERE entity_id = $1;',
      [entityId],
    );
    return res.rows[0].cnt;
  }

  before(async () => {
    await redis.flushdb();
    await pool.query(
      'TRUNCATE refunds, payments, provider_actions, notifications, processed_events, outbox, saga_instances, reservations, service_capacity, order_items, orders, idempotency_keys RESTART IDENTITY CASCADE;',
    );
    await pool.query('UPDATE properties SET rating_sum = 0, rating_count = 0 WHERE rating_sum <> 0 OR rating_count <> 0;');
    await pool.query('UPDATE services SET rating_sum = 0, rating_count = 0 WHERE rating_sum <> 0 OR rating_count <> 0;');

    await setupQueues();
    await purgeAllQueues();
    setPublisher(new SqsPublisher());

    adminUser = await createUser('ADMIN');
    customerUser = await createUser('CUSTOMER');
    customer2User = await createUser('CUSTOMER');
    hostUser = await createUser('HOST');
    providerUser = await createUser('PROVIDER');

    if (openSearchClient) {
      await ensureAliasesExist({ client: openSearchClient, indexPrefix: osPrefix });
      searchConsumer = createSearchIndexConsumer({
        indexPrefix: osPrefix,
        waitTimeSeconds: 0,
        pollDelayMs: 20,
      });
      searchConsumer.start();
    }
  });

  beforeEach(() => {
    resetUserAuthCacheClock();
    fakeProvider.reset();
    paymentProvider.setProvider(fakeProvider);
  });

  after(async () => {
    resetUserAuthCacheClock();
    if (searchConsumer) {
      await searchConsumer.stop();
    }
    if (openSearchClient) {
      for (const id of createdPropertyIds) {
        await openSearchClient.delete({ index: propsAlias, id }).catch(() => {});
      }
      for (const id of createdServiceIds) {
        await openSearchClient.delete({ index: svcsAlias, id }).catch(() => {});
      }
    }
    for (const id of createdOrderIds) {
      await pool.query('DELETE FROM outbox WHERE aggregate_id = $1;', [id]).catch(() => {});
      await pool.query('DELETE FROM orders WHERE id = $1;', [id]).catch(() => {});
    }
    for (const id of createdServiceIds) {
      await servicesRepository.deleteById(id).catch(() => {});
    }
    for (const id of createdProviderIds) {
      await providersRepository.deleteById(id).catch(() => {});
    }
    for (const id of createdPropertyIds) {
      await propertiesRepository.deleteById(id).catch(() => {});
    }
    for (const id of createdUserIds) {
      await clearUserAuthCache(id);
      await usersRepository.deleteById(id).catch(() => {});
    }
    await pool.end();
    redis.disconnect();
  });

  describe('1. RBAC & Input Validation (routes and service layer)', () => {
    it('rejects CUSTOMER, HOST, PROVIDER with 403 and unauthenticated with 401 across all admin endpoints', async () => {
      const dummyId = crypto.randomUUID();
      const checks = [
        ['get', '/api/v1/admin/users', null],
        ['post', `/api/v1/admin/users/${dummyId}/suspend`, { reason: 'Policy violation' }],
        ['post', `/api/v1/admin/users/${dummyId}/reactivate`, { reason: 'Resolved' }],
        ['post', `/api/v1/admin/properties/${dummyId}/moderate`, { status: 'SUSPENDED', reason: 'Bad listing' }],
        ['post', `/api/v1/admin/services/${dummyId}/moderate`, { status: 'SUSPENDED', reason: 'Bad service' }],
        ['get', '/api/v1/admin/orders', null],
        ['post', `/api/v1/admin/orders/${dummyId}/cancel`, { reason: 'Admin test' }],
        ['post', `/api/v1/admin/refunds/${dummyId}/retry`, { reason: 'Retry test' }],
        ['get', '/api/v1/admin/audit-logs', null],
      ];

      for (const [method, url, body] of checks) {
        const unauth = await request(app)[method](url).send(body || undefined);
        assert.equal(unauth.status, 401, `Expected 401 on ${method} ${url}`);

        for (const nonAdmin of [customerUser, hostUser, providerUser]) {
          const res = await request(app)
            [method](url)
            .set('Authorization', `Bearer ${nonAdmin.token}`)
            .send(body || undefined);
          assert.equal(res.status, 403, `Expected 403 for ${nonAdmin.role} on ${method} ${url}`);
        }
      }

      // Service layer also rejects non-ADMIN directly
      await assert.rejects(
        () => adminService.listUsers({}, { id: customerUser.id, role: 'CUSTOMER' }),
        (err) => err.code === 'FORBIDDEN' && err.httpStatus === 403,
      );
    });

    it('requires valid reason and rejects unknown fields', async () => {
      const missingReason = await request(app)
        .post(`/api/v1/admin/users/${customerUser.id}/suspend`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({});
      assert.equal(missingReason.status, 400);

      const unknownKey = await request(app)
        .post(`/api/v1/admin/users/${customerUser.id}/suspend`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ reason: 'Valid reason', sneaky: true });
      assert.equal(unknownKey.status, 400);
    });
  });

  describe('2. User Moderation, Short-TTL Auth Cache, Clock Control & Stale-Role Closure', () => {
    it('blocks suspended login immediately and revokes live JWT within cache TTL using controllable clock', async () => {
      const target = await createUser('CUSTOMER');
      let nowMs = Date.now();
      setUserAuthCacheClock(() => nowMs);

      // 1. Prime auth status cache with live token at t = 0
      const ok1 = await request(app)
        .get('/api/v1/orders')
        .set('Authorization', `Bearer ${target.token}`);
      assert.equal(ok1.status, 200);

      // 2. Filter users via admin endpoint and suspend customer
      const listRes = await request(app)
        .get(`/api/v1/admin/users?role=CUSTOMER&status=ACTIVE&search=${encodeURIComponent(target.email)}`)
        .set('Authorization', `Bearer ${adminUser.token}`);
      assert.equal(listRes.status, 200);
      assert.equal(listRes.body.users.length, 1);
      assert.equal(listRes.body.users[0].id, target.id);
      assert.equal(listRes.body.users[0].password_hash, undefined);

      const suspReqId = `req-susp-${crypto.randomUUID().slice(0, 8)}`;
      const suspendRes = await request(app)
        .post(`/api/v1/admin/users/${target.id}/suspend`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .set('X-Request-Id', suspReqId)
        .send({ reason: 'Repeated fraudulent disputes' });
      assert.equal(suspendRes.status, 200);
      assert.equal(suspendRes.body.user.status, 'SUSPENDED');
      assert.equal(suspendRes.body.user.suspension_reason, 'Repeated fraudulent disputes');

      // 3. Suspended user CANNOT log in immediately (direct PostgreSQL auth read)
      const loginBlocked = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: target.email, password: target.password });
      assert.equal(loginBlocked.status, 403);
      assert.equal(loginBlocked.body.error.code, 'ACCOUNT_SUSPENDED');

      // 4. Within short cache TTL (+5s < 30s), cached ACTIVE state still serves token (documenting bounded trade-off)
      nowMs += 5000;
      const withinTtl = await request(app)
        .get('/api/v1/orders')
        .set('Authorization', `Bearer ${target.token}`);
      assert.equal(withinTtl.status, 200);

      // 5. Advance controllable clock past TTL (+35s <= 60s): DB fallback detects SUSPENDED and rejects live token
      nowMs += 31000;
      const afterTtl = await request(app)
        .get('/api/v1/orders')
        .set('Authorization', `Bearer ${target.token}`);
      assert.equal(afterTtl.status, 403);
      assert.equal(afterTtl.body.error.code, 'ACCOUNT_SUSPENDED');

      // 6. Redis-outage / miss fallback check: clearing cache also rejects immediately from DB
      await clearUserAuthCache(target.id);
      const afterClear = await request(app)
        .get('/api/v1/orders')
        .set('Authorization', `Bearer ${target.token}`);
      assert.equal(afterClear.status, 403);

      // 7. Admin reactivates user -> past cache expiry, login & token succeed again
      const reactRes = await request(app)
        .post(`/api/v1/admin/users/${target.id}/reactivate`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ reason: 'Customer verified identity' });
      assert.equal(reactRes.status, 200);
      assert.equal(reactRes.body.user.status, 'ACTIVE');
      assert.equal(reactRes.body.user.suspension_reason, null);

      const loginOk = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: target.email, password: target.password });
      assert.equal(loginOk.status, 200);

      nowMs += 35000;
      // Pre-suspension token stays revoked (token_version incremented on suspension); fresh token works
      const oldTokenRevoked = await request(app)
        .get('/api/v1/orders')
        .set('Authorization', `Bearer ${target.token}`);
      assert.equal(oldTokenRevoked.status, 401);
      assert.equal(oldTokenRevoked.body.error.code, 'TOKEN_REVOKED');

      target.token = loginOk.body.accessToken;
      const tokenOkAgain = await request(app)
        .get('/api/v1/orders')
        .set('Authorization', `Bearer ${target.token}`);
      assert.equal(tokenOkAgain.status, 200);

      // 8. Stale-role fix verification: DB role change takes effect within cache TTL even on old JWT
      await pool.query("UPDATE users SET role = 'HOST' WHERE id = $1;", [target.id]);
      nowMs += 35000;
      const hostPingRes = await request(app)
        .get('/api/v1/host/ping')
        .set('Authorization', `Bearer ${target.token}`);
      assert.equal(hostPingRes.status, 200);

      // Audit logs captured both USER_SUSPEND (with request_id) and USER_REACTIVATE
      const audits = await request(app)
        .get(`/api/v1/admin/audit-logs?request_id=${suspReqId}`)
        .set('Authorization', `Bearer ${adminUser.token}`);
      assert.equal(audits.status, 200);
      assert.equal(audits.body.audit_logs.length, 1);
      assert.equal(audits.body.audit_logs[0].action, 'USER_SUSPEND');
      assert.equal(audits.body.audit_logs[0].entity_id, target.id);
      assert.equal(audits.body.audit_logs[0].before.status, 'ACTIVE');
      assert.equal(audits.body.audit_logs[0].after.status, 'SUSPENDED');
    });
  });

  describe('3. Listing Moderation (Properties & Services), Owner Visibility & OpenSearch', () => {
    it('suspends & reactivates property and service, bumps version, hides from public/search, shows reason to owners', async () => {
      const provRes = await request(app)
        .post('/api/v1/providers')
        .set('Authorization', `Bearer ${providerUser.token}`)
        .send({ business_name: 'Moderation Catering Co', bio: 'Catering team' });
      assert.equal(provRes.status, 201);
      createdProviderIds.push(provRes.body.id);

      const propRes = await request(app)
        .post('/api/v1/properties')
        .set('Authorization', `Bearer ${hostUser.token}`)
        .send({
          title: 'Moderated Sapphire Villa',
          description: 'Luxury beachfront estate in Goa',
          location: 'Goa',
          capacity: 20,
          pricing_minor: 150000,
          currency: 'INR',
        });
      assert.equal(propRes.status, 201);
      const property = propRes.body.property;
      createdPropertyIds.push(property.id);

      const svcRes = await request(app)
        .post('/api/v1/services')
        .set('Authorization', `Bearer ${providerUser.token}`)
        .send({
          name: 'Moderated Gold Platter',
          description: 'Full event catering platter',
          category: 'catering',
          kind: 'capacity',
          capacity: 10,
          price_minor: 5000,
          currency: 'INR',
        });
      assert.equal(svcRes.status, 201);
      const service = svcRes.body.service;
      createdServiceIds.push(service.id);

      await publishOutbox();
      if (openSearchClient) {
        await waitFor(async () => {
          await openSearchClient.indices.refresh({ index: propsAlias });
          await openSearchClient.indices.refresh({ index: svcsAlias });
          const p = await openSearchClient.get({ index: propsAlias, id: property.id }).catch(() => null);
          const s = await openSearchClient.get({ index: svcsAlias, id: service.id }).catch(() => null);
          return p && s ? true : null;
        });
      }

      // Prime detail/list/search caches so we prove cache invalidation on suspension
      const pubPropBefore = await request(app).get(`/api/v1/properties/${property.id}`);
      assert.equal(pubPropBefore.status, 200);
      const pubListBefore = await request(app).get('/api/v1/properties?location=Goa');
      assert.equal(pubListBefore.status, 200);
      assert.ok(pubListBefore.body.properties.some((p) => p.id === property.id));
      const searchPropBefore = await request(app).get('/api/v1/search/properties?q=Sapphire');
      assert.equal(searchPropBefore.status, 200);
      assert.ok(searchPropBefore.body.properties.some((p) => p.id === property.id));
      const searchSvcBefore = await request(app).get('/api/v1/search/services?q=Platter');
      assert.equal(searchSvcBefore.status, 200);
      assert.ok(searchSvcBefore.body.services.some((s) => s.id === service.id));

      // Admin suspends property & service
      const suspPropRes = await request(app)
        .post(`/api/v1/admin/properties/${property.id}/moderate`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ status: 'SUSPENDED', reason: 'Unverified safety certificate' });
      assert.equal(suspPropRes.status, 200);
      assert.equal(suspPropRes.body.property.status, 'SUSPENDED');
      assert.equal(suspPropRes.body.property.suspension_reason, 'Unverified safety certificate');
      assert.ok(Number(suspPropRes.body.property.version) > Number(property.version));

      const suspSvcRes = await request(app)
        .post(`/api/v1/admin/services/${service.id}/moderate`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ status: 'SUSPENDED', reason: 'Missing food hygiene permit' });
      assert.equal(suspSvcRes.status, 200);
      assert.equal(suspSvcRes.body.service.status, 'SUSPENDED');
      assert.equal(suspSvcRes.body.service.suspension_reason, 'Missing food hygiene permit');
      assert.ok(Number(suspSvcRes.body.service.version) > Number(service.version));

      // Outbox contains property.status_changed and service.status_changed events
      const outboxEvents = await pool.query(
        'SELECT event_type, payload FROM outbox WHERE aggregate_id = ANY($1::uuid[]);',
        [[property.id, service.id]],
      );
      assert.ok(outboxEvents.rows.some((r) => r.event_type === 'property.status_changed'));
      assert.ok(outboxEvents.rows.some((r) => r.event_type === 'service.status_changed'));

      // Publish outbox -> SQS searchIndexConsumer deletes SUSPENDED docs from OpenSearch
      await publishOutbox();
      if (openSearchClient) {
        await waitFor(async () => {
          await openSearchClient.indices.refresh({ index: propsAlias });
          await openSearchClient.indices.refresh({ index: svcsAlias });
          const propOsRes = await openSearchClient.search({
            index: propsAlias,
            body: { query: { ids: { values: [property.id] } } },
          });
          const svcOsRes = await openSearchClient.search({
            index: svcsAlias,
            body: { query: { ids: { values: [service.id] } } },
          });
          return propOsRes.body.hits.hits.length === 0 && svcOsRes.body.hits.hits.length === 0
            ? true
            : null;
        });
      }

      // Public detail, list, and search hide suspended listings immediately
      assert.equal((await request(app).get(`/api/v1/properties/${property.id}`)).status, 404);
      assert.equal((await request(app).get(`/api/v1/services/${service.id}`)).status, 404);

      const pubListAfter = await request(app).get('/api/v1/properties?location=Goa');
      assert.equal(pubListAfter.status, 200);
      assert.equal(pubListAfter.body.properties.some((p) => p.id === property.id), false);

      const searchPropAfter = await request(app).get('/api/v1/search/properties?q=Sapphire');
      assert.equal(searchPropAfter.body.properties.some((p) => p.id === property.id), false);
      const searchSvcAfter = await request(app).get('/api/v1/search/services?q=Platter');
      assert.equal(searchSvcAfter.body.services.some((s) => s.id === service.id), false);

      // Host & Provider see their own suspended listings and reason, and CANNOT self-reactivate
      const myProps = await request(app)
        .get('/api/v1/properties/mine')
        .set('Authorization', `Bearer ${hostUser.token}`);
      const ownProp = myProps.body.properties.find((p) => p.id === property.id);
      assert.equal(ownProp.status, 'SUSPENDED');
      assert.equal(ownProp.suspension_reason, 'Unverified safety certificate');

      const selfUnsuspendProp = await request(app)
        .put(`/api/v1/properties/${property.id}`)
        .set('Authorization', `Bearer ${hostUser.token}`)
        .send({ status: 'ACTIVE' });
      assert.equal(selfUnsuspendProp.status, 403);

      const mySvcs = await request(app)
        .get('/api/v1/services/mine')
        .set('Authorization', `Bearer ${providerUser.token}`);
      const ownSvc = mySvcs.body.services.find((s) => s.id === service.id);
      assert.equal(ownSvc.status, 'SUSPENDED');
      assert.equal(ownSvc.suspension_reason, 'Missing food hygiene permit');

      const selfUnsuspendSvc = await request(app)
        .put(`/api/v1/services/${service.id}`)
        .set('Authorization', `Bearer ${providerUser.token}`)
        .send({ status: 'ACTIVE' });
      assert.equal(selfUnsuspendSvc.status, 403);

      // Check Step 14B invariant checker detects ZERO violations while listings are SUSPENDED
      const invReport = await checkAllInvariants({
        osClient: openSearchClient,
        indexPrefix: osPrefix,
        requireSearch: Boolean(openSearchClient),
        requireMockStats: false,
      });
      const osInv = invReport.results.find((r) => r.id === 'suspended_listings_absent_from_search');
      const auditInv = invReport.results.find((r) => r.id === 'admin_actions_have_audit_logs');
      assert.equal(osInv.passed, true, osInv.detail);
      assert.equal(auditInv.passed, true, auditInv.detail);

      // Admin reactivates property & service -> back to ACTIVE with higher version, reason cleared
      const reactProp = await request(app)
        .post(`/api/v1/admin/properties/${property.id}/moderate`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ status: 'ACTIVE', reason: 'Certificate verified' });
      assert.equal(reactProp.status, 200);
      assert.equal(reactProp.body.property.status, 'ACTIVE');
      assert.equal(reactProp.body.property.suspension_reason, null);
      assert.equal((await request(app).get(`/api/v1/properties/${property.id}`)).status, 200);

      // Re-reactivate service too so search consumer puts both back cleanly
      const reactSvc = await request(app)
        .post(`/api/v1/admin/services/${service.id}/moderate`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ status: 'ACTIVE', reason: 'Permit verified' });
      assert.equal(reactSvc.status, 200);
      await publishOutbox();
      if (openSearchClient) {
        await waitFor(async () => {
          await openSearchClient.indices.refresh({ index: propsAlias });
          await openSearchClient.indices.refresh({ index: svcsAlias });
          const p = await openSearchClient.get({ index: propsAlias, id: property.id }).catch(() => null);
          const s = await openSearchClient.get({ index: svcsAlias, id: service.id }).catch(() => null);
          return p && s ? true : null;
        });
      }
    });
  });

  describe('4. Admin Orders List, Admin Cancel, Refund Retry & Transactional Audit Rules', () => {
    it('lists orders with payment/refund state, cancels via admin, and retries a FAILED refund atomically', async () => {
      const propRes = await request(app)
        .post('/api/v1/properties')
        .set('Authorization', `Bearer ${hostUser.token}`)
        .send({
          title: 'Admin Order Test Venue',
          description: 'Estate for admin cancel and refund retry test',
          location: 'Jaipur',
          capacity: 30,
          pricing_minor: 80000,
          currency: 'INR',
        });
      const prop = propRes.body.property;
      createdPropertyIds.push(prop.id);

      const start = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString();
      const end = new Date(Date.now() + 22 * 24 * 60 * 60 * 1000).toISOString();
      const orderRes = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer2User.token}`)
        .send({ property_id: prop.id, during: { start, end }, guest_count: 4, services: [] });
      assert.equal(orderRes.status, 201);
      const orderId = orderRes.body.id;
      createdOrderIds.push(orderId);

      await request(app)
        .post(`/api/v1/orders/${orderId}/hold`)
        .set('Authorization', `Bearer ${customer2User.token}`);

      const payRes = await request(app)
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${customer2User.token}`)
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ order_id: orderId });
      assert.equal(payRes.status, 202);

      const wh = fakeProvider.signWebhookPayload({
        event_id: `evt_${crypto.randomUUID()}`,
        type: 'payment.succeeded',
        data: {
          reference: payRes.body.provider_reference,
          status: 'SUCCESS',
          amount_minor: payRes.body.amount_minor,
          currency: payRes.body.currency,
        },
      });
      await request(app)
        .post('/api/v1/payments/webhook')
        .set('X-Signature', wh.signatureHeader)
        .set('Content-Type', 'application/json')
        .send(wh.rawBody);

      // Force permanent refund failure on initial admin cancellation
      fakeProvider.shouldFailRefundPermanently = true;
      const cancelReqId = `req-admin-cancel-${crypto.randomUUID().slice(0, 8)}`;
      const cancelRes = await request(app)
        .post(`/api/v1/admin/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .set('X-Request-Id', cancelReqId)
        .send({ reason: 'Host emergency maintenance' });
      assert.equal(cancelRes.status, 202);
      assert.equal(cancelRes.body.status, 'CANCELLING');
      assert.equal(cancelRes.body.refund.status, 'FAILED');
      const refundId = cancelRes.body.refund.id;

      // Admin orders endpoint filters by status & today date and includes payment & refunds state
      const todayIso = new Date().toISOString().slice(0, 10);
      const ordersListRes = await request(app)
        .get(`/api/v1/admin/orders?status=CANCELLING&date=${todayIso}`)
        .set('Authorization', `Bearer ${adminUser.token}`);
      assert.equal(ordersListRes.status, 200);
      const foundOrder = ordersListRes.body.orders.find((o) => o.id === orderId);
      assert.ok(foundOrder);
      assert.equal(foundOrder.payment.id, payRes.body.id);
      assert.equal(foundOrder.refunds[0].id, refundId);
      assert.equal(foundOrder.refunds[0].status, 'FAILED');

      // Retry FAILED refund once provider recovers
      fakeProvider.shouldFailRefundPermanently = false;
      const retryReqId = `req-admin-retry-${crypto.randomUUID().slice(0, 8)}`;
      const retryRes = await request(app)
        .post(`/api/v1/admin/refunds/${refundId}/retry`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .set('X-Request-Id', retryReqId)
        .send({ reason: 'Gateway incident cleared' });
      assert.equal(retryRes.status, 200);
      assert.equal(retryRes.body.execution_status, 'SUCCEEDED');
      assert.equal(retryRes.body.refund.status, 'SUCCEEDED');

      // Order moved to CANCELLED and payment to REFUNDED
      assert.equal((await ordersRepository.findById(orderId)).status, 'CANCELLED');
      assert.equal((await paymentsRepository.findById(payRes.body.id)).status, 'REFUNDED');

      // Failed action creates ZERO audit rows: retry same SUCCEEDED refund returns 409 and adds 0 rows
      const countBeforeFail = await countAuditRowsForEntity(refundId);
      const dupRetry = await request(app)
        .post(`/api/v1/admin/refunds/${refundId}/retry`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ reason: 'Duplicate retry attempt' });
      assert.equal(dupRetry.status, 409);
      assert.equal(await countAuditRowsForEntity(refundId), countBeforeFail);
      assert.equal(countBeforeFail, 1);

      // Failed missing user suspend creates ZERO audit rows
      const ghostId = crypto.randomUUID();
      const missingRes = await request(app)
        .post(`/api/v1/admin/users/${ghostId}/suspend`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ reason: 'Nonexistent user' });
      assert.equal(missingRes.status, 404);
      assert.equal(await countAuditRowsForEntity(ghostId), 0);
    });
  });

  describe('5. Audit Log Immutability, Secret Scrubbing, Filters/Pagination & Bootstrap CLI', () => {
    it('prohibits UPDATE and DELETE on audit_logs via trigger and stores zero secrets', async () => {
      const sampleRes = await pool.query('SELECT id FROM audit_logs LIMIT 1;');
      const rowId = sampleRes.rows[0].id;

      await assert.rejects(
        () => pool.query("UPDATE audit_logs SET reason = 'tampered' WHERE id = $1;", [rowId]),
        (err) => err.code === '42501',
      );
      await assert.rejects(
        () => pool.query('DELETE FROM audit_logs WHERE id = $1;', [rowId]),
        (err) => err.code === '42501',
      );

      // Verify zero password_hash or secret keys appear inside JSONB audit snapshots
      const leaks = await pool.query(`
        SELECT COUNT(*)::int AS cnt
        FROM audit_logs
        WHERE before_state::text ILIKE '%password%'
           OR after_state::text ILIKE '%password%'
           OR details::text ILIKE '%password%';
      `);
      assert.equal(leaks.rows[0].cnt, 0);
    });

    it('filters audit logs by actor, action, entity, request_id, date and paginates accurately', async () => {
      const today = new Date().toISOString().slice(0, 10);
      const p1 = await request(app)
        .get(
          `/api/v1/admin/audit-logs?actor=${adminUser.id}&action=ORDER_CANCEL&entity=ORDER&date=${today}&page=1&limit=1`,
        )
        .set('Authorization', `Bearer ${adminUser.token}`);
      assert.equal(p1.status, 200);
      assert.equal(p1.body.audit_logs.length, 1);
      assert.equal(p1.body.audit_logs[0].actor_id, adminUser.id);
      assert.equal(p1.body.audit_logs[0].action, 'ORDER_CANCEL');
      assert.equal(p1.body.audit_logs[0].entity, 'ORDER');
      assert.ok(p1.body.audit_logs[0].request_id);

      const pageCheck = await request(app)
        .get(`/api/v1/admin/audit-logs?actor=${adminUser.id}&page=1&limit=2`)
        .set('Authorization', `Bearer ${adminUser.token}`);
      assert.equal(pageCheck.status, 200);
      assert.equal(pageCheck.body.audit_logs.length, 2);
      assert.ok(pageCheck.body.pagination.total >= 2);
    });

    it('admin:create refuses in production unless allowed, creates first admin + audit row, and exports metrics', async () => {
      const prodEmail = `boot_${crypto.randomUUID().slice(0, 8)}@example.com`;

      await assert.rejects(
        () =>
          bootstrapAdmin({
            email: prodEmail,
            password: 'AdminPassword123!',
            nodeEnv: 'production',
            adminBootstrapAllowed: false,
          }),
        /ADMIN_BOOTSTRAP_ALLOWED=true/,
      );

      const { user, auditLog } = await bootstrapAdmin({
        email: prodEmail,
        password: 'AdminPassword123!',
        nodeEnv: 'production',
        adminBootstrapAllowed: true,
      });
      createdUserIds.push(user.id);

      assert.equal(user.role, 'ADMIN');
      assert.equal(auditLog.action, 'ADMIN_BOOTSTRAP');
      assert.equal(auditLog.actor_id, user.id);
      assert.equal(auditLog.after.email, prodEmail);
      assert.equal(auditLog.after.password_hash, undefined);

      // Duplicate bootstrap email fails cleanly
      await assert.rejects(
        () =>
          bootstrapAdmin({
            email: prodEmail,
            password: 'AdminPassword123!',
            nodeEnv: 'test',
          }),
        /already exists/,
      );

      // Metrics registered & incremented
      const metricsText = await metricsReg.metrics();
      assert.match(metricsText, /nestly_admin_moderation_actions_total/);
      assert.match(metricsText, /nestly_auth_suspended_rejections_total/);

      // Final invariants check across all 16 checks
      const finalInv = await checkAllInvariants({
        osClient: openSearchClient,
        indexPrefix: osPrefix,
        requireSearch: Boolean(openSearchClient),
        requireMockStats: false,
      });
      const structuralFails = finalInv.results.filter((r) => !r.transient && !r.passed);
      assert.equal(
        structuralFails.length,
        0,
        `Structural failures: ${JSON.stringify(structuralFails)}`,
      );
      assert.equal(finalInv.results.find((r) => r.id === 'admin_actions_have_audit_logs').passed, true);
    });
  });
});
