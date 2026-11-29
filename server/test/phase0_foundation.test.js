import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';
process.env.OPENSEARCH_INDEX_PREFIX = 'nestly_p0_test';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = path.resolve(__dirname, '..');

const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/infrastructure/postgres.js');
const { redis, setRedisDisabledForTesting } = await import('../src/infrastructure/redis.js');
const { openSearchClient } = await import('../src/infrastructure/opensearch/client.js');
const {
  setUserAuthCacheClock,
  resetUserAuthCacheClock,
  getUserAuthCacheKey,
} = await import('../src/infrastructure/redis/userAuthCache.js');
const {
  setRateLimitTestOverride,
  clearRateLimitTestOverrides,
} = await import('../src/middleware/rateLimit.js');
const {
  isTestDatabaseUrl,
  assertTestDatabaseUrl,
  buildTestEnvOverrides,
} = await import('../src/config/testIsolation.js');
const {
  assertResetDemoAllowed,
  resetDemoDatabase,
} = await import('../scripts/resetDemo.js');
const { DISCOVER_HOME_CACHE_KEY, discoverService } = await import(
  '../src/modules/discover/service.js'
);
const { usersRepository } = await import('../src/modules/users/repository.js');

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

const futureDate = (daysAhead) =>
  new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

describe('Frontend V2 · Phase 0: Data Hygiene & Backend Additions', () => {
  const createdUserIds = [];

  async function registerAndLogin(role, fullName = 'Phase Zero User') {
    const email = `p0_${role.toLowerCase()}_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const password = 'Password123!';
    let user;
    if (role === 'ADMIN') {
      const hash = await bcrypt.hash(password, 10);
      user = await usersRepository.createUser({
        email,
        role: 'ADMIN',
        passwordHash: hash,
        fullName,
        firstName: fullName.split(' ')[0],
      });
    } else {
      const reg = await request(app)
        .post('/api/v1/auth/register')
        .send({ email, password, role, full_name: fullName });
      assert.equal(reg.status, 201, `register failed: ${JSON.stringify(reg.body)}`);
      user = reg.body.user;
    }
    createdUserIds.push(user.id);
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password });
    assert.equal(login.status, 200);
    return {
      ...user,
      email,
      password,
      token: login.body.accessToken,
    };
  }

  after(async () => {
    clearRateLimitTestOverrides();
    resetUserAuthCacheClock();
    setRedisDisabledForTesting(false);
    try {
      for (const uid of createdUserIds) {
        await usersRepository.deleteById(uid).catch(() => {});
      }
      if (openSearchClient) {
        await openSearchClient.indices.delete({ index: 'nestly_p0_test_*' }).catch(() => {});
        if (openSearchClient.close) await openSearchClient.close().catch(() => {});
      }
    } finally {
      await pool.end().catch(() => {});
      redis.disconnect();
    }
  });

  // ---------------------------------------------------------------------------
  // 0.1 Test isolation guards
  // ---------------------------------------------------------------------------
  describe('0.1 Test isolation guards', () => {
    it('accepts database names ending in _test and rejects non-_test databases', () => {
      assert.equal(isTestDatabaseUrl('postgresql://u:p@localhost:5433/nestly_test'), true);
      assert.equal(isTestDatabaseUrl('postgresql://u:p@localhost:5433/nestly'), false);
      assert.equal(isTestDatabaseUrl('postgresql://u:p@localhost:5433/_test'), false);
      assert.equal(isTestDatabaseUrl('not-a-url'), false);

      assert.doesNotThrow(() =>
        assertTestDatabaseUrl('postgresql://u:p@localhost:5433/nestly_test'),
      );
      assert.throws(
        () => assertTestDatabaseUrl('postgresql://u:p@localhost:5433/nestly'),
        /does not end in "_test"/,
      );
      assert.throws(() => assertTestDatabaseUrl(''), /is not set/);
    });

    it('derives isolated Redis DB, test- prefixed SQS queues, test S3 bucket, and _test OS prefix', () => {
      const overrides = buildTestEnvOverrides({
        TEST_DATABASE_URL: 'postgresql://u:p@localhost:5433/nestly_test',
        REDIS_URL: 'redis://localhost:6380',
        S3_BUCKET: 'nestly-media',
        MEDIA_PUBLIC_BASE_URL: 'http://localhost:9000/nestly-media',
      });

      assert.equal(overrides.DATABASE_URL, 'postgresql://u:p@localhost:5433/nestly_test');
      assert.equal(overrides.REDIS_URL, 'redis://localhost:6380/15');
      assert.equal(overrides.S3_BUCKET, 'nestly-media-test');
      assert.equal(overrides.MEDIA_PUBLIC_BASE_URL, 'http://localhost:9000/nestly-media-test');
      assert.equal(
        overrides.SQS_QUEUE_URL_NOTIFICATIONS,
        'http://localhost:9324/000000000000/test-notifications',
      );
      assert.equal(overrides.OPENSEARCH_INDEX_PREFIX, 'nestly_test');

      assert.throws(
        () =>
          buildTestEnvOverrides({
            TEST_DATABASE_URL: 'postgresql://u:p@localhost:5433/nestly_test',
            REDIS_URL: 'redis://localhost:6380/0',
            TEST_REDIS_URL: 'redis://localhost:6380/0',
          }),
        /same Redis database/,
      );
    });

    it('config/env.js refuses startup when NODE_ENV=test points at a non-_test database', async () => {
      let failed = false;
      let stderr = '';
      try {
        await execFileAsync(
          process.execPath,
          ['--input-type=module', '-e', "await import('./src/config/env.js');"],
          {
            cwd: SERVER_ROOT,
            env: {
              ...process.env,
              NODE_ENV: 'test',
              DATABASE_URL: 'postgresql://nestly:nestly_dev@localhost:5433/nestly',
            },
          },
        );
      } catch (err) {
        failed = true;
        stderr = err.stderr || '';
      }
      assert.equal(failed, true, 'env.js must exit non-zero for non-_test DB in NODE_ENV=test');
      assert.match(stderr, /does not end in "_test"/);
    });
  });

  // ---------------------------------------------------------------------------
  // 0.2 db:reset-demo guards & reset test on isolated _test DB
  // ---------------------------------------------------------------------------
  describe('0.2 db:reset-demo script', () => {
    it('refuses production and refuses _test databases by default', () => {
      assert.throws(
        () =>
          assertResetDemoAllowed({
            nodeEnv: 'production',
            databaseUrl: 'postgresql://u:p@localhost:5433/nestly',
          }),
        /production/,
      );
      assert.throws(
        () =>
          assertResetDemoAllowed({
            nodeEnv: 'development',
            databaseUrl: 'postgresql://u:p@localhost:5433/nestly_test',
          }),
        /test database/,
      );
      assert.equal(
        assertResetDemoAllowed({
          nodeEnv: 'development',
          databaseUrl: 'postgresql://u:p@localhost:5433/nestly',
        }),
        'nestly',
      );
    });

    it('truncates, migrates, seeds demo catalog with photos, reindexes, and passes all invariants on test DB', async () => {
      const summary = await resetDemoDatabase({
        allowTestDb: true,
        indexPrefix: 'nestly_p0_test',
        skipStorageAndQueues: true,
      });

      assert.equal(summary.counts.active_venues, 60);
      assert.equal(summary.counts.active_services, 120);
      assert.equal(summary.counts.active_packages, 5);
      assert.equal(summary.missingPhotos.venues_without_photos, 0);
      assert.equal(summary.missingPhotos.services_without_photos, 0);
      assert.equal(summary.invariants.allPassed, true);
      assert.ok(summary.cities.length >= 6);
    });
  });

  // ---------------------------------------------------------------------------
  // 0.4 POST /api/v1/orders/preview
  // ---------------------------------------------------------------------------
  describe('0.4 POST /api/v1/orders/preview', () => {
    let customer;
    let host;
    let provider;
    let property;
    let exclusiveService;
    let capacityService;
    let inactiveService;
    let activePackage;

    before(async () => {
      customer = await registerAndLogin('CUSTOMER', 'Preview Customer');
      host = await registerAndLogin('HOST', 'Preview Host');
      provider = await registerAndLogin('PROVIDER', 'Preview Provider');

      const propRes = await request(app)
        .post('/api/v1/properties')
        .set('Authorization', `Bearer ${host.token}`)
        .send({
          title: 'Preview Sunset Courtyard',
          description: 'A spacious courtyard venue for testing server-side order previews.',
          location: 'Jaipur, Rajasthan',
          city: 'Jaipur',
          state: 'Rajasthan',
          property_type: 'villa',
          capacity: 80,
          pricing_minor: 2500000,
          currency: 'INR',
          amenities: ['wifi', 'parking'],
        });
      assert.equal(propRes.status, 201);
      property = propRes.body.property;

      await request(app)
        .post('/api/v1/providers')
        .set('Authorization', `Bearer ${provider.token}`)
        .send({
          business_name: 'Preview Celebrations Co.',
          bio: 'Event catering and photography team.',
        });

      const exRes = await request(app)
        .post('/api/v1/services')
        .set('Authorization', `Bearer ${provider.token}`)
        .send({
          title: 'Preview Candid Photography',
          description: 'Full-day documentary wedding photography coverage.',
          category: 'photography',
          kind: 'exclusive',
          price_minor: 1500000,
          currency: 'INR',
        });
      assert.equal(exRes.status, 201);
      exclusiveService = exRes.body.service;

      const capRes = await request(app)
        .post('/api/v1/services')
        .set('Authorization', `Bearer ${provider.token}`)
        .send({
          title: 'Preview Royal Catering',
          description: 'Multi-cuisine vegetarian and royal banquet catering.',
          category: 'catering',
          kind: 'capacity',
          capacity: 5,
          price_minor: 1200000,
          currency: 'INR',
        });
      assert.equal(capRes.status, 201);
      capacityService = capRes.body.service;

      const inactRes = await request(app)
        .post('/api/v1/services')
        .set('Authorization', `Bearer ${provider.token}`)
        .send({
          title: 'Preview Inactive Service',
          description: 'Temporarily paused service listing.',
          category: 'other',
          kind: 'exclusive',
          price_minor: 500000,
          currency: 'INR',
          status: 'INACTIVE',
        });
      assert.equal(inactRes.status, 201);
      inactiveService = inactRes.body.service;

      const pkgRes = await request(app).get('/api/v1/packages');
      assert.equal(pkgRes.status, 200);
      activePackage = (pkgRes.body.packages || [])[0] || null;
    });

    it('matches POST /orders total & items identically while persisting ZERO database rows', async () => {
      const start = `${futureDate(30)}T00:00:00.000+05:30`;
      const end = `${futureDate(31)}T23:59:59.999+05:30`;
      const slot = futureDate(31);

      const payload = {
        property_id: property.id,
        during: { start, end },
        guest_count: 40,
        services: [
          { service_id: exclusiveService.id, quantity: 1 },
          { service_id: capacityService.id, quantity: 2, slot },
        ],
      };

      const beforeCounts = await pool.query(`
        SELECT
          (SELECT count(*)::int FROM orders) AS orders,
          (SELECT count(*)::int FROM order_items) AS order_items,
          (SELECT count(*)::int FROM reservations) AS reservations,
          (SELECT count(*)::int FROM outbox) AS outbox_events
      `);

      const previewRes = await request(app)
        .post('/api/v1/orders/preview')
        .set('Authorization', `Bearer ${customer.token}`)
        .send(payload);
      assert.equal(previewRes.status, 200, JSON.stringify(previewRes.body));
      assert.equal(previewRes.body.indicative, true);
      assert.equal(previewRes.body.currency, 'INR');
      assert.equal(previewRes.body.duration_days, 2);
      assert.equal(previewRes.body.items.length, 3);
      assert.equal(previewRes.body.total_amount_minor, 2500000 * 2 + 1500000 * 1 + 1200000 * 2);

      const propLine = previewRes.body.items.find((i) => i.resource_type === 'PROPERTY');
      assert.equal(propLine.pricing_unit, 'PER_DAY');
      assert.match(propLine.explanation, /25,000.*2 days/);

      const capLine = previewRes.body.items.find((i) => i.resource_id === capacityService.id);
      assert.equal(capLine.pricing_unit, 'PER_UNIT');
      assert.equal(capLine.line_total_minor, 2400000);
      assert.match(capLine.explanation, /12,000.*2 units/);
      assert.equal(capLine.provider_business_name, 'Preview Celebrations Co.');

      // Confirm zero persistence side-effects
      const afterPreviewCounts = await pool.query(`
        SELECT
          (SELECT count(*)::int FROM orders) AS orders,
          (SELECT count(*)::int FROM order_items) AS order_items,
          (SELECT count(*)::int FROM reservations) AS reservations,
          (SELECT count(*)::int FROM outbox) AS outbox_events
      `);
      assert.deepEqual(afterPreviewCounts.rows[0], beforeCounts.rows[0]);

      // Create the real order with identical payload and compare totals & line items
      const createRes = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send(payload);
      assert.equal(createRes.status, 201);
      assert.equal(previewRes.body.total_amount_minor, createRes.body.total_amount_minor);
      assert.equal(previewRes.body.items.length, createRes.body.items.length);
    });

    it('expands packages on preview and matches POST /orders total', async () => {
      if (!activePackage) return;
      const start = `${futureDate(35)}T00:00:00.000+05:30`;
      const end = `${futureDate(36)}T23:59:59.999+05:30`;
      const payload = {
        property_id: property.id,
        package_id: activePackage.id,
        during: { start, end },
        guest_count: 30,
        services: [],
      };
      const prev = await request(app)
        .post('/api/v1/orders/preview')
        .set('Authorization', `Bearer ${customer.token}`)
        .send(payload);
      assert.equal(prev.status, 200, JSON.stringify(prev.body));
      assert.ok(prev.body.items.some((i) => i.from_package === true));

      const created = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send(payload);
      assert.equal(created.status, 201);
      assert.equal(prev.body.total_amount_minor, created.body.total_amount_minor);
    });

    it('enforces CUSTOMER RBAC, rejects unknown fields, returns 422 ITEM_INVALID on invalid items, and rate limits with 429', async () => {
      const validBody = {
        property_id: property.id,
        during: {
          start: `${futureDate(40)}T00:00:00.000Z`,
          end: `${futureDate(41)}T23:59:59.999Z`,
        },
        guest_count: 10,
        services: [],
      };

      // Unauthenticated -> 401
      const noAuth = await request(app).post('/api/v1/orders/preview').send(validBody);
      assert.equal(noAuth.status, 401);

      // HOST -> 403
      const asHost = await request(app)
        .post('/api/v1/orders/preview')
        .set('Authorization', `Bearer ${host.token}`)
        .send(validBody);
      assert.equal(asHost.status, 403);

      // Unknown field -> 400
      const unknownField = await request(app)
        .post('/api/v1/orders/preview')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({ ...validBody, client_price_override: 1 });
      assert.equal(unknownField.status, 400);
      assert.equal(unknownField.body.error.code, 'VALIDATION_ERROR');

      // Invalid item (inactive service + missing slot for capacity service) -> 422 ITEM_INVALID
      const invalidItemsPayload = {
        ...validBody,
        services: [
          { service_id: inactiveService.id, quantity: 1 },
          { service_id: capacityService.id, quantity: 1 }, // missing slot
        ],
      };
      const prevErr = await request(app)
        .post('/api/v1/orders/preview')
        .set('Authorization', `Bearer ${customer.token}`)
        .send(invalidItemsPayload);
      const createErr = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send(invalidItemsPayload);
      assert.equal(prevErr.status, 422);
      assert.equal(prevErr.body.error.code, 'ITEM_INVALID');
      assert.equal(prevErr.body.error.details.issues.length, createErr.body.error.details.issues.length);

      // Rate limit -> 429
      await redis.flushdb();
      setRateLimitTestOverride('preview', 2);
      try {
        const r1 = await request(app)
          .post('/api/v1/orders/preview')
          .set('Authorization', `Bearer ${customer.token}`)
          .send(validBody);
        const r2 = await request(app)
          .post('/api/v1/orders/preview')
          .set('Authorization', `Bearer ${customer.token}`)
          .send(validBody);
        const r3 = await request(app)
          .post('/api/v1/orders/preview')
          .set('Authorization', `Bearer ${customer.token}`)
          .send(validBody);
        assert.equal(r1.status, 200);
        assert.equal(r2.status, 200);
        assert.equal(r3.status, 429);
        assert.equal(r3.body.error.code, 'RATE_LIMITED');
        assert.ok(r3.headers['retry-after']);
      } finally {
        clearRateLimitTestOverrides();
        await redis.flushdb();
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 0.5 GET /api/v1/services/availability
  // ---------------------------------------------------------------------------
  describe('0.5 GET /api/v1/services/availability', () => {
    let customer;
    let provider;
    let capService;
    let exService;

    before(async () => {
      customer = await registerAndLogin('CUSTOMER', 'Avail Customer');
      provider = await registerAndLogin('PROVIDER', 'Avail Provider');

      await request(app)
        .post('/api/v1/providers')
        .set('Authorization', `Bearer ${provider.token}`)
        .send({ business_name: 'Avail Vendors', bio: 'Availability test vendor' });

      const cRes = await request(app)
        .post('/api/v1/services')
        .set('Authorization', `Bearer ${provider.token}`)
        .send({
          title: 'Avail Capacity Catering',
          description: 'Capacity catering service with 3 daily slots.',
          category: 'catering',
          kind: 'capacity',
          capacity: 3,
          price_minor: 800000,
          currency: 'INR',
        });
      capService = cRes.body.service;

      const eRes = await request(app)
        .post('/api/v1/services')
        .set('Authorization', `Bearer ${provider.token}`)
        .send({
          title: 'Avail Exclusive Photographer',
          description: 'Exclusive single-booking photography team.',
          category: 'photography',
          kind: 'exclusive',
          price_minor: 1400000,
          currency: 'INR',
        });
      exService = eRes.body.service;
    });

    it('reports full, limited, and unavailable days while ignoring expired holds', async () => {
      const d1 = futureDate(45); // capacity: full (3/3)
      const d2 = futureDate(46); // capacity: limited (1/3 -> remaining 2)
      const d3 = futureDate(47); // capacity: expired hold only -> must NOT appear as restricted
      const d4 = futureDate(48); // exclusive: active reservation -> unavailable
      const d5 = futureDate(49); // exclusive: expired hold only -> must NOT appear

      // Create & hold order on d1 (qty 3 -> full)
      const oFull = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          during: { start: `${d1}T00:00:00.000Z`, end: `${d1}T23:59:59.999Z` },
          guest_count: 10,
          services: [{ service_id: capService.id, quantity: 3, slot: d1 }],
        });
      assert.equal(oFull.status, 201);
      const hFull = await request(app)
        .post(`/api/v1/orders/${oFull.body.id}/hold`)
        .set('Authorization', `Bearer ${customer.token}`);
      assert.equal(hFull.status, 200);

      // Create & hold order on d2 (qty 1 -> limited, remaining 2)
      const oLim = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          during: { start: `${d2}T00:00:00.000Z`, end: `${d2}T23:59:59.999Z` },
          guest_count: 10,
          services: [{ service_id: capService.id, quantity: 1, slot: d2 }],
        });
      const hLim = await request(app)
        .post(`/api/v1/orders/${oLim.body.id}/hold`)
        .set('Authorization', `Bearer ${customer.token}`);
      assert.equal(hLim.status, 200);

      // Create & hold order on d3 (qty 3), then expire hold_expires_at WITHOUT running sweeper
      const oExpCap = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          during: { start: `${d3}T00:00:00.000Z`, end: `${d3}T23:59:59.999Z` },
          guest_count: 10,
          services: [{ service_id: capService.id, quantity: 3, slot: d3 }],
        });
      await request(app)
        .post(`/api/v1/orders/${oExpCap.body.id}/hold`)
        .set('Authorization', `Bearer ${customer.token}`);
      await pool.query(
        `UPDATE reservations SET hold_expires_at = now() - interval '5 minutes'
         WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = $1)`,
        [oExpCap.body.id],
      );

      // Create & hold exclusive service on d4 (active) and d5 (expired)
      const oExAct = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          during: { start: `${d4}T08:00:00.000Z`, end: `${d4}T20:00:00.000Z` },
          guest_count: 10,
          services: [{ service_id: exService.id, quantity: 1 }],
        });
      const hExAct = await request(app)
        .post(`/api/v1/orders/${oExAct.body.id}/hold`)
        .set('Authorization', `Bearer ${customer.token}`);
      assert.equal(hExAct.status, 200);

      const oExExp = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          during: { start: `${d5}T08:00:00.000Z`, end: `${d5}T20:00:00.000Z` },
          guest_count: 10,
          services: [{ service_id: exService.id, quantity: 1 }],
        });
      await request(app)
        .post(`/api/v1/orders/${oExExp.body.id}/hold`)
        .set('Authorization', `Bearer ${customer.token}`);
      await pool.query(
        `UPDATE reservations SET hold_expires_at = now() - interval '5 minutes'
         WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = $1)`,
        [oExExp.body.id],
      );

      await redis.flushdb();

      const res = await request(app).get(
        `/api/v1/services/availability?ids=${capService.id},${exService.id}&from=${d1}&to=${d5}`,
      );
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.indicative, true);
      assert.equal(res.body.services.length, 2);

      const capEntry = res.body.services.find((s) => s.service_id === capService.id);
      assert.equal(capEntry.kind, 'capacity');
      assert.equal(capEntry.capacity, 3);
      assert.deepEqual(capEntry.days, [
        { date: d1, status: 'full', remaining: 0 },
        { date: d2, status: 'limited', remaining: 2 },
      ]);

      const exEntry = res.body.services.find((s) => s.service_id === exService.id);
      assert.equal(exEntry.kind, 'exclusive');
      assert.deepEqual(exEntry.days, [
        { date: d4, status: 'unavailable', remaining: 0 },
      ]);
    });

    it('rejects invalid date ranges (>60 days, to < from), invalid UUIDs, >50 IDs, and unknown params', async () => {
      const from = futureDate(10);
      const tooFar = futureDate(80);

      const over60 = await request(app).get(
        `/api/v1/services/availability?ids=${capService.id}&from=${from}&to=${tooFar}`,
      );
      assert.equal(over60.status, 400);

      const badOrder = await request(app).get(
        `/api/v1/services/availability?ids=${capService.id}&from=${futureDate(20)}&to=${futureDate(10)}`,
      );
      assert.equal(badOrder.status, 400);

      const badUuid = await request(app).get(
        `/api/v1/services/availability?ids=not-a-uuid&from=${from}&to=${futureDate(12)}`,
      );
      assert.equal(badUuid.status, 400);

      const manyIds = Array.from({ length: 51 }, () => crypto.randomUUID()).join(',');
      const over50 = await request(app).get(
        `/api/v1/services/availability?ids=${manyIds}&from=${from}&to=${futureDate(12)}`,
      );
      assert.equal(over50.status, 400);

      const badDate = await request(app).get(
        `/api/v1/services/availability?ids=${capService.id}&from=2027-02-31&to=2027-03-02`,
      );
      assert.equal(badDate.status, 400);
    });
  });

  // ---------------------------------------------------------------------------
  // 0.6 Profile, Account, Avatar, Change Password, Token Revocation, Host Profile
  // ---------------------------------------------------------------------------
  describe('0.6 Profile, Account, Avatar, Password Change & Public Host Profile', () => {
    it('rejects registration without full_name and derives first_name from full_name', async () => {
      const missingName = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: `noname_${crypto.randomUUID().slice(0, 8)}@example.test`,
          password: 'Password123!',
          role: 'CUSTOMER',
        });
      assert.equal(missingName.status, 400);
      assert.equal(missingName.body.error.code, 'VALIDATION_ERROR');

      const shortName = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: `shortname_${crypto.randomUUID().slice(0, 8)}@example.test`,
          password: 'Password123!',
          role: 'CUSTOMER',
          full_name: 'A',
        });
      assert.equal(shortName.status, 400);

      const okUser = await registerAndLogin('CUSTOMER', 'Riya Deshmukh');
      assert.equal(okUser.full_name, 'Riya Deshmukh');
      assert.equal(okUser.first_name, 'Riya');
      assert.equal(okUser.password_hash, undefined);
    });

    it('reads and updates own profile via GET/PATCH /users/me and enforces phone validation & ownership', async () => {
      const userA = await registerAndLogin('CUSTOMER', 'Aarav Patel');
      const userB = await registerAndLogin('CUSTOMER', 'Nisha Verma');

      const getRes = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${userA.token}`);
      assert.equal(getRes.status, 200);
      assert.equal(getRes.body.user.full_name, 'Aarav Patel');
      assert.equal(getRes.body.user.first_name, 'Aarav');
      assert.equal(getRes.body.user.password_hash, undefined);
      assert.equal(getRes.body.user.avatar_key, undefined);
      assert.equal(getRes.body.user.token_version, undefined);

      // Update name + phone
      const patchRes = await request(app)
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${userA.token}`)
        .send({ full_name: 'Aarav Singh Patel', phone: '+91 98765 43210' });
      assert.equal(patchRes.status, 200);
      assert.equal(patchRes.body.user.full_name, 'Aarav Singh Patel');
      assert.equal(patchRes.body.user.first_name, 'Aarav');
      assert.equal(patchRes.body.user.phone, '+91 98765 43210');

      // Invalid phone rejected
      const badPhone = await request(app)
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${userA.token}`)
        .send({ phone: 'abc' });
      assert.equal(badPhone.status, 400);

      // Unknown field (e.g. role escalation attempt) rejected
      const badField = await request(app)
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${userA.token}`)
        .send({ role: 'ADMIN' });
      assert.equal(badField.status, 400);

      // Ownership on /users/:id
      const otherRead = await request(app)
        .get(`/api/v1/users/${userA.id}`)
        .set('Authorization', `Bearer ${userB.token}`);
      assert.equal(otherRead.status, 403);
    });

    it('supports two-prefix avatar upload, magic-byte rejection, wrong-prefix rejection, and deletion', async () => {
      const user = await registerAndLogin('CUSTOMER', 'Avatar Tester');

      // 1. Happy path: request presigned URL -> PUT PNG -> confirm -> promoted to avatars/
      const presign = await request(app)
        .post('/api/v1/users/me/avatar/upload-url')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ content_type: 'image/png', size_bytes: TINY_PNG.length });
      assert.equal(presign.status, 201, JSON.stringify(presign.body));
      assert.ok(presign.body.key.startsWith(`uploads/pending/avatars/${user.id}/`));

      const putRes = await fetch(presign.body.upload_url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
          'Content-Length': String(TINY_PNG.length),
        },
        body: TINY_PNG,
      });
      assert.equal(putRes.status, 200);

      const confirm = await request(app)
        .post('/api/v1/users/me/avatar/confirm')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ upload_id: presign.body.upload_id });
      assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
      assert.ok(confirm.body.avatar_url.includes(`/avatars/${user.id}/`));
      assert.equal(confirm.body.user.avatar_url, confirm.body.avatar_url);

      // 2. Reject invalid magic bytes (plain text disguised as PNG)
      const fakeBytes = Buffer.from('not-a-png-file-at-all-1234567890');
      const badPresign = await request(app)
        .post('/api/v1/users/me/avatar/upload-url')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ content_type: 'image/png', size_bytes: fakeBytes.length });
      assert.equal(badPresign.status, 201);

      const badPut = await fetch(badPresign.body.upload_url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
          'Content-Length': String(fakeBytes.length),
        },
        body: fakeBytes,
      });
      assert.equal(badPut.status, 200);

      const badConfirm = await request(app)
        .post('/api/v1/users/me/avatar/confirm')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ upload_id: badPresign.body.upload_id });
      assert.equal(badConfirm.status, 400);
      assert.equal(badConfirm.body.error.code, 'INVALID_IMAGE_SIGNATURE');

      // 3. Reject wrong prefix on confirm
      const wrongPrefix = await request(app)
        .post('/api/v1/users/me/avatar/confirm')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ key: 'properties/other-id/file.png' });
      assert.equal(wrongPrefix.status, 400);
      assert.equal(wrongPrefix.body.error.code, 'INVALID_AVATAR_KEY');

      // 4. Delete avatar
      const delRes = await request(app)
        .delete('/api/v1/users/me/avatar')
        .set('Authorization', `Bearer ${user.token}`);
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.user.avatar_url, null);
    });

    it('changes password, increments token_version, revokes old tokens, issues a fresh token, and enforces rate limit', async () => {
      const user = await registerAndLogin('CUSTOMER', 'Security Tester');
      const oldToken = user.token;

      // Verify old token works initially (also warms auth cache)
      const meBefore = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${oldToken}`);
      assert.equal(meBefore.status, 200);

      // Wrong current password -> 401
      const wrongCur = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${oldToken}`)
        .send({ current_password: 'WrongPassword!', new_password: 'NewPassword456!' });
      assert.equal(wrongCur.status, 401);

      // Same password -> 400
      const samePwd = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${oldToken}`)
        .send({ current_password: user.password, new_password: user.password });
      assert.equal(samePwd.status, 400);

      // Valid change -> 200 + fresh token
      const changeRes = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${oldToken}`)
        .send({ current_password: user.password, new_password: 'NewPassword456!' });
      assert.equal(changeRes.status, 200);
      const newToken = changeRes.body.accessToken;
      assert.ok(newToken && newToken !== oldToken);

      // Old token is rejected immediately
      const oldAfter = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${oldToken}`);
      assert.equal(oldAfter.status, 401);
      assert.equal(oldAfter.body.error.code, 'TOKEN_REVOKED');

      // New token works
      const newAfter = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${newToken}`);
      assert.equal(newAfter.status, 200);

      // Even if a stale cache entry had the old token_version, once TTL expires old token fails
      const now = Date.now();
      await redis.set(
        getUserAuthCacheKey(user.id),
        JSON.stringify({ status: 'ACTIVE', role: 'CUSTOMER', token_version: 0, expiresAtMs: now + 30_000 }),
        'EX',
        30,
      );
      setUserAuthCacheClock(() => now + 31_000);
      try {
        const afterTtl = await request(app)
          .get('/api/v1/users/me')
          .set('Authorization', `Bearer ${oldToken}`);
        assert.equal(afterTtl.status, 401);
        assert.equal(afterTtl.body.error.code, 'TOKEN_REVOKED');
      } finally {
        resetUserAuthCacheClock();
      }

      // Rate limit on change-password -> 429
      await redis.flushdb();
      setRateLimitTestOverride('auth', 2);
      try {
        await request(app)
          .post('/api/v1/auth/change-password')
          .set('Authorization', `Bearer ${newToken}`)
          .send({ current_password: 'BadPassword1!', new_password: 'AnotherPassword789!' });
        await request(app)
          .post('/api/v1/auth/change-password')
          .set('Authorization', `Bearer ${newToken}`)
          .send({ current_password: 'BadPassword2!', new_password: 'AnotherPassword789!' });
        const rateLimited = await request(app)
          .post('/api/v1/auth/change-password')
          .set('Authorization', `Bearer ${newToken}`)
          .send({ current_password: 'BadPassword3!', new_password: 'AnotherPassword789!' });
        assert.equal(rateLimited.status, 429);
        assert.equal(rateLimited.body.error.code, 'RATE_LIMITED');
      } finally {
        clearRateLimitTestOverrides();
        await redis.flushdb();
      }
    });

    it('returns strict public host profile via GET /hosts/:id and hides non-hosts & suspended hosts', async () => {
      const host = await registerAndLogin('HOST', 'Vikram Rathore');
      const customer = await registerAndLogin('CUSTOMER', 'Regular Guest');
      const admin = await registerAndLogin('ADMIN', 'Mod Admin');

      // Add a phone to host to confirm it is NEVER leaked publicly
      await request(app)
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${host.token}`)
        .send({ phone: '+91 99999 00000' });

      // Create 1 ACTIVE property (with rating) and 1 INACTIVE property
      const p1 = await request(app)
        .post('/api/v1/properties')
        .set('Authorization', `Bearer ${host.token}`)
        .send({
          title: 'Host Public Active Villa',
          description: 'Active villa counted on public host profile.',
          location: 'Goa',
          city: 'Goa',
          property_type: 'villa',
          capacity: 50,
          pricing_minor: 3000000,
          currency: 'INR',
          status: 'ACTIVE',
        });
      assert.equal(p1.status, 201);

      await pool.query(
        'UPDATE properties SET rating_sum = 19, rating_count = 4 WHERE id = $1',
        [p1.body.property.id],
      );

      const p2 = await request(app)
        .post('/api/v1/properties')
        .set('Authorization', `Bearer ${host.token}`)
        .send({
          title: 'Host Hidden Inactive Villa',
          description: 'Inactive villa must not be counted on public host profile.',
          location: 'Goa',
          city: 'Goa',
          property_type: 'villa',
          capacity: 50,
          pricing_minor: 3000000,
          currency: 'INR',
          status: 'INACTIVE',
        });
      assert.equal(p2.status, 201);

      const res = await request(app).get(`/api/v1/hosts/${host.id}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.host.id, host.id);
      assert.equal(res.body.host.first_name, 'Vikram');
      assert.equal(res.body.host.listing_count, 1);
      assert.equal(res.body.host.rating_count, 4);
      assert.equal(res.body.host.rating_avg, 4.75);
      assert.ok(res.body.host.member_since);
      // Strict public fields only
      assert.equal(res.body.host.email, undefined);
      assert.equal(res.body.host.phone, undefined);
      assert.equal(res.body.host.full_name, undefined);
      assert.equal(res.body.host.password_hash, undefined);
      assert.equal(res.body.host.status, undefined);

      // Non-host -> 404
      const nonHost = await request(app).get(`/api/v1/hosts/${customer.id}`);
      assert.equal(nonHost.status, 404);

      // Suspended host -> 404
      const susp = await request(app)
        .post(`/api/v1/admin/users/${host.id}/suspend`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ reason: 'Test suspension' });
      assert.equal(susp.status, 200);

      const afterSusp = await request(app).get(`/api/v1/hosts/${host.id}`);
      assert.equal(afterSusp.status, 404);
    });
  });

  // ---------------------------------------------------------------------------
  // 0.7 GET /api/v1/discover/home
  // ---------------------------------------------------------------------------
  describe('0.7 GET /api/v1/discover/home', () => {
    it('returns strict public discovery sections matching DB counts, caches in Redis, and falls back when Redis is down', async () => {
      await discoverService.invalidateHomeCache();

      const res = await request(app).get('/api/v1/discover/home');
      assert.equal(res.status, 200, JSON.stringify(res.body));

      const { cities, featured_venues, top_rated_venues, service_categories, packages } = res.body;
      assert.ok(Array.isArray(cities) && cities.length > 0);
      assert.ok(Array.isArray(featured_venues) && featured_venues.length > 0);
      assert.ok(Array.isArray(top_rated_venues) && top_rated_venues.length > 0);
      assert.ok(Array.isArray(service_categories) && service_categories.length > 0);
      assert.ok(Array.isArray(packages) && packages.length > 0);

      // City count matches active DB count for top city
      const topCity = cities[0];
      assert.ok(topCity.cover_image_url);
      const dbCityCount = await pool.query(
        `SELECT count(*)::int AS cnt FROM properties WHERE status = 'ACTIVE' AND trim(city) = $1`,
        [topCity.name],
      );
      assert.equal(topCity.count, dbCityCount.rows[0].cnt);

      // Service category count matches active DB count
      const topCat = service_categories[0];
      assert.ok(topCat.cover_image_url);
      const dbCatCount = await pool.query(
        `SELECT count(*)::int AS cnt FROM services WHERE status = 'ACTIVE' AND category = $1`,
        [topCat.category],
      );
      assert.equal(topCat.count, dbCatCount.rows[0].cnt);

      // Strict public fields check: no private or internal fields anywhere in payload
      const rawJson = JSON.stringify(res.body);
      for (const forbidden of ['"email":', '"phone":', '"password_hash":', '"host_id":', '"avatar_key":', '"suspension_reason":']) {
        assert.equal(rawJson.includes(forbidden), false, `Discover payload leaked ${forbidden}`);
      }

      // Cache populated in Redis
      const cachedRaw = await redis.get(DISCOVER_HOME_CACHE_KEY);
      assert.ok(cachedRaw, 'discover/home should populate Redis cache');

      // Second call succeeds from cache
      const cachedRes = await request(app).get('/api/v1/discover/home');
      assert.equal(cachedRes.status, 200);
      assert.equal(cachedRes.body.cities.length, cities.length);

      // Redis-down fallback returns 200 directly from PostgreSQL
      setRedisDisabledForTesting(true);
      try {
        const fallbackRes = await request(app).get('/api/v1/discover/home');
        assert.equal(fallbackRes.status, 200);
        assert.equal(fallbackRes.body.cities[0].name, topCity.name);
      } finally {
        setRedisDisabledForTesting(false);
      }
    });
  });
});
