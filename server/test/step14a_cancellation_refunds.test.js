import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');
const { pool, withTx } = await import('../src/infrastructure/postgres.js');
const { redis } = await import('../src/infrastructure/redis.js');
const { parseEnv } = await import('../src/config/env.js');
const { usersRepository } = await import('../src/modules/users/repository.js');
const { propertiesRepository } = await import('../src/modules/properties/repository.js');
const { providersRepository } = await import('../src/modules/providers/repository.js');
const { servicesRepository } = await import('../src/modules/services/repository.js');
const { ordersRepository } = await import('../src/modules/orders/repository.js');
const { sagaRepository } = await import('../src/modules/orders/sagaRepository.js');
const { sagaOrchestrator, setFailureHook, clearFailureHooks } = await import(
  '../src/modules/orders/saga.js'
);
const { ordersService } = await import('../src/modules/orders/service.js');
const { evaluateCancellationPolicy } = await import('../src/modules/orders/cancellationPolicy.js');
const { paymentsRepository } = await import('../src/modules/payments/repository.js');
const { paymentsService } = await import('../src/modules/payments/service.js');
const { paymentProvider } = await import('../src/infrastructure/payment/index.js');
const { FakePaymentProvider } = await import('../src/infrastructure/payment/fakeProvider.js');
const { notificationsService, fakeMailer } = await import('../src/modules/notifications/service.js');
const { providersService } = await import('../src/modules/providers/service.js');
const { handleProviderActionMessage } = await import(
  '../src/workers/consumers/providerActionConsumer.js'
);
const { runRefundRetryTick } = await import('../src/workers/index.js');
const { collectSchedulerGauges } = await import('../src/infrastructure/metrics/collector.js');
const { registry } = await import('../src/infrastructure/metrics/index.js');
const { checkAllInvariants } = await import('../scripts/verifyInvariants.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

describe('Step 14A: Order Cancellation, D-1 Policy & Refunds Test Suite', () => {
  const createdUserIds = [];
  const createdPropertyIds = [];
  const createdProviderIds = [];
  const createdServiceIds = [];
  const createdOrderIds = [];

  const fakeProvider = new FakePaymentProvider();

  let customerUser;
  let otherCustomerUser;
  let hostUser;
  let providerUser;
  let adminUser;
  let testProperty;
  let capacityService;
  let exclusiveService;

  const uniqueEmail = () => `cancel_${crypto.randomUUID().slice(0, 8)}@example.com`;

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
    return { id: userId, role, token: login.body.accessToken };
  }

  /**
   * Create and hold an order starting `daysOffset` days from now (+ 2 days duration),
   * optionally including both property and services.
   */
  async function createAndHoldOrder({
    user = customerUser,
    daysOffset = 20,
    hoursOffset = null,
    includeServices = true,
  } = {}) {
    const startMs =
      hoursOffset !== null
        ? Date.now() + hoursOffset * 60 * 60 * 1000
        : Date.now() + daysOffset * 24 * 60 * 60 * 1000;
    const endMs = startMs + 2 * 24 * 60 * 60 * 1000;

    const services = includeServices
      ? [
          { service_id: capacityService.id, quantity: 2, slot: new Date(startMs).toISOString().slice(0, 10) },
          { service_id: exclusiveService.id, quantity: 1 },
        ]
      : [];

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        property_id: testProperty.id,
        during: { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() },
        guest_count: 10,
        services,
      });
    assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
    createdOrderIds.push(orderRes.body.id);

    const holdRes = await request(app)
      .post(`/api/v1/orders/${orderRes.body.id}/hold`)
      .set('Authorization', `Bearer ${user.token}`);
    assert.equal(holdRes.status, 200, JSON.stringify(holdRes.body));

    return {
      orderId: orderRes.body.id,
      totalAmountMinor: orderRes.body.total_amount_minor,
      startIso: new Date(startMs).toISOString(),
      endIso: new Date(endMs).toISOString(),
      slot: services[0]?.slot || null,
    };
  }

  /**
   * Pay & webhook-confirm a HELD order using fakeProvider.
   */
  async function payAndConfirmOrder({ user = customerUser, daysOffset = 20, hoursOffset = null, includeServices = true } = {}) {
    const info = await createAndHoldOrder({ user, daysOffset, hoursOffset, includeServices });
    const payRes = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${user.token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ order_id: info.orderId });
    assert.equal(payRes.status, 202, JSON.stringify(payRes.body));

    const payload = {
      event_id: `evt_${crypto.randomUUID()}`,
      type: 'payment.succeeded',
      data: {
        reference: payRes.body.provider_reference,
        status: 'SUCCESS',
        amount_minor: payRes.body.amount_minor,
        currency: payRes.body.currency,
      },
    };
    const { signatureHeader, rawBody } = fakeProvider.signWebhookPayload(payload);
    const whRes = await request(app)
      .post('/api/v1/payments/webhook')
      .set('X-Signature', signatureHeader)
      .set('Content-Type', 'application/json')
      .send(rawBody);
    assert.equal(whRes.status, 200);

    const confirmedOrder = await ordersRepository.findById(info.orderId);
    assert.equal(confirmedOrder.status, 'CONFIRMED');
    return { ...info, paymentId: payRes.body.id, providerReference: payRes.body.provider_reference };
  }

  before(async () => {
    customerUser = await createUser('CUSTOMER');
    otherCustomerUser = await createUser('CUSTOMER');
    hostUser = await createUser('HOST');
    providerUser = await createUser('PROVIDER');
    adminUser = await createUser('ADMIN');

    // Clear stale test DB state from previous suites for clean invariant checks
    await pool.query('TRUNCATE refunds, payments, provider_actions, notifications, processed_events, outbox, saga_instances, reservations, service_capacity, order_items, orders, idempotency_keys RESTART IDENTITY CASCADE;');
    await pool.query('UPDATE properties SET rating_sum = 0, rating_count = 0 WHERE rating_sum <> 0 OR rating_count <> 0;');
    await pool.query('UPDATE services SET rating_sum = 0, rating_count = 0 WHERE rating_sum <> 0 OR rating_count <> 0;');

    const propRes = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${hostUser.token}`)
      .send({
        title: 'Cancellation Manor',
        description: 'Property for cancellation and refund verification',
        location: 'Udaipur',
        capacity: 50,
        pricing_minor: 50001, // Odd unit price (100002 + odd amounts test floor rounding too)
        currency: 'INR',
      });
    assert.equal(propRes.status, 201);
    testProperty = propRes.body.property;
    createdPropertyIds.push(testProperty.id);

    const provRes = await request(app)
      .post('/api/v1/providers')
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({
        business_name: 'Royal Events & Decor',
        bio: 'Event catering and lighting',
      });
    assert.equal(provRes.status, 201);
    createdProviderIds.push(provRes.body.id);

    const capSvcRes = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({
        name: 'Buffet Platter',
        description: 'Per guest dining package',
        category: 'catering',
        kind: 'capacity',
        capacity: 5,
        price_minor: 1500,
        currency: 'INR',
      });
    assert.equal(capSvcRes.status, 201, JSON.stringify(capSvcRes.body));
    capacityService = capSvcRes.body.service;
    createdServiceIds.push(capacityService.id);

    const excSvcRes = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({
        name: 'Lead Photographer',
        description: 'Full-day exclusive event coverage',
        category: 'photography',
        kind: 'exclusive',
        price_minor: 20001,
        currency: 'INR',
      });
    assert.equal(excSvcRes.status, 201, JSON.stringify(excSvcRes.body));
    exclusiveService = excSvcRes.body.service;
    createdServiceIds.push(exclusiveService.id);
  });

  beforeEach(() => {
    clearFailureHooks();
    fakeProvider.reset();
    fakeMailer.reset();
    paymentProvider.setProvider(fakeProvider);
  });

  after(async () => {
    clearFailureHooks();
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
      await usersRepository.deleteById(id).catch(() => {});
    }
    await pool.end();
    redis.disconnect();
  });

  describe('1. Config Validation (Change #10) & Policy Arithmetic (Change #6 & #7)', () => {
    it('rejects malformed, unsorted, non-monotonic, or out-of-range CANCELLATION_POLICY_TIERS at parseEnv', () => {
      const invalidConfigs = [
        '[]',
        'not-json',
        JSON.stringify([{ min_days_before_start: 7, refund_percent: 105 }]),
        JSON.stringify([{ min_days_before_start: 7, refund_percent: 50.5 }]),
        JSON.stringify([
          { min_days_before_start: 2, refund_percent: 50 },
          { min_days_before_start: 7, refund_percent: 100 }, // not decreasing
        ]),
        JSON.stringify([
          { min_days_before_start: 7, refund_percent: 100 },
          { min_days_before_start: 7, refund_percent: 50 }, // duplicate threshold
        ]),
        JSON.stringify([
          { min_days_before_start: 7, refund_percent: 50 },
          { min_days_before_start: 2, refund_percent: 80 }, // increases closer to start
        ]),
      ];

      for (const bad of invalidConfigs) {
        const res = parseEnv({ ...process.env, CANCELLATION_POLICY_TIERS: bad });
        assert.equal(res.success, false, `Expected parseEnv failure for ${bad}`);
      }

      const good = parseEnv({
        ...process.env,
        CANCELLATION_POLICY_TIERS: JSON.stringify([
          { min_days_before_start: 14, refund_percent: 100 },
          { min_days_before_start: 3, refund_percent: 25 },
          { min_days_before_start: 0, refund_percent: 0 },
        ]),
      });
      assert.equal(good.success, true);
    });

    it('computes integer minor units rounded DOWN and evaluates exact day boundaries + ADMIN 100%', () => {
      const startIso = '2026-12-15T12:00:00.000Z';
      const order = {
        id: '00000000-0000-4000-8000-000000000001',
        status: 'CONFIRMED',
        currency: 'INR',
        total_amount_minor: 1001, // Odd integer to verify floor rounding on 50% -> 500
        during: `["${startIso}","2026-12-17T12:00:00.000Z")`,
      };
      const startMs = new Date(startIso).getTime();
      const dayMs = 24 * 60 * 60 * 1000;

      // Exactly 7 days before start -> 100% = 1001
      const p7 = evaluateCancellationPolicy({ order, now: new Date(startMs - 7 * dayMs) });
      assert.equal(p7.cancellable, true);
      assert.equal(p7.tier, 'FULL_7D');
      assert.equal(p7.refund_percentage, 100);
      assert.equal(p7.refundable_amount_minor, 1001);

      // 1ms under 7 days before start -> 50% rounded DOWN -> floor(1001 * 50 / 100) = 500
      const p7Minus1 = evaluateCancellationPolicy({ order, now: new Date(startMs - 7 * dayMs + 1) });
      assert.equal(p7Minus1.tier, 'PARTIAL_2D');
      assert.equal(p7Minus1.refund_percentage, 50);
      assert.equal(p7Minus1.refundable_amount_minor, 500);

      // Odd 33% on 100 -> floor(100 * 33 / 100) = 33; on 101 -> floor(101 * 33 / 100) = 33
      const pCustom = evaluateCancellationPolicy({
        order: { ...order, total_amount_minor: 101 },
        tiers: [
          { min_days_before_start: 2, refund_percent: 33 },
          { min_days_before_start: 0, refund_percent: 0 },
        ],
        now: new Date(startMs - 3 * dayMs),
      });
      assert.equal(pCustom.refundable_amount_minor, 33);

      // Exactly 2 days before start -> 50% = 500
      const p2 = evaluateCancellationPolicy({ order, now: new Date(startMs - 2 * dayMs) });
      assert.equal(p2.tier, 'PARTIAL_2D');
      assert.equal(p2.refundable_amount_minor, 500);

      // 1ms under 2 days -> 0% = 0
      const pUnder2 = evaluateCancellationPolicy({ order, now: new Date(startMs - 2 * dayMs + 1) });
      assert.equal(pUnder2.cancellable, true);
      assert.equal(pUnder2.tier, 'NO_REFUND');
      assert.equal(pUnder2.refund_percentage, 0);
      assert.equal(pUnder2.refundable_amount_minor, 0);

      // ADMIN 1ms under 2 days still gets 100%
      const pAdmin = evaluateCancellationPolicy({
        order,
        userRole: 'ADMIN',
        now: new Date(startMs - 2 * dayMs + 1),
      });
      assert.equal(pAdmin.cancellable, true);
      assert.equal(pAdmin.tier, 'ADMIN');
      assert.equal(pAdmin.refund_percentage, 100);
      assert.equal(pAdmin.refundable_amount_minor, 1001);

      // At/after start time -> NOT cancellable (even ADMIN blocked past start)
      const pPast = evaluateCancellationPolicy({ order, now: new Date(startMs) });
      assert.equal(pPast.cancellable, false);
      assert.equal(pPast.reason_code, 'PAST_START_TIME');
    });
  });

  describe('2. Auth, Ownership, Preview & POLICY_CHANGED (Change #5 & #8)', () => {
    it('enforces ownership on preview & cancel, and rejects unknown body fields', async () => {
      const { orderId } = await createAndHoldOrder({ daysOffset: 15, includeServices: false });

      const otherPreview = await request(app)
        .get(`/api/v1/orders/${orderId}/cancellation-preview`)
        .set('Authorization', `Bearer ${otherCustomerUser.token}`);
      assert.equal(otherPreview.status, 403);

      const otherCancel = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${otherCustomerUser.token}`)
        .send({});
      assert.equal(otherCancel.status, 403);

      const badBody = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({ unexpected_field: 123 });
      assert.equal(badBody.status, 400);
    });

    it('returns 409 POLICY_CHANGED with fresh preview when expected_refund_amount_minor mismatches (Change #5)', async () => {
      const { orderId, totalAmountMinor } = await payAndConfirmOrder({
        daysOffset: 4, // 50% tier (PARTIAL_2D)
        includeServices: false,
      });

      const prevRes = await request(app)
        .get(`/api/v1/orders/${orderId}/cancellation-preview`)
        .set('Authorization', `Bearer ${customerUser.token}`);
      assert.equal(prevRes.status, 200);
      assert.equal(prevRes.body.tier, 'PARTIAL_2D');
      assert.equal(prevRes.body.refundable_amount_minor, Math.floor(totalAmountMinor / 2));

      // Send stale 100% expected_refund_amount_minor
      const mismatchRes = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({ expected_refund_amount_minor: totalAmountMinor });

      assert.equal(mismatchRes.status, 409);
      assert.equal(mismatchRes.body.error.code, 'POLICY_CHANGED');
      assert.equal(
        mismatchRes.body.error.details.preview.refundable_amount_minor,
        prevRes.body.refundable_amount_minor,
      );

      // Order remains CONFIRMED until confirmed with fresh preview amount
      const stillConfirmed = await ordersRepository.findById(orderId);
      assert.equal(stillConfirmed.status, 'CONFIRMED');

      // Re-submit with fresh preview amount -> succeeds
      const okRes = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({ expected_refund_amount_minor: prevRes.body.refundable_amount_minor });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.body.status, 'CANCELLED');
    });
  });

  describe('3. Full Tier Lifecycle, Slot Rebooking, Idempotency & Notifications/Provider Actions', () => {
    it('cancels an unpaid PENDING order cleanly with UNPAID tier', async () => {
      const start = new Date(Date.now() + 25 * 24 * 60 * 60 * 1000).toISOString();
      const end = new Date(Date.now() + 27 * 24 * 60 * 60 * 1000).toISOString();
      const orderRes = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({
          property_id: testProperty.id,
          during: { start, end },
          guest_count: 2,
          services: [],
        });
      assert.equal(orderRes.status, 201);
      createdOrderIds.push(orderRes.body.id);

      const cancelRes = await request(app)
        .post(`/api/v1/orders/${orderRes.body.id}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({});
      assert.equal(cancelRes.status, 200);
      assert.equal(cancelRes.body.status, 'CANCELLED');
      assert.equal(cancelRes.body.cancellation_tier, 'UNPAID');
    });

    it('cancels a HELD order cleanly, frees exclusive & capacity inventory immediately, and repeats idempotently', async () => {
      const { orderId, startIso, endIso, slot } = await createAndHoldOrder({ daysOffset: 30 });

      const cancelRes = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({ expected_refund_amount_minor: 0 });
      assert.equal(cancelRes.status, 200);
      assert.equal(cancelRes.body.status, 'CANCELLED');
      assert.equal(cancelRes.body.cancellation_tier, 'UNPAID');

      // Repeating POST /cancel is state-based idempotent (Change #8)
      const repeatRes = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({ expected_refund_amount_minor: 0 });
      assert.equal(repeatRes.status, 200);
      assert.equal(repeatRes.body.status, 'CANCELLED');

      // Capacity slot returned to 0
      const capRow = await pool.query(
        'SELECT reserved FROM service_capacity WHERE service_id = $1 AND slot = $2;',
        [capacityService.id, slot],
      );
      assert.equal(capRow.rows[0].reserved, 0);

      // Another customer can immediately reserve the exact freed property dates + exclusive service
      const rebookRes = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${otherCustomerUser.token}`)
        .send({
          property_id: testProperty.id,
          during: { start: startIso, end: endIso },
          guest_count: 5,
          services: [{ service_id: exclusiveService.id, quantity: 1 }],
        });
      assert.equal(rebookRes.status, 201);
      createdOrderIds.push(rebookRes.body.id);

      const reHold = await request(app)
        .post(`/api/v1/orders/${rebookRes.body.id}/hold`)
        .set('Authorization', `Bearer ${otherCustomerUser.token}`);
      assert.equal(reHold.status, 200);
    });

    it('cancels CONFIRMED >= 7d (100% REFUNDED) with outbox, notifications (Change #11), and provider action cancellation', async () => {
      const { orderId, paymentId, startIso, endIso } = await payAndConfirmOrder({ daysOffset: 40 });

      // Simulate order.confirmed provider_actions already created before cancellation
      const confirmedOutbox = await pool.query(
        "SELECT * FROM outbox WHERE aggregate_id = $1 AND event_type = 'order.confirmed';",
        [orderId],
      );
      assert.equal(confirmedOutbox.rows.length, 1);
      const confEv = confirmedOutbox.rows[0];
      await withTx((tx) =>
        handleProviderActionMessage(
          { eventId: confEv.id, eventType: confEv.event_type, aggregateId: confEv.aggregate_id, payload: confEv.payload },
          { tx },
        ),
      );
      let actions = await providersService.listActionsByOrderId(orderId);
      assert.equal(actions.length, 3);
      assert.ok(actions.every((a) => a.status === 'PENDING'));

      // Cancel -> 100% refund
      const cancelRes = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({});
      assert.equal(cancelRes.status, 200);
      assert.equal(cancelRes.body.status, 'CANCELLED');
      assert.equal(cancelRes.body.cancellation_tier, 'FULL_7D');
      assert.equal(cancelRes.body.refund_percentage, 100);
      assert.equal(cancelRes.body.refund.status, 'SUCCEEDED');

      const payment = await paymentsRepository.findById(paymentId);
      assert.equal(payment.status, 'REFUNDED');

      // Deliver order.cancelled & payment.refunded outbox events to consumers
      const cancelOutbox = await pool.query(
        "SELECT * FROM outbox WHERE aggregate_id IN ($1, $2) AND event_type IN ('order.cancelled', 'payment.refunded');",
        [orderId, paymentId],
      );
      const cancelEv = cancelOutbox.rows.find((r) => r.event_type === 'order.cancelled');
      const refundEv = cancelOutbox.rows.find((r) => r.event_type === 'payment.refunded');
      assert.ok(cancelEv);
      assert.ok(refundEv);

      await withTx((tx) =>
        handleProviderActionMessage(
          { eventId: cancelEv.id, eventType: cancelEv.event_type, aggregateId: cancelEv.aggregate_id, payload: cancelEv.payload },
          { tx },
        ),
      );
      actions = await providersService.listActionsByOrderId(orderId);
      assert.ok(actions.every((a) => a.status === 'CANCELLED'));

      await notificationsService.processEvent({
        eventId: cancelEv.id,
        eventType: cancelEv.event_type,
        aggregateId: cancelEv.aggregate_id,
        payload: cancelEv.payload,
      });
      await notificationsService.processEvent({
        eventId: refundEv.id,
        eventType: refundEv.event_type,
        aggregateId: refundEv.aggregate_id,
        payload: refundEv.payload,
      });

      const cancelNotifs = await notificationsService.listByEventId(cancelEv.id);
      const recipientIds = new Set(cancelNotifs.map((n) => n.user_id));
      assert.ok(recipientIds.has(customerUser.id));
      assert.ok(recipientIds.has(hostUser.id));
      assert.ok(recipientIds.has(providerUser.id));

      // Change #11: payment.refunded text mentions cancellation
      const refundNotifs = await notificationsService.listByEventId(refundEv.id);
      assert.equal(refundNotifs.length, 1);
      assert.match(refundNotifs[0].payload.message, /cancellation refund/i);

      // Freed dates rebookable
      const rebook = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${otherCustomerUser.token}`)
        .send({
          property_id: testProperty.id,
          during: { start: startIso, end: endIso },
          guest_count: 4,
          services: [],
        });
      assert.equal(rebook.status, 201);
      createdOrderIds.push(rebook.body.id);
      const reHold = await request(app)
        .post(`/api/v1/orders/${rebook.body.id}/hold`)
        .set('Authorization', `Bearer ${otherCustomerUser.token}`);
      assert.equal(reHold.status, 200);
    });

    it('cancels CONFIRMED 2-7d (50% PARTIALLY_REFUNDED) and <2d (0% NO_REFUND) + ADMIN 100% override (Change #7)', async () => {
      // Partial refund (5 days before start, odd total triggers integer floor rounding)
      const partial = await payAndConfirmOrder({ daysOffset: 5, includeServices: false });
      const res50 = await request(app)
        .post(`/api/v1/orders/${partial.orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({});
      assert.equal(res50.status, 200);
      assert.equal(res50.body.cancellation_tier, 'PARTIAL_2D');
      assert.equal(res50.body.refund_percentage, 50);
      const expectedHalf = Math.floor(partial.totalAmountMinor / 2);
      assert.equal(res50.body.refundable_amount_minor, expectedHalf);
      const pPartial = await paymentsRepository.findById(partial.paymentId);
      assert.equal(pPartial.status, 'PARTIALLY_REFUNDED');

      // Verify /metrics increments cancellation counters
      const metricsText = await registry.metrics();
      assert.match(metricsText, /nestly_order_cancellations_total/);
      assert.match(metricsText, /nestly_refunds_total/);

      // <2d (12h before start) -> NO_REFUND (0%), no gateway refund call, payment stays SUCCESS
      const noRefOrder = await payAndConfirmOrder({ hoursOffset: 12, includeServices: false });
      const refundCountBefore = fakeProvider.refunds.size;
      const res0 = await request(app)
        .post(`/api/v1/orders/${noRefOrder.orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({});
      assert.equal(res0.status, 200);
      assert.equal(res0.body.cancellation_tier, 'NO_REFUND');
      assert.equal(res0.body.refund_percentage, 0);
      assert.equal(res0.body.refundable_amount_minor, 0);
      assert.equal(fakeProvider.refunds.size, refundCountBefore);
      const pNoRef = await paymentsRepository.findById(noRefOrder.paymentId);
      assert.equal(pNoRef.status, 'SUCCESS');

      // Change #7: ADMIN cancelling <2d gets 100% refund & reason 'ADMIN'
      const adminOrder = await payAndConfirmOrder({ daysOffset: 60, includeServices: false });
      // Shift booking start to 10h from now without touching payment
      await pool.query(
        "UPDATE orders SET during = tstzrange(now() + INTERVAL '10 hours', now() + INTERVAL '58 hours', '[)') WHERE id = $1;",
        [adminOrder.orderId],
      );
      const resAdmin = await request(app)
        .post(`/api/v1/orders/${adminOrder.orderId}/cancel`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ reason: 'CUSTOMER_EXCUSED' });
      assert.equal(resAdmin.status, 200);
      assert.equal(resAdmin.body.cancellation_reason, 'ADMIN');
      assert.equal(resAdmin.body.cancellation_tier, 'ADMIN');
      assert.equal(resAdmin.body.refund_percentage, 100);
      assert.equal(resAdmin.body.refundable_amount_minor, adminOrder.totalAmountMinor);
      const pAdmin = await paymentsRepository.findById(adminOrder.paymentId);
      assert.equal(pAdmin.status, 'REFUNDED');
    });

    it('rejects customer cancel past booking start with 409 NOT_CANCELLABLE & preview PAST_START_TIME', async () => {
      const { orderId } = await payAndConfirmOrder({ daysOffset: 80, includeServices: false });
      await pool.query(
        "UPDATE orders SET during = tstzrange(now() - INTERVAL '2 hours', now() + INTERVAL '46 hours', '[)') WHERE id = $1;",
        [orderId],
      );

      const prev = await request(app)
        .get(`/api/v1/orders/${orderId}/cancellation-preview`)
        .set('Authorization', `Bearer ${customerUser.token}`);
      assert.equal(prev.status, 200);
      assert.equal(prev.body.cancellable, false);
      assert.equal(prev.body.reason_code, 'PAST_START_TIME');

      const cancel = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({});
      assert.equal(cancel.status, 409);
      assert.equal(cancel.body.error.code, 'NOT_CANCELLABLE');
    });

    it('order.cancelled processed BEFORE late order.confirmed leaves ZERO PENDING provider_actions (Change #12)', async () => {
      const { orderId } = await payAndConfirmOrder({ daysOffset: 90, includeServices: false });

      // Cancel first
      const cancelRes = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({});
      assert.equal(cancelRes.status, 200);

      const rows = await pool.query(
        "SELECT * FROM outbox WHERE aggregate_id = $1 AND event_type IN ('order.confirmed', 'order.cancelled');",
        [orderId],
      );
      const confEv = rows.rows.find((r) => r.event_type === 'order.confirmed');
      const cancEv = rows.rows.find((r) => r.event_type === 'order.cancelled');

      // Deliver order.cancelled FIRST, then late order.confirmed SECOND
      await withTx((tx) =>
        handleProviderActionMessage(
          { eventId: cancEv.id, eventType: cancEv.event_type, aggregateId: cancEv.aggregate_id, payload: cancEv.payload },
          { tx },
        ),
      );
      await withTx((tx) =>
        handleProviderActionMessage(
          { eventId: confEv.id, eventType: confEv.event_type, aggregateId: confEv.aggregate_id, payload: confEv.payload },
          { tx },
        ),
      );

      const pendingRes = await pool.query(
        "SELECT COUNT(*)::int AS cnt FROM provider_actions WHERE order_id = $1 AND status = 'PENDING';",
        [orderId],
      );
      assert.equal(pendingRes.rows[0].cnt, 0);
    });
  });

  describe('4. Crash Recovery, Transient Retries & Permanent Failure Alerting (Change #4)', () => {
    it('recovers crash after_cancel_release via sagaOrchestrator.recoverSagas()', async () => {
      const { orderId, paymentId } = await payAndConfirmOrder({ daysOffset: 100, includeServices: false });

      setFailureHook('after_cancel_release', () => {
        throw new Error('Simulated crash after releasing reservations');
      });

      await assert.rejects(
        () => ordersService.cancelOrder(orderId, customerUser, {}),
        /Simulated crash/,
      );
      clearFailureHooks();

      // Order stuck in CANCELLING, inventory already released (CANCELLED)
      const midOrder = await ordersRepository.findById(orderId);
      assert.equal(midOrder.status, 'CANCELLING');
      const midRes = await pool.query(
        "SELECT COUNT(*)::int AS cnt FROM reservations r JOIN order_items oi ON oi.id = r.order_item_id WHERE oi.order_id = $1 AND r.status <> 'CANCELLED';",
        [orderId],
      );
      assert.equal(midRes.rows[0].cnt, 0);

      // Push saga past stale threshold and run recovery
      await pool.query("UPDATE saga_instances SET updated_at = now() - INTERVAL '5 minutes' WHERE order_id = $1;", [orderId]);
      await sagaOrchestrator.recoverSagas({ staleAfterSeconds: 60 });

      const recoveredOrder = await ordersRepository.findById(orderId);
      assert.equal(recoveredOrder.status, 'CANCELLED');
      const recoveredPayment = await paymentsRepository.findById(paymentId);
      assert.equal(recoveredPayment.status, 'REFUNDED');
    });

    it('retries transient FAILED gateway call via runRefundRetryTick() using same provider idempotency key', async () => {
      const { orderId, paymentId } = await payAndConfirmOrder({ daysOffset: 110, includeServices: false });

      fakeProvider.shouldThrowOnRefund = true;
      const res202 = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({});

      assert.equal(res202.status, 202);
      assert.equal(res202.body.status, 'CANCELLING');
      assert.equal(res202.body.refund.status, 'PENDING');
      const refundId = res202.body.refund.id;

      // Clear transient fault and run scheduler retry tick
      fakeProvider.shouldThrowOnRefund = false;
      await runRefundRetryTick();

      const completedOrder = await ordersRepository.findById(orderId);
      assert.equal(completedOrder.status, 'CANCELLED');
      const completedRefund = await paymentsRepository.findRefundById(refundId);
      assert.equal(completedRefund.status, 'SUCCEEDED');
      assert.ok(fakeProvider.refunds.has(`refund_${refundId}`));
      const p = await paymentsRepository.findById(paymentId);
      assert.equal(p.status, 'REFUNDED');
    });

    it('marks definitively rejected refund as FAILED, leaves order CANCELLING, updates gauge & RefundsFailed alert exists (Change #4)', async () => {
      const { orderId, paymentId } = await payAndConfirmOrder({ daysOffset: 120, includeServices: false });

      fakeProvider.shouldFailRefundPermanently = true;
      const res202 = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({});

      assert.equal(res202.status, 202);
      assert.equal(res202.body.status, 'CANCELLING');
      assert.equal(res202.body.refund.status, 'FAILED');
      const refundId = res202.body.refund.id;

      // Retrying does NOT pick up FAILED refunds; gauge reports >= 1 failed refund
      fakeProvider.shouldFailRefundPermanently = false;
      const retryRes = await paymentsService.retryPendingRefunds();
      assert.equal(retryRes.some((r) => r.refundId === refundId), false);

      const stayedOrder = await ordersRepository.findById(orderId);
      assert.equal(stayedOrder.status, 'CANCELLING');
      const p = await paymentsRepository.findById(paymentId);
      assert.equal(p.status, 'SUCCESS');

      await collectSchedulerGauges();
      const metricsText = await registry.metrics();
      assert.match(metricsText, /nestly_refunds_failed_count [1-9]/);

      // Verify both Prometheus alert files define RefundsFailed
      const prodAlerts = await fs.readFile(
        path.join(repoRoot, 'infrastructure/observability/prometheus/alerts.yml'),
        'utf8',
      );
      const chaosAlerts = await fs.readFile(
        path.join(repoRoot, 'infrastructure/observability/prometheus/alerts.chaos.yml'),
        'utf8',
      );
      assert.match(prodAlerts, /alert:\s*RefundsFailed/);
      assert.match(chaosAlerts, /alert:\s*RefundsFailed/);

      // Clean up intentional stuck CANCELLING/FAILED row before global invariants check
      await pool.query('DELETE FROM orders WHERE id = $1;', [orderId]);
    });

    it('marks refund as FAILED after hitting REFUND_MAX_ATTEMPTS on repeated transient errors', async () => {
      const { orderId } = await payAndConfirmOrder({ daysOffset: 125, includeServices: false });

      fakeProvider.shouldThrowOnRefund = true;
      const res202 = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({});
      assert.equal(res202.status, 202);
      const refundId = res202.body.refund.id;
      assert.equal(res202.body.refund.status, 'PENDING');
      assert.equal(res202.body.refund.attempts, 1);

      // Simulate reaching REFUND_MAX_ATTEMPTS (5 total by default)
      for (let i = 0; i < 4; i += 1) {
        await paymentsService.retryPendingRefunds();
      }

      const exhaustedRefund = await paymentsRepository.findRefundById(refundId);
      assert.equal(exhaustedRefund.status, 'FAILED');
      assert.ok(exhaustedRefund.attempts >= 5);
      const stayedOrder = await ordersRepository.findById(orderId);
      assert.equal(stayedOrder.status, 'CANCELLING');

      await pool.query('DELETE FROM orders WHERE id = $1;', [orderId]);
    });
  });

  describe('5. Concurrency Races & DB Guards (Changes #1, #2, #3)', () => {
    it('blocks cancellation during PAYMENT_IN_PROGRESS on HELD order', async () => {
      const { orderId } = await createAndHoldOrder({ daysOffset: 130, includeServices: false });
      await request(app)
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${customerUser.token}`)
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ order_id: orderId });

      const prev = await request(app)
        .get(`/api/v1/orders/${orderId}/cancellation-preview`)
        .set('Authorization', `Bearer ${customerUser.token}`);
      assert.equal(prev.status, 200);
      assert.equal(prev.body.cancellable, false);
      assert.equal(prev.body.reason_code, 'PAYMENT_IN_PROGRESS');

      const cancel = await request(app)
        .post(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customerUser.token}`)
        .send({});
      assert.equal(cancel.status, 409);
      assert.equal(cancel.body.error.code, 'PAYMENT_IN_PROGRESS');
    });

    it('serializes parallel cancelOrder and createPayment on HELD order (Change #2)', async () => {
      const { orderId } = await createAndHoldOrder({ daysOffset: 140, includeServices: false });

      const [payOutcome, cancelOutcome] = await Promise.allSettled([
        paymentsService.createPayment(
          { orderId, idempotencyKey: crypto.randomUUID() },
          customerUser,
        ),
        ordersService.cancelOrder(orderId, customerUser, {}),
      ]);

      const finalOrder = await ordersRepository.findById(orderId);
      const payments = await paymentsRepository.findByOrderId(orderId);

      // Outcome must be strictly one or the other — never an active payment on a CANCELLED order
      if (finalOrder.status === 'CANCELLED') {
        assert.equal(payments.length, 0);
        assert.equal(cancelOutcome.status, 'fulfilled');
        assert.equal(payOutcome.status, 'rejected');
      } else {
        assert.equal(finalOrder.status, 'HELD');
        assert.equal(payments.length, 1);
        assert.equal(payOutcome.status, 'fulfilled');
        assert.equal(cancelOutcome.status, 'rejected');
        assert.equal(cancelOutcome.reason.code, 'PAYMENT_IN_PROGRESS');
      }
    });

    it('auto-refunds FULL amount when late payment.succeeded webhook arrives on CANCELLED order without changing order status (Change #1)', async () => {
      const { orderId } = await createAndHoldOrder({ daysOffset: 150, includeServices: false });

      // Simulate PROCESSING payment then order cancelled directly (e.g. hold expiry / cancel race recovery)
      const payRes = await request(app)
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${customerUser.token}`)
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ order_id: orderId });
      assert.equal(payRes.status, 202);
      const paymentId = payRes.body.id;

      // Cancel order via DB state setup simulating post-cancellation arrival
      await pool.query("UPDATE orders SET status = 'CANCELLED', cancelled_at = now(), cancellation_reason = 'CUSTOMER_REQUESTED' WHERE id = $1;", [orderId]);
      await pool.query(
        "UPDATE reservations r SET status = 'CANCELLED' FROM order_items oi WHERE oi.id = r.order_item_id AND oi.order_id = $1;",
        [orderId],
      );

      // Late payment.succeeded webhook arrives
      const payload = {
        event_id: `evt_${crypto.randomUUID()}`,
        type: 'payment.succeeded',
        data: {
          reference: payRes.body.provider_reference,
          status: 'SUCCESS',
          amount_minor: payRes.body.amount_minor,
          currency: payRes.body.currency,
        },
      };
      const { signatureHeader, rawBody } = fakeProvider.signWebhookPayload(payload);
      const whRes = await request(app)
        .post('/api/v1/payments/webhook')
        .set('X-Signature', signatureHeader)
        .set('Content-Type', 'application/json')
        .send(rawBody);
      assert.equal(whRes.status, 200);

      const finalOrder = await ordersRepository.findById(orderId);
      assert.equal(finalOrder.status, 'CANCELLED'); // did NOT become CONFIRMED

      const activeRes = await pool.query(
        "SELECT COUNT(*)::int AS cnt FROM reservations r JOIN order_items oi ON oi.id = r.order_item_id WHERE oi.order_id = $1 AND r.status = 'CONFIRMED';",
        [orderId],
      );
      assert.equal(activeRes.rows[0].cnt, 0);

      const finalPayment = await paymentsRepository.findById(paymentId);
      assert.equal(finalPayment.status, 'REFUNDED');
      const refunds = await paymentsRepository.findRefundsByPaymentId(paymentId);
      assert.equal(refunds.length, 1);
      assert.equal(refunds[0].status, 'SUCCEEDED');
      assert.equal(Number(refunds[0].amount_minor), Number(payRes.body.amount_minor));

      // Also verify CANCELLING status triggers identical full auto-refund without confirming
      const cancellingInfo = await createAndHoldOrder({ daysOffset: 155, includeServices: false });
      const payRes2 = await request(app)
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${customerUser.token}`)
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ order_id: cancellingInfo.orderId });
      assert.equal(payRes2.status, 202);

      await pool.query("UPDATE orders SET status = 'CANCELLING' WHERE id = $1;", [cancellingInfo.orderId]);
      await pool.query(
        "UPDATE reservations r SET status = 'CANCELLED' FROM order_items oi WHERE oi.id = r.order_item_id AND oi.order_id = $1;",
        [cancellingInfo.orderId],
      );

      const wh2 = fakeProvider.signWebhookPayload({
        event_id: `evt_${crypto.randomUUID()}`,
        type: 'payment.succeeded',
        data: {
          reference: payRes2.body.provider_reference,
          status: 'SUCCESS',
          amount_minor: payRes2.body.amount_minor,
          currency: payRes2.body.currency,
        },
      });
      const whRes2 = await request(app)
        .post('/api/v1/payments/webhook')
        .set('X-Signature', wh2.signatureHeader)
        .set('Content-Type', 'application/json')
        .send(wh2.rawBody);
      assert.equal(whRes2.status, 200);

      const stayedCancelling = await ordersRepository.findById(cancellingInfo.orderId);
      assert.equal(stayedCancelling.status, 'CANCELLING');
      const finalPay2 = await paymentsRepository.findById(payRes2.body.id);
      assert.equal(finalPay2.status, 'REFUNDED');
      await pool.query('DELETE FROM orders WHERE id = $1;', [cancellingInfo.orderId]);
    });

    it('enforces cumulative over-refund trigger guard under concurrent DB inserts (Change #3)', async () => {
      const { paymentId, totalAmountMinor } = await payAndConfirmOrder({
        daysOffset: 160,
        includeServices: false,
      });
      const halfPlusOne = Math.floor(totalAmountMinor / 2) + 1;

      const [r1, r2] = await Promise.allSettled([
        withTx((tx) =>
          paymentsRepository.insertRefund(
            {
              paymentId,
              amountMinor: halfPlusOne,
              reason: 'CUSTOMER_REQUESTED',
              idempotencyKey: `conc_a_${crypto.randomUUID()}`,
            },
            tx,
          ),
        ),
        withTx((tx) =>
          paymentsRepository.insertRefund(
            {
              paymentId,
              amountMinor: halfPlusOne,
              reason: 'CUSTOMER_REQUESTED',
              idempotencyKey: `conc_b_${crypto.randomUUID()}`,
            },
            tx,
          ),
        ),
      ]);

      const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
      const rejected = [r1, r2].filter((r) => r.status === 'rejected');
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);
      assert.equal(rejected[0].reason.code, '23514'); // check_violation from BEFORE INSERT trigger

      // Clean up test pending refund row before global structural invariant check
      await pool.query('DELETE FROM refunds WHERE payment_id = $1;', [paymentId]);
    });

    it('satisfies all Step 13C, 14A, 14B, and 14C invariants', async () => {
      const report = await checkAllInvariants({ requireMockStats: false });
      assert.equal(report.results.length, 22);
      const structuralFailures = report.results.filter((r) => !r.transient && !r.passed);
      assert.equal(
        structuralFailures.length,
        0,
        `Structural invariant failure(s): ${JSON.stringify(structuralFailures)}`,
      );
      const refundInvariant = report.results.find((r) => r.id === 'refund_totals_consistent_with_payments');
      const cancelInvariant = report.results.find((r) => r.id === 'cancelled_order_no_active_reservations');
      assert.equal(refundInvariant?.passed, true);
      assert.equal(cancelInvariant?.passed, true);
    });
  });
});
