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

describe('Frontend V2 · Phase 3 Backend Additions', () => {
  const createdUserIds = [];

  async function createAccount(role, fullName) {
    const email = `p3_${role.toLowerCase()}_${crypto.randomUUID().slice(0, 8)}@example.test`;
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

    const login = await request(app).post('/api/v1/auth/login').send({ email, password });
    assert.equal(login.status, 200);
    return { ...user, token: login.body.accessToken };
  }

  after(async () => {
    for (const uid of createdUserIds) {
      await usersRepository.deleteById(uid).catch(() => {});
    }
    await pool.end().catch(() => {});
    redis.disconnect();
  });

  it('PATCH /api/v1/providers/me updates business_name & bio and rejects unknown fields', async () => {
    const provider = await createAccount('PROVIDER', 'Sonia Decor');
    const customer = await createAccount('CUSTOMER', 'Rohan Guest');

    const createRes = await request(app)
      .post('/api/v1/providers')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({ business_name: 'Sonia Floral Co', bio: 'Initial bio text.' });
    assert.equal(createRes.status, 201);

    const patchRes = await request(app)
      .patch('/api/v1/providers/me')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({ business_name: 'Sonia Bespoke Events', bio: 'Updated wedding & corporate studio.' });
    assert.equal(patchRes.status, 200, JSON.stringify(patchRes.body));
    assert.equal(patchRes.body.provider.business_name, 'Sonia Bespoke Events');
    assert.equal(patchRes.body.provider.bio, 'Updated wedding & corporate studio.');

    const unknownRes = await request(app)
      .patch('/api/v1/providers/me')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({ business_name: 'Bad', extra_field: true });
    assert.equal(unknownRes.status, 400);

    const forbiddenRes = await request(app)
      .patch('/api/v1/providers/me')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ business_name: 'Customer Hack' });
    assert.equal(forbiddenRes.status, 403);
  });

  it('GET /api/v1/admin/properties & /admin/services expose suspended listings + suspension_reason to ADMIN only', async () => {
    const admin = await createAccount('ADMIN', 'Admin Ops');
    const host = await createAccount('HOST', 'Kabir Host');
    const provider = await createAccount('PROVIDER', 'Vikram Catering');

    const propRes = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${host.token}`)
      .send({
        title: 'Kabir Suspension Check Villa',
        description: 'A scenic lakefront villa for moderation test.',
        location: 'Udaipur',
        city: 'Udaipur',
        property_type: 'villa',
        capacity: 80,
        pricing_minor: 3500000,
        currency: 'INR',
      });
    assert.equal(propRes.status, 201);
    const propId = propRes.body.property.id;

    await request(app)
      .post('/api/v1/providers')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({ business_name: 'Vikram Royal Catering', bio: 'Heritage buffets' });

    const svcRes = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({
        name: 'Vikram Moderation Banquet',
        description: 'Live counters and royal sweets service.',
        category: 'catering',
        kind: 'exclusive',
        price_minor: 1800000,
        currency: 'INR',
      });
    assert.equal(svcRes.status, 201);
    const svcId = svcRes.body.service.id;

    // Suspend both
    const modProp = await request(app)
      .post(`/api/v1/admin/properties/${propId}/moderate`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'SUSPENDED', reason: 'Pending safety verification' });
    assert.equal(modProp.status, 200);

    const modSvc = await request(app)
      .post(`/api/v1/admin/services/${svcId}/moderate`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'SUSPENDED', reason: 'License document expired' });
    assert.equal(modSvc.status, 200);

    // Non-admin rejected
    const hostDenied = await request(app)
      .get('/api/v1/admin/properties')
      .set('Authorization', `Bearer ${host.token}`);
    assert.equal(hostDenied.status, 403);

    // Admin sees suspended listings + suspension_reason
    const adminProps = await request(app)
      .get('/api/v1/admin/properties?status=SUSPENDED&q=Suspension%20Check')
      .set('Authorization', `Bearer ${admin.token}`);
    assert.equal(adminProps.status, 200);
    const foundProp = adminProps.body.properties.find((p) => p.id === propId);
    assert.ok(foundProp);
    assert.equal(foundProp.status, 'SUSPENDED');
    assert.equal(foundProp.suspension_reason, 'Pending safety verification');

    const adminSvcs = await request(app)
      .get('/api/v1/admin/services?status=SUSPENDED&q=Moderation%20Banquet')
      .set('Authorization', `Bearer ${admin.token}`);
    assert.equal(adminSvcs.status, 200);
    const foundSvc = adminSvcs.body.services.find((s) => s.id === svcId);
    assert.ok(foundSvc);
    assert.equal(foundSvc.status, 'SUSPENDED');
    assert.equal(foundSvc.suspension_reason, 'License document expired');
  });

  it('GET /api/v1/host/reviews returns host venue reviews and enforces venue ownership', async () => {
    const hostA = await createAccount('HOST', 'Ananya Host');
    const hostB = await createAccount('HOST', 'Dev Host');

    const propB = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${hostB.token}`)
      .send({
        title: 'Dev Courtyard Hall',
        description: 'Spacious courtyard hall for milestone events.',
        location: 'Jaipur',
        city: 'Jaipur',
        property_type: 'heritage',
        capacity: 100,
        pricing_minor: 4000000,
        currency: 'INR',
      });
    assert.equal(propB.status, 201);

    const okRes = await request(app)
      .get('/api/v1/host/reviews')
      .set('Authorization', `Bearer ${hostA.token}`);
    assert.equal(okRes.status, 200);
    assert.ok(Array.isArray(okRes.body.reviews));
    assert.equal(okRes.body.pagination.total, 0);

    const forbiddenRes = await request(app)
      .get(`/api/v1/host/reviews?property_id=${propB.body.property.id}`)
      .set('Authorization', `Bearer ${hostA.token}`);
    assert.equal(forbiddenRes.status, 403);
  });

  it('GET /api/v1/orders/:id enriches provider_business_name, city & line_total_minor without violating BR-04 price snapshots', async () => {
    const host = await createAccount('HOST', 'Nisha Host');
    const provider = await createAccount('PROVIDER', 'Rhythm Live');
    const customer = await createAccount('CUSTOMER', 'Priya Customer');

    const propRes = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${host.token}`)
      .send({
        title: 'Nisha Garden Lawn',
        description: 'Lush open-air garden venue for weddings.',
        location: 'Goa',
        city: 'Goa',
        property_type: 'garden',
        capacity: 150,
        pricing_minor: 2000000,
        currency: 'INR',
      });
    assert.equal(propRes.status, 201);
    const propId = propRes.body.property.id;

    await request(app)
      .post('/api/v1/providers')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({ business_name: 'Rhythm Live Ensemble', bio: 'Live acoustic bands' });

    const svcRes = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({
        name: 'Sundowner Acoustic Trio',
        description: '3-piece live band for evening receptions.',
        category: 'music_and_dj',
        kind: 'exclusive',
        price_minor: 1200000,
        currency: 'INR',
      });
    assert.equal(svcRes.status, 201);
    const svcId = svcRes.body.service.id;

    const futureStart = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
    const futureEnd = new Date(Date.now() + 22 * 86400000).toISOString().slice(0, 10);

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        property_id: propId,
        during: {
          start: `${futureStart}T12:00:00+05:30`,
          end: `${futureEnd}T12:00:00+05:30`,
        },
        guest_count: 80,
        services: [{ service_id: svcId, quantity: 1 }],
      });
    assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
    const createdOrder = orderRes.body.order || orderRes.body;
    const orderId = createdOrder.id;
    const origTotal = Number(createdOrder.total_amount_minor);

    // Mutate live catalog price AFTER order creation (BR-04 check)
    await request(app)
      .put(`/api/v1/properties/${propId}`)
      .set('Authorization', `Bearer ${host.token}`)
      .send({ pricing_minor: 9999900 });

    const getRes = await request(app)
      .get(`/api/v1/orders/${orderId}`)
      .set('Authorization', `Bearer ${customer.token}`);
    assert.equal(getRes.status, 200);
    const order = getRes.body.order || getRes.body;
    assert.equal(Number(order.total_amount_minor), origTotal);
    assert.equal(order.property_city, 'Goa');

    const propItem = order.items.find((i) => i.resource_type === 'PROPERTY');
    const svcItem = order.items.find((i) => i.resource_type === 'SERVICE');
    assert.equal(Number(propItem.unit_price_minor), 2000000);
    assert.equal(Number(propItem.line_total_minor), 2000000 * Number(propItem.quantity));
    assert.equal(svcItem.provider_business_name, 'Rhythm Live Ensemble');
    assert.equal(svcItem.category, 'music_and_dj');
    assert.equal(Number(svcItem.line_total_minor), 1200000);
  });
});
