import { env } from '../config/env.js';
import { logger } from '../middleware/requestLogger.js';
import { createMockProviderApp } from './payment/mockProvider.js';
import {
  runOutboxTick,
  runHoldSweeperTick,
  runSagaRecoveryTick,
  runPaymentReconcilerTick,
  runRefundRetryTick,
  runCleanupTick,
} from '../workers/index.js';

function resolveLocalMockPort(paymentProviderUrl) {
  try {
    const parsed = new URL(paymentProviderUrl);
    if (!['localhost', '127.0.0.1'].includes(parsed.hostname)) {
      return null;
    }
    return parsed.port ? Number(parsed.port) : 3001;
  } catch {
    return null;
  }
}

/**
 * Starts the opt-in single-container hosted runtime (HOSTED_SINGLE_PROCESS=true):
 * 1. Embedded loopback Test Mode mock payment server (127.0.0.1) delivering HMAC-signed
 *    webhooks back to the local API port so checkout -> payment -> CONFIRMED works on
 *    a single free cloud Web Service.
 * 2. Gentle in-process background intervals (hold sweeper, saga/payment/refund recovery,
 *    and log outbox drain) using the existing PostgreSQL advisory-locked worker ticks.
 */
export async function startHostedRuntime({
  apiPort = env.PORT,
  paymentProvider = env.PAYMENT_PROVIDER,
  paymentProviderUrl = env.PAYMENT_PROVIDER_URL,
  webhookSecret = env.PAYMENT_WEBHOOK_SECRET,
  publisher = env.PUBLISHER,
  log = logger,
} = {}) {
  let mockServer = null;
  const timers = [];

  // 1. Start embedded loopback mock payment provider when configured for local mock mode
  if (paymentProvider === 'mock') {
    const mockPort = resolveLocalMockPort(paymentProviderUrl);
    if (mockPort && mockPort !== Number(apiPort)) {
      const mockApp = createMockProviderApp({
        webhookUrl: `http://127.0.0.1:${apiPort}/api/v1/payments/webhook`,
        secret: webhookSecret,
      });

      mockServer = await new Promise((resolve, reject) => {
        const srv = mockApp.listen(mockPort, '127.0.0.1', () => {
          log.info(
            { mockPort, webhookTargetPort: apiPort },
            'Embedded loopback mock payment provider started (hosted single-process mode)',
          );
          resolve(srv);
        });
        srv.once('error', reject);
      });
    }
  }

  // 2. Gentle in-process scheduler intervals (non-overlapping, advisory-locked in Postgres)
  const schedule = (name, intervalMs, fn) => {
    let running = false;
    const id = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await fn();
      } catch (err) {
        log.warn({ err: err.message, task: name }, 'Hosted background tick failed');
      } finally {
        running = false;
      }
    }, intervalMs);
    id.unref();
    timers.push(id);
  };

  if (publisher === 'log') {
    schedule('outbox_publisher', 5000, () => runOutboxTick());
  }
  schedule('hold_sweeper', 60000, () => runHoldSweeperTick());
  schedule('saga_recovery', 60000, () => runSagaRecoveryTick());
  schedule('payment_reconciler', 60000, () => runPaymentReconcilerTick());
  schedule('refund_retry', 60000, () => runRefundRetryTick());
  schedule('cleanup', 15 * 60 * 1000, () => runCleanupTick());

  return {
    mockServer,
    stop: async () => {
      for (const id of timers) {
        clearInterval(id);
      }
      timers.length = 0;

      if (mockServer?.close) {
        await new Promise((resolve) => mockServer.close(() => resolve()));
        mockServer.closeIdleConnections?.();
        mockServer = null;
      }
    },
  };
}
