import express from 'express';
import crypto from 'node:crypto';
import { env } from '../../config/env.js';

export function createMockProviderApp({
  webhookUrl = process.env.WEBHOOK_TARGET_URL || `http://localhost:${env.PORT}/api/v1/payments/webhook`,
  secret = env.PAYMENT_WEBHOOK_SECRET,
} = {}) {
  const app = express();
  app.use(express.json());

  const charges = new Map();
  const refunds = new Map();
  const acceptedChargeKeys = new Set();
  const attemptedChargeKeys = new Set();
  const declinedChargeKeys = new Set();
  const timeoutChargeKeys = new Set();
  let totalChargeHttpRequests = 0;

  function isStatsEnabled() {
    return process.env.NODE_ENV !== 'production' || process.env.ENABLE_MOCK_STATS === 'true';
  }

  function sendSignedWebhook(payload) {
    const rawBody = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000);
    const signaturePayload = `${timestamp}.${rawBody}`;
    const signature = crypto.createHmac('sha256', secret).update(signaturePayload).digest('hex');

    return fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Timestamp': String(timestamp),
        'X-Signature': `t=${timestamp},v1=${signature}`,
      },
      body: rawBody,
    }).catch((err) => {
      console.error('Mock provider webhook delivery error:', err.message);
    });
  }

  // POST /charges
  app.post('/charges', async (req, res) => {
    const idempotencyKey = req.header('Idempotency-Key');
    if (!idempotencyKey) {
      return res.status(400).json({ code: 'MISSING_IDEMPOTENCY_KEY', message: 'Idempotency-Key header required' });
    }

    totalChargeHttpRequests += 1;

    if (charges.has(idempotencyKey)) {
      return res.status(200).json(charges.get(idempotencyKey));
    }

    attemptedChargeKeys.add(idempotencyKey);

    const { amount_minor, currency, reference, metadata = {} } = req.body;

    // Failure scenario: timeout (never answers)
    if (metadata.scenario === 'timeout') {
      timeoutChargeKeys.add(idempotencyKey);
      // Keep connection hanging
      return;
    }

    // Failure scenario: immediate fail
    if (metadata.scenario === 'fail') {
      declinedChargeKeys.add(idempotencyKey);
      return res.status(400).json({
        code: 'CARD_DECLINED',
        message: 'Card was declined by issuing bank',
      });
    }

    const chargeReference = reference || `ch_${crypto.randomUUID()}`;
    const charge = {
      reference: chargeReference,
      amount_minor,
      currency,
      status: 'PROCESSING',
      idempotency_key: idempotencyKey,
      metadata,
      created_at: new Date().toISOString(),
    };

    charges.set(idempotencyKey, charge);
    charges.set(chargeReference, charge);
    acceptedChargeKeys.add(idempotencyKey);

    // Respond immediately with 200/202
    res.status(200).json(charge);

    // Trigger webhook asynchronously
    const webhookEvent = {
      event_id: `evt_${crypto.randomUUID()}`,
      type: 'payment.succeeded',
      data: {
        reference: chargeReference,
        status: 'SUCCESS',
        amount_minor,
        currency,
      },
    };

    const delayMs = metadata.scenario === 'delayed' ? 2000 : 50;

    setTimeout(async () => {
      if (metadata.scenario === 'duplicate_webhook') {
        await sendSignedWebhook(webhookEvent);
        await sendSignedWebhook(webhookEvent);
      } else {
        await sendSignedWebhook(webhookEvent);
      }
    }, delayMs).unref();
  });

  // GET /charges/:reference
  app.get('/charges/:reference', (req, res) => {
    const charge = charges.get(req.params.reference);
    if (!charge) {
      return res.status(404).json({ message: 'Charge not found' });
    }
    res.status(200).json(charge);
  });

  // POST /refunds
  app.post('/refunds', (req, res) => {
    const idempotencyKey = req.header('Idempotency-Key');
    if (!idempotencyKey) {
      return res.status(400).json({ message: 'Idempotency-Key required' });
    }

    if (refunds.has(idempotencyKey)) {
      return res.status(200).json(refunds.get(idempotencyKey));
    }

    const { charge_reference, amount_minor } = req.body;
    const refund = {
      refund_reference: `ref_${crypto.randomUUID()}`,
      charge_reference,
      amount_minor,
      status: 'REFUNDED',
      created_at: new Date().toISOString(),
    };

    refunds.set(idempotencyKey, refund);
    res.status(200).json(refund);
  });

  app.get('/stats', (_req, res) => {
    if (!isStatsEnabled()) {
      return res.status(404).json({ code: 'NOT_FOUND', message: 'Not found' });
    }
    return res.json({
      chargesCount: acceptedChargeKeys.size,
      chargesAttempted: attemptedChargeKeys.size,
      chargesDeclined: declinedChargeKeys.size,
      chargesTimedOut: timeoutChargeKeys.size,
      totalChargeHttpRequests,
      refundsCount: refunds.size,
    });
  });

  app.post('/stats/reset', (_req, res) => {
    if (!isStatsEnabled()) {
      return res.status(404).json({ code: 'NOT_FOUND', message: 'Not found' });
    }
    charges.clear();
    refunds.clear();
    acceptedChargeKeys.clear();
    attemptedChargeKeys.clear();
    declinedChargeKeys.clear();
    timeoutChargeKeys.clear();
    totalChargeHttpRequests = 0;
    return res.json({ status: 'reset' });
  });

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  return app;
}

const app = createMockProviderApp();

if (process.argv[1]?.endsWith('mockProvider.js')) {
  const PORT = process.env.PAYMENT_MOCK_PORT || 3001;
  const server = app.listen(PORT, () => {
    console.log(`🚀 Nestly Mock Payment Provider listening on port ${PORT}`);
  });

  const stop = () => {
    console.log('Shutting down Mock Payment Provider...');
    server.close(() => process.exit(0));
    server.closeIdleConnections?.();
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

export default app;
