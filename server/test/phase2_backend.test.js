import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';

process.env.NODE_ENV = 'test';
await import('./setup/testEnv.js');

const { default: app } = await import('../src/app.js');
const { pool } = await import('../src/infrastructure/postgres.js');
const { redis } = await import('../src/infrastructure/redis.js');
const { usersRepository } = await import('../src/modules/users/repository.js');
const { packagesRepository } = await import('../src/modules/packages/repository.js');

describe('Frontend V2 · Phase 2 Backend Additions', () => {
  const createdUserIds = [];
  const createdPackageIds = [];

  async function registerAndLogin(role, fullName) {
    const email = `p2_${role.toLowerCase()}_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const password = 'Password123!';
    let user;
    if (role === 'ADMIN') {
      const passwordHash = await bcrypt.hash(password, 10);
      user = await usersRepository.createUser({ email, role: 'ADMIN', passwordHash });
    } else {
      const reg = await request(app)
        .post('/api/v1/auth/register')
        .send({ email, password, role, full_name: fullName });
      assert.equal(reg.status, 201, JSON.stringify(reg.body));
      user = reg.body.user;
    }
    createdUserIds.push(user.id);

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password });
    assert.equal(login.status, 200);
    return { ...user, token: login.body.accessToken };
  }

  after(async () => {
    for (const pid of createdPackageIds) {
      await packagesRepository.deleteById(pid).catch(() => {});
    }
    for (const uid of createdUserIds) {
      await usersRepository.deleteById(uid).catch(() => {});
    }
    await pool.end().catch(() => {});
    redis.disconnect();
  });

  it('GET /api/v1/hosts/:id returns public active listings alongside host summary and excludes INACTIVE listings', async () => {
    const host = await registerAndLogin('HOST', 'Meera Kapoor');

    const p1 = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${host.token}`)
      .send({
        title: 'Meera Sunset Villa',
        description: 'Active poolside villa for weddings and milestone events.',
        location: 'Goa',
        city: 'Goa',
        state: 'Goa',
        property_type: 'villa',
        capacity: 120,
        pricing_minor: 4500000,
        currency: 'INR',
        status: 'ACTIVE',
      });
    assert.equal(p1.status, 201);

    const p2 = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${host.token}`)
      .send({
        title: 'Meera Draft Farmhouse',
        description: 'Inactive draft listing that must stay hidden publicly.',
        location: 'Goa',
        city: 'Goa',
        property_type: 'farmhouse',
        capacity: 60,
        pricing_minor: 2500000,
        currency: 'INR',
        status: 'INACTIVE',
      });
    assert.equal(p2.status, 201);

    const res = await request(app).get(`/api/v1/hosts/${host.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.host.first_name, 'Meera');
    assert.equal(res.body.host.listing_count, 1);
    assert.equal(res.body.host.email, undefined);

    assert.ok(Array.isArray(res.body.listings));
    assert.equal(res.body.listings.length, 1);
    assert.equal(res.body.listings[0].id, p1.body.property.id);
    assert.equal(res.body.listings[0].title, 'Meera Sunset Villa');
    assert.equal(res.body.listings[0].pricing_minor, 4500000);
    assert.equal(res.body.listings[0].suspension_reason, undefined);
  });

  it('GET /api/v1/packages and GET /api/v1/packages/:id return server-computed integer total_amount_minor and currency', async () => {
    const admin = await registerAndLogin('ADMIN', 'Admin Tester');
    const provider = await registerAndLogin('PROVIDER', 'Celebration Craft');

    const provRes = await request(app)
      .post('/api/v1/providers')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({
        business_name: 'Celebration Craft Co',
        bio: 'End-to-end event catering and decor.',
      });
    assert.equal(provRes.status, 201, JSON.stringify(provRes.body));

    const svcA = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({
        name: 'Floral Mandap Setup',
        description: 'Fresh floral mandap and aisle arrangements.',
        category: 'decoration',
        kind: 'capacity',
        capacity: 5,
        price_minor: 1500000,
        currency: 'INR',
      });
    assert.equal(svcA.status, 201, JSON.stringify(svcA.body));

    const svcB = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({
        name: 'Royal Wedding Feast',
        description: 'Multi-cuisine live buffet for 150 guests.',
        category: 'catering',
        kind: 'exclusive',
        price_minor: 2500000,
        currency: 'INR',
      });
    assert.equal(svcB.status, 201, JSON.stringify(svcB.body));

    const pkgCreate = await request(app)
      .post('/api/v1/packages')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        name: 'Phase 2 Classic Wedding Bundle',
        event_type: 'wedding',
        description: 'Combined florals and royal feast.',
        status: 'ACTIVE',
        services: [
          { service_id: svcA.body.service.id, quantity: 2 },
          { service_id: svcB.body.service.id, quantity: 1 },
        ],
      });
    assert.equal(pkgCreate.status, 201, JSON.stringify(pkgCreate.body));
    const pkgId = pkgCreate.body.package.id;
    createdPackageIds.push(pkgId);
    assert.equal(pkgCreate.body.package.total_amount_minor, 5500000);
    assert.equal(pkgCreate.body.package.currency, 'INR');

    const listRes = await request(app).get('/api/v1/packages');
    assert.equal(listRes.status, 200);
    const listed = listRes.body.packages.find((p) => p.id === pkgId);
    assert.ok(listed, 'Newly created active package should appear in public list');
    assert.equal(listed.total_amount_minor, 5500000);
    assert.equal(listed.currency, 'INR');

    const detailRes = await request(app).get(`/api/v1/packages/${pkgId}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.package.total_amount_minor, 5500000);
    assert.equal(detailRes.body.package.currency, 'INR');
  });
});
