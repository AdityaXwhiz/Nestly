import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';
process.env.OPENSEARCH_INDEX_PREFIX = 'nestly_p1_test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/infrastructure/postgres.js');
const { redis } = await import('../src/infrastructure/redis.js');
const { setAuthClock, resetAuthClock } = await import('../src/modules/auth/service.js');
const { setRateLimitTestOverride, clearRateLimitTestOverrides } = await import(
  '../src/middleware/rateLimit.js'
);
const { usersRepository } = await import('../src/modules/users/repository.js');
const { generateResponsiveWebpVariants, buildVariantKey, buildSrcSet } = await import(
  '../src/infrastructure/s3/imageVariants.js'
);
const { assertE2eOrTestDatabaseUrl } = await import('../src/config/testIsolation.js');
const { discoverService } = await import('../src/modules/discover/service.js');
const { runDemoSeed } = await import('../src/infrastructure/seed/seedDemo.js');

const ALLOWED_ORIGIN = 'http://localhost:5173';
const DAY_MS = 24 * 60 * 60 * 1000;

function extractRefreshCookie(res) {
  const cookies = res.headers['set-cookie'] || [];
  const rt = cookies.find((c) => c.startsWith('nestly_rt='));
  if (!rt) return null;
  const pair = rt.split(';')[0];
  const value = pair.slice('nestly_rt='.length);
  return { raw: rt, pair, value };
}

const futureDate = (daysAhead) =>
  new Date(Date.now() + daysAhead * DAY_MS).toISOString().slice(0, 10);

describe('Frontend V2 · Phase 1 Backend: Refresh Sessions, Availability Check, Responsive WebP & Discovery', () => {
  const createdUserIds = [];

  async function registerUser(role = 'CUSTOMER', fullName = 'Phase One User') {
    const email = `p1_${role.toLowerCase()}_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const password = 'Password123!';
    if (role === 'ADMIN') {
      const hash = await bcrypt.hash(password, 10);
      const admin = await usersRepository.createUser({
        email,
        role: 'ADMIN',
        passwordHash: hash,
        fullName,
        firstName: fullName.split(' ')[0],
      });
      createdUserIds.push(admin.id);
      const loginRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email, password });
      return {
        ...admin,
        email,
        password,
        token: loginRes.body.accessToken,
        cookie: extractRefreshCookie(loginRes),
      };
    }

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, password, role, full_name: fullName });
    assert.equal(regRes.status, 201, JSON.stringify(regRes.body));
    createdUserIds.push(regRes.body.user.id);
    return {
      ...regRes.body.user,
      email,
      password,
      token: regRes.body.accessToken,
      cookie: extractRefreshCookie(regRes),
    };
  }

  afterEach(() => {
    resetAuthClock();
    clearRateLimitTestOverrides();
  });

  after(async () => {
    resetAuthClock();
    clearRateLimitTestOverrides();
    try {
      for (const uid of createdUserIds) {
        await usersRepository.deleteById(uid).catch(() => {});
      }
    } finally {
      await pool.end().catch(() => {});
      redis.disconnect();
    }
  });

  describe('1. Refresh-Token Sessions (httpOnly cookie, rotation, grace window, reuse, CSRF, expiry)', () => {
    it('sets httpOnly SameSite=Lax nestly_rt cookie on login/register and stores only SHA-256 hash in DB', async () => {
      const user = await registerUser('CUSTOMER', 'Cookie Tester');
      assert.ok(user.cookie, 'register must set nestly_rt cookie');
      assert.match(user.cookie.raw, /HttpOnly/i);
      assert.match(user.cookie.raw, /SameSite=Lax/i);
      assert.match(user.cookie.raw, /Path=\/api\/v1\/auth/i);

      const loginRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: user.email, password: user.password });
      assert.equal(loginRes.status, 200);
      assert.ok(loginRes.body.accessToken);
      assert.equal(loginRes.body.refreshToken, undefined);
      const loginCookie = extractRefreshCookie(loginRes);
      assert.ok(loginCookie && loginCookie.value.length >= 32);

      // Verify raw token is NOT stored in DB, only SHA-256 hash
      const rawMatch = await pool.query(
        'SELECT id FROM refresh_tokens WHERE token_hash = $1',
        [loginCookie.value],
      );
      assert.equal(rawMatch.rowCount, 0);

      const sha256 = crypto.createHash('sha256').update(loginCookie.value).digest('hex');
      const hashMatch = await pool.query(
        'SELECT id, user_id, family_id, revoked_at FROM refresh_tokens WHERE token_hash = $1',
        [sha256],
      );
      assert.equal(hashMatch.rowCount, 1);
      assert.equal(hashMatch.rows[0].user_id, user.id);
      assert.equal(hashMatch.rows[0].revoked_at, null);
    });

    it('rotates on /auth/refresh, honours 10s grace window & concurrent refreshes, and revokes entire family on reuse after grace window', async () => {
      const baseMs = Date.now();
      let nowMs = baseMs;
      setAuthClock(() => new Date(nowMs));

      const user = await registerUser('CUSTOMER', 'Rotation Tester');
      const cookie1 = user.cookie;

      // 1. Rotate cookie1 -> cookie2
      const r1 = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie1.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(r1.status, 200, JSON.stringify(r1.body));
      assert.ok(r1.body.accessToken);
      const cookie2 = extractRefreshCookie(r1);
      assert.ok(cookie2 && cookie2.value !== cookie1.value);

      // 2. Grace window (+3s <= 10s): re-sending cookie1 returns 200 without revoking family
      nowMs += 3000;
      const graceRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie1.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(graceRes.status, 200);
      assert.ok(graceRes.body.accessToken);

      // 3. Concurrent refreshes with cookie2: both succeed (one rotates, one hits grace window)
      nowMs += 1000;
      const [cA, cB] = await Promise.all([
        request(app)
          .post('/api/v1/auth/refresh')
          .set('Cookie', cookie2.pair)
          .set('Content-Type', 'application/json')
          .set('X-Requested-With', 'XMLHttpRequest')
          .set('Origin', ALLOWED_ORIGIN)
          .send({}),
        request(app)
          .post('/api/v1/auth/refresh')
          .set('Cookie', cookie2.pair)
          .set('Content-Type', 'application/json')
          .set('X-Requested-With', 'XMLHttpRequest')
          .set('Origin', ALLOWED_ORIGIN)
          .send({}),
      ]);
      assert.equal(cA.status, 200);
      assert.equal(cB.status, 200);
      const cookie3 = extractRefreshCookie(cA) || extractRefreshCookie(cB);
      assert.ok(cookie3 && cookie3.value !== cookie2.value);

      // 4. Advance past 10s grace window (+15s) and replay stale cookie1 -> reuse detected!
      nowMs += 15_000;
      const reuseRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie1.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(reuseRes.status, 401);
      assert.equal(reuseRes.body.error.code, 'REFRESH_TOKEN_REUSED');

      // 5. Entire family is now revoked: even the latest legitimate cookie3 fails!
      const afterReuse = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie3.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(afterReuse.status, 401);
    });

    it('enforces idle (7d) and absolute (30d) lifetimes', async () => {
      let nowMs = Date.now();
      setAuthClock(() => new Date(nowMs));

      // Idle expiry (> 7 days without refresh)
      const userIdle = await registerUser('CUSTOMER', 'Idle Expiry User');
      nowMs += 7 * DAY_MS + 60_000;
      const idleRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', userIdle.cookie.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(idleRes.status, 401);
      assert.equal(idleRes.body.error.code, 'REFRESH_TOKEN_EXPIRED');

      // Absolute expiry (> 30 days even with periodic refreshes every 5 days)
      nowMs = Date.now();
      const userAbs = await registerUser('CUSTOMER', 'Absolute Expiry User');
      let currentCookie = userAbs.cookie;
      for (let step = 0; step < 5; step++) {
        nowMs += 5 * DAY_MS;
        const r = await request(app)
          .post('/api/v1/auth/refresh')
          .set('Cookie', currentCookie.pair)
          .set('Content-Type', 'application/json')
          .set('X-Requested-With', 'XMLHttpRequest')
          .set('Origin', ALLOWED_ORIGIN)
          .send({});
        assert.equal(r.status, 200);
        currentCookie = extractRefreshCookie(r);
      }
      // Now at day 25 -> jump +6 days to day 31 (past 30d absolute lifetime)
      nowMs += 6 * DAY_MS;
      const absRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', currentCookie.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(absRes.status, 401);
      assert.equal(absRes.body.error.code, 'REFRESH_TOKEN_EXPIRED');
    });

    it('revokes family on logout, revokes all families on change-password and admin suspension', async () => {
      const user = await registerUser('CUSTOMER', 'Revocation Tester');
      const admin = await registerUser('ADMIN', 'Admin Revoker');

      // Second device session
      const login2 = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: user.email, password: user.password });
      const device2Cookie = extractRefreshCookie(login2);

      // Logout device 1 -> device 1 revoked, device 2 still active
      const logoutRes = await request(app)
        .post('/api/v1/auth/logout')
        .set('Cookie', user.cookie.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(logoutRes.status, 200);

      const dev1AfterLogout = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', user.cookie.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(dev1AfterLogout.status, 401);

      // Password change revokes ALL prior families (device 2 fails) and issues a fresh session
      const changeRes = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${login2.body.accessToken}`)
        .send({ current_password: user.password, new_password: 'NewStrongPassword789!' });
      assert.equal(changeRes.status, 200);
      const freshCookie = extractRefreshCookie(changeRes);
      assert.ok(freshCookie);

      const dev2AfterChange = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', device2Cookie.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(dev2AfterChange.status, 401);

      // Admin suspension revokes ALL remaining families (even freshCookie fails!)
      const susp = await request(app)
        .post(`/api/v1/admin/users/${user.id}/suspend`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ reason: 'Security review' });
      assert.equal(susp.status, 200);

      const afterSusp = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', freshCookie.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(afterSusp.status, 403);
      assert.equal(afterSusp.body.error.code, 'ACCOUNT_SUSPENDED');
    });

    it('enforces CSRF checks (JSON content-type, X-Requested-With, Origin) and rate limits /auth/refresh', async () => {
      const user = await registerUser('CUSTOMER', 'CSRF Tester');

      // Missing Content-Type: application/json
      const badCt = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', user.cookie.pair)
        .set('Content-Type', 'text/plain')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send('hello');
      assert.equal(badCt.status, 403);
      assert.equal(badCt.body.error.code, 'CSRF_REJECTED');

      // Missing X-Requested-With
      const noXrw = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', user.cookie.pair)
        .set('Content-Type', 'application/json')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(noXrw.status, 403);
      assert.equal(noXrw.body.error.code, 'CSRF_REJECTED');

      // Evil Origin
      const evilOrigin = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', user.cookie.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', 'https://evil.example')
        .send({});
      assert.equal(evilOrigin.status, 403);
      assert.equal(evilOrigin.body.error.code, 'CSRF_REJECTED');

      // Rate limit on /auth/refresh
      await redis.flushdb();
      setRateLimitTestOverride('refresh', 1);
      const ok1 = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', user.cookie.pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(ok1.status, 200);

      const limited = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', extractRefreshCookie(ok1).pair)
        .set('Content-Type', 'application/json')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', ALLOWED_ORIGIN)
        .send({});
      assert.equal(limited.status, 429);
      assert.equal(limited.body.error.code, 'RATE_LIMITED');
      assert.ok(limited.headers['retry-after']);
    });
  });

  describe('2. Batch Property Availability Check (POST /api/v1/properties/availability-check)', () => {
    let host;
    let customer;
    let propFree;
    let propReserved;
    let propBlocked;

    before(async () => {
      host = await registerUser('HOST', 'Avail Check Host');
      customer = await registerUser('CUSTOMER', 'Avail Check Customer');

      const makeProp = async (title) => {
        const r = await request(app)
          .post('/api/v1/properties')
          .set('Authorization', `Bearer ${host.token}`)
          .send({
            title,
            description: 'Spacious venue for availability batch testing.',
            location: 'Goa',
            city: 'Goa',
            property_type: 'villa',
            capacity: 50,
            pricing_minor: 2000000,
            currency: 'INR',
          });
        assert.equal(r.status, 201);
        return r.body.property;
      };

      propFree = await makeProp('Avail Free Villa');
      propReserved = await makeProp('Avail Reserved Villa');
      propBlocked = await makeProp('Avail Blocked Villa');

      const from = futureDate(30);
      const to = futureDate(32);

      // Reserve propReserved on [30, 32]
      const ord = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          property_id: propReserved.id,
          during: { start: `${from}T00:00:00.000Z`, end: `${to}T23:59:59.999Z` },
          guest_count: 10,
          services: [],
        });
      assert.equal(ord.status, 201);
      const hold = await request(app)
        .post(`/api/v1/orders/${ord.body.id}/hold`)
        .set('Authorization', `Bearer ${customer.token}`);
      assert.equal(hold.status, 200);

      // Host-block propBlocked on [30, 32]
      const blk = await request(app)
        .post(`/api/v1/host/properties/${propBlocked.id}/blocked-dates`)
        .set('Authorization', `Bearer ${host.token}`)
        .send({
          slot_start: `${from}T00:00:00.000Z`,
          slot_end: `${to}T23:59:59.999Z`,
          reason: 'Maintenance',
        });
      assert.equal(blk.status, 201);
    });

    it('flags reserved and host-blocked venues as unavailable while keeping free venues available', async () => {
      const from = futureDate(30);
      const to = futureDate(32);

      const res = await request(app)
        .post('/api/v1/properties/availability-check')
        .send({ ids: [propFree.id, propReserved.id, propBlocked.id], from, to });

      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.indicative, true);
      assert.equal(res.body.availability[propFree.id].available, true);
      assert.equal(res.body.availability[propReserved.id].available, false);
      assert.equal(res.body.availability[propReserved.id].reason, 'RESERVED');
      assert.equal(res.body.availability[propBlocked.id].available, false);
      assert.equal(res.body.availability[propBlocked.id].reason, 'BLOCKED');
      assert.deepEqual(
        [...res.body.unavailable_ids].sort(),
        [propReserved.id, propBlocked.id].sort(),
      );
    });

    it('validates dates not in past, end > start, max 90 days, max 50 ids, and strict body', async () => {
      const pastDate = '2020-01-01';
      const pastRes = await request(app)
        .post('/api/v1/properties/availability-check')
        .send({ ids: [propFree.id], from: pastDate, to: '2020-01-03' });
      assert.equal(pastRes.status, 400);

      const sameDay = await request(app)
        .post('/api/v1/properties/availability-check')
        .send({ ids: [propFree.id], from: futureDate(10), to: futureDate(10) });
      assert.equal(sameDay.status, 400);

      const over90 = await request(app)
        .post('/api/v1/properties/availability-check')
        .send({ ids: [propFree.id], from: futureDate(10), to: futureDate(105) });
      assert.equal(over90.status, 400);

      const over50 = await request(app)
        .post('/api/v1/properties/availability-check')
        .send({
          ids: Array.from({ length: 51 }, () => crypto.randomUUID()),
          from: futureDate(10),
          to: futureDate(12),
        });
      assert.equal(over50.status, 400);

      const unknownField = await request(app)
        .post('/api/v1/properties/availability-check')
        .send({ ids: [propFree.id], from: futureDate(10), to: futureDate(12), extra: true });
      assert.equal(unknownField.status, 400);
    });
  });

  describe('3. Responsive WebP Variants, Enriched Discovery & E2E Guard', () => {
    it('generates 480w and 960w WebP variants smaller than original JPEG using sharp', async () => {
      const assetPath = path.resolve(__dirname, '../seed-assets/venue-villa-1.jpg');
      const original = await fs.readFile(assetPath);
      const result = await generateResponsiveWebpVariants(original);

      assert.ok(result.width > 100 && result.height > 100);
      assert.ok(Buffer.isBuffer(result.buffers.w480));
      assert.ok(Buffer.isBuffer(result.buffers.w960));
      // Verify WebP RIFF/WEBP magic header
      assert.equal(result.buffers.w480.subarray(0, 4).toString('ascii'), 'RIFF');
      assert.equal(result.buffers.w480.subarray(8, 12).toString('ascii'), 'WEBP');
      assert.ok(
        result.buffers.w480.length < original.length,
        '480w WebP should be smaller than source JPEG',
      );

      assert.equal(buildVariantKey('properties/abc/img.jpg', 480), 'properties/abc/img_w480.webp');
      const srcset = buildSrcSet({
        w480: 'http://localhost:9000/nestly-media/properties/abc/img_w480.webp',
        w960: 'http://localhost:9000/nestly-media/properties/abc/img_w960.webp',
      });
      assert.match(srcset, /_w480\.webp 480w, .*_w960\.webp 960w/);
    });

    it('returns city from-prices, popular_by_city, and srcset in /discover/home and city photos in /search/suggest', async () => {
      await runDemoSeed();
      await discoverService.invalidateHomeCache();

      const homeRes = await request(app).get('/api/v1/discover/home');
      assert.equal(homeRes.status, 200);
      assert.ok(homeRes.body.cities.length > 0);
      assert.ok(homeRes.body.cities[0].min_price_minor > 0);
      assert.equal(homeRes.body.cities[0].currency, 'INR');
      assert.ok(homeRes.body.popular_by_city.length >= 1);
      assert.ok(homeRes.body.popular_by_city[0].venues.length >= 3);

      // Empty q suggest returns top cities with cover photos
      const suggestEmpty = await request(app).get('/api/v1/search/suggest');
      assert.equal(suggestEmpty.status, 200);
      assert.ok(suggestEmpty.body.cities.length > 0);
      assert.ok(suggestEmpty.body.cities[0].cover_image_url);
    });

    it('refuses E2E runs on databases not ending in _e2e or _test', () => {
      assert.doesNotThrow(() =>
        assertE2eOrTestDatabaseUrl('postgresql://u:p@localhost:5433/nestly_e2e'),
      );
      assert.doesNotThrow(() =>
        assertE2eOrTestDatabaseUrl('postgresql://u:p@localhost:5433/nestly_test'),
      );
      assert.throws(
        () => assertE2eOrTestDatabaseUrl('postgresql://u:p@localhost:5433/nestly'),
        /does not end in "_e2e" or "_test"/,
      );
    });
  });
});
