import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import request from 'supertest';
import app from '../src/app.js';
import { pool } from '../src/infrastructure/postgres.js';
import { redis } from '../src/infrastructure/redis.js';
import { realtimeBroker } from '../src/infrastructure/realtime.js';

const uid = () => crypto.randomUUID().slice(0, 8);

async function registerAndLogin(role, fullName) {
  const email = `msg_${role.toLowerCase()}_${uid()}@example.test`;
  const password = 'Password123!';
  const regRes = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password, role, full_name: fullName });
  assert.equal(regRes.status, 201, `register failed: ${JSON.stringify(regRes.body)}`);

  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password });
  assert.equal(loginRes.status, 200, `login failed: ${JSON.stringify(loginRes.body)}`);

  return {
    token: loginRes.body.accessToken || loginRes.body.access_token || loginRes.body.token,
    user: loginRes.body.user || regRes.body.user,
    email,
  };
}

/**
 * Helper to collect SSE frames from a live HTTP Response stream until a predicate passes.
 */
async function readSseUntil(response, predicate, timeoutMs = 4000) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let buffer = '';

  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const remaining = Math.max(50, deadline - Date.now());
    const chunkPromise = reader.read();
    const timer = new Promise((_, rej) =>
      setTimeout(() => rej(new Error(`SSE read timeout; received ${events.length} event(s)`)), remaining),
    );
    const { value, done } = await Promise.race([chunkPromise, timer]);
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx = buffer.indexOf('\n\n');
    while (sepIdx !== -1) {
      const rawBlock = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);

      const lines = rawBlock.split('\n');
      let eventName = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (dataStr) {
        let parsed = dataStr;
        try {
          parsed = JSON.parse(dataStr);
        } catch {
          // keep raw string
        }
        events.push({ event: eventName, data: parsed });
      }
      sepIdx = buffer.indexOf('\n\n');
    }

    if (predicate(events)) {
      return { events, reader };
    }
  }

  return { events, reader };
}

describe('In-App Messaging & Server-Sent Events (SSE) Test Suite', () => {
  let customer;
  let host;
  let provider;
  let outsider;
  let propertyId;
  let serviceId;
  let orderId;
  let httpServer;
  let baseUrl;

  before(async () => {
    customer = await registerAndLogin('CUSTOMER', 'Ananya Rao');
    host = await registerAndLogin('HOST', 'Kabir Menon');
    provider = await registerAndLogin('PROVIDER', 'Meera Catering');
    outsider = await registerAndLogin('CUSTOMER', 'Stranger User');

    // Host creates an active venue
    const propRes = await request(app)
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${host.token}`)
      .send({
        title: 'Sunset Courtyard Villa',
        description: 'Open-air seaside celebration villa with manicured lawn and poolside deck.',
        city: 'Goa',
        location: 'Assagao, Goa',
        property_type: 'villa',
        capacity: 150,
        pricing_minor: 4500000,
        currency: 'INR',
      });
    assert.equal(propRes.status, 201);
    propertyId = propRes.body.property?.id || propRes.body.id;

    // Provider creates profile + active service
    const provProfile = await request(app)
      .post('/api/v1/providers')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({
        business_name: 'Meera Coastal Kitchen',
      });
    assert.equal(provProfile.status, 201);

    const svcRes = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${provider.token}`)
      .send({
        title: 'Royal Coastal Banquet Menu',
        description: 'Full-service live buffet and grazing stations for up to 200 guests.',
        category: 'catering',
        kind: 'exclusive',
        price_minor: 3500000,
        currency: 'INR',
      });
    assert.equal(svcRes.status, 201);
    serviceId = svcRes.body.service?.id || svcRes.body.id;

    // Customer creates an order combining the venue + service
    const start = new Date(Date.now() + 25 * 86400_000);
    const end = new Date(Date.now() + 26 * 86400_000);
    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        property_id: propertyId,
        during: { start: start.toISOString(), end: end.toISOString() },
        guest_count: 80,
        services: [{ service_id: serviceId, quantity: 1 }],
      });
    assert.equal(orderRes.status, 201);
    orderId = orderRes.body.order?.id || orderRes.body.id;

    // Spin up ephemeral HTTP server for real SSE streaming assertions
    httpServer = http.createServer(app);
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const addr = httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await realtimeBroker.shutdown();
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(() => resolve()));
    }
    if (redis.status !== 'end') {
      await redis.quit().catch(() => {});
    }
    await pool.end().catch(() => {});
  });

  it('allows customer to message a venue host, deduplicates same context, tracks unread counts, and creates in-app notification', async () => {
    const startRes = await request(app)
      .post('/api/v1/messages/conversations')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        context_type: 'PROPERTY',
        context_id: propertyId,
        initial_message: 'Hi Kabir, is outdoor acoustic music allowed until 10:30 PM?',
      });

    assert.equal(startRes.status, 201);
    const convId = startRes.body.conversation.id;
    assert.equal(startRes.body.conversation.context_type, 'PROPERTY');
    assert.equal(startRes.body.conversation.context.title, 'Sunset Courtyard Villa');
    assert.equal(startRes.body.conversation.other_participant.display_name, 'Kabir Menon');
    assert.equal(startRes.body.conversation.other_participant.email, undefined); // Never leaks email
    assert.equal(startRes.body.message.is_mine, true);

    // Starting again on same property reuses the SAME conversation ID
    const secondRes = await request(app)
      .post('/api/v1/messages/conversations')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        context_type: 'PROPERTY',
        context_id: propertyId,
        initial_message: 'Also, can we schedule a quick walkthrough this Saturday?',
      });
    assert.equal(secondRes.status, 201);
    assert.equal(secondRes.body.conversation.id, convId);

    // Host unread count is 2; customer unread count is 0
    const hostUnread = await request(app)
      .get('/api/v1/messages/unread-count')
      .set('Authorization', `Bearer ${host.token}`);
    assert.equal(hostUnread.status, 200);
    assert.equal(hostUnread.body.unread_count, 2);

    const custUnread = await request(app)
      .get('/api/v1/messages/unread-count')
      .set('Authorization', `Bearer ${customer.token}`);
    assert.equal(custUnread.body.unread_count, 0);

    // Host received in-app notifications for messages
    const notifRes = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${host.token}`);
    assert.equal(notifRes.status, 200);
    assert.ok(notifRes.body.notifications.some((n) => n.event_type === 'message.received'));

    // Host opens thread -> messages returned oldest-to-newest & unread count resets to 0
    const hostMsgs = await request(app)
      .get(`/api/v1/messages/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${host.token}`);
    assert.equal(hostMsgs.status, 200);
    assert.equal(hostMsgs.body.messages.length, 2);
    assert.equal(hostMsgs.body.unread_count, 0);
    assert.match(hostMsgs.body.messages[0].body, /acoustic music/);
    assert.match(hostMsgs.body.messages[1].body, /walkthrough/);

    // Host replies -> customer unread count becomes 1
    const replyRes = await request(app)
      .post(`/api/v1/messages/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${host.token}`)
      .send({ body: 'Yes! Acoustic music is welcome until 10:30 PM, and Saturday at 4 PM works great.' });
    assert.equal(replyRes.status, 201);
    assert.equal(replyRes.body.message.is_mine, true);

    const custUnreadAfter = await request(app)
      .get('/api/v1/messages/unread-count')
      .set('Authorization', `Bearer ${customer.token}`);
    assert.equal(custUnreadAfter.body.unread_count, 1);

    // Outsider cannot read, reply, or mark read on this thread
    const outsiderRead = await request(app)
      .get(`/api/v1/messages/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${outsider.token}`);
    assert.equal(outsiderRead.status, 403);

    const outsiderReply = await request(app)
      .post(`/api/v1/messages/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ body: 'Snooping attempt' });
    assert.equal(outsiderReply.status, 403);

    const outsiderMark = await request(app)
      .post(`/api/v1/messages/conversations/${convId}/read`)
      .set('Authorization', `Bearer ${outsider.token}`);
    assert.equal(outsiderMark.status, 403);
  });

  it('supports SERVICE and ORDER conversations, rejects self-messaging and unknown fields', async () => {
    // Self-messaging host's own venue rejected
    const selfRes = await request(app)
      .post('/api/v1/messages/conversations')
      .set('Authorization', `Bearer ${host.token}`)
      .send({
        context_type: 'PROPERTY',
        context_id: propertyId,
        initial_message: 'Talking to myself',
      });
    assert.equal(selfRes.status, 400);
    assert.equal(selfRes.body.error.code, 'SELF_MESSAGE_NOT_ALLOWED');

    // Unknown body field rejected (.strict())
    const badRes = await request(app)
      .post('/api/v1/messages/conversations')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        context_type: 'SERVICE',
        context_id: serviceId,
        initial_message: 'Do you do live chaat counters?',
        injected: true,
      });
    assert.equal(badRes.status, 400);

    // Valid SERVICE inquiry
    const svcConv = await request(app)
      .post('/api/v1/messages/conversations')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        context_type: 'SERVICE',
        context_id: serviceId,
        initial_message: 'Do you support a 100% vegetarian Jain menu for 80 guests?',
      });
    assert.equal(svcConv.status, 201);
    assert.equal(svcConv.body.conversation.other_participant.id, provider.user.id);

    // Valid ORDER conversation targeting provider on the order
    const orderConv = await request(app)
      .post('/api/v1/messages/conversations')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        context_type: 'ORDER',
        context_id: orderId,
        counterparty_id: provider.user.id,
        initial_message: 'Sharing our dietary sheet for the confirmed event.',
      });
    assert.equal(orderConv.status, 201);
    assert.equal(orderConv.body.conversation.context_type, 'ORDER');

    // Outsider cannot start an ORDER conversation for someone else's order
    const outsiderOrderConv = await request(app)
      .post('/api/v1/messages/conversations')
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({
        context_type: 'ORDER',
        context_id: orderId,
        initial_message: 'Unauthorized order message',
      });
    assert.equal(outsiderOrderConv.status, 403);
  });

  it('streams live SSE events (connected, message.new, notification.new, conversation.read) over Authorization header', async () => {
    // Rejects unauthenticated SSE stream
    const unauth = await fetch(`${baseUrl}/api/v1/realtime/stream`);
    assert.equal(unauth.status, 401);

    // Connect Host SSE stream using Authorization header (never URL query token)
    const ac = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/v1/realtime/stream`, {
      headers: {
        Authorization: `Bearer ${host.token}`,
        Accept: 'text/event-stream',
      },
      signal: ac.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
    assert.equal(sseRes.headers.get('x-accel-buffering'), 'no');

    // Find the existing property conversation ID
    const listRes = await request(app)
      .get('/api/v1/messages/conversations?context_type=PROPERTY')
      .set('Authorization', `Bearer ${host.token}`);
    assert.equal(listRes.status, 200);
    const convId = listRes.body.conversations[0].id;

    // Trigger a live message from customer while SSE stream is open
    const streamPromise = readSseUntil(
      sseRes,
      (evts) =>
        evts.some((e) => e.event === 'connected') &&
        evts.some((e) => e.event === 'message.new') &&
        evts.some((e) => e.event === 'conversation.read'),
      5000,
    );

    // Slight tick to ensure stream is attached, then send live message + mark read
    await new Promise((r) => setTimeout(r, 80));
    const liveMsg = await request(app)
      .post(`/api/v1/messages/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ body: 'Live SSE ping: can we arrive 2 hours early for florals?' });
    assert.equal(liveMsg.status, 201);

    await new Promise((r) => setTimeout(r, 80));
    const readRes = await request(app)
      .post(`/api/v1/messages/conversations/${convId}/read`)
      .set('Authorization', `Bearer ${host.token}`);
    assert.equal(readRes.status, 200);

    const { events, reader } = await streamPromise;
    await reader.cancel().catch(() => {});
    ac.abort();

    const connectedEvt = events.find((e) => e.event === 'connected');
    assert.ok(connectedEvt, 'Expected connected SSE event');
    assert.equal(connectedEvt.data.user_id, host.user.id);

    const msgEvt = events.find((e) => e.event === 'message.new');
    assert.ok(msgEvt, 'Expected message.new SSE event');
    assert.equal(msgEvt.data.conversation_id, convId);
    assert.match(msgEvt.data.message.body, /Live SSE ping/);
    assert.equal(msgEvt.data.message.is_mine, false);

    const readEvt = events.find((e) => e.event === 'conversation.read');
    assert.ok(readEvt, 'Expected conversation.read SSE event');
    assert.equal(readEvt.data.unread_count, 0);
  });
});
