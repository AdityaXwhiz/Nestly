import crypto from 'node:crypto';
import { paymentsRepository } from './repository.js';
import { ordersService } from '../orders/service.js';
import { reservationsService } from '../reservations/service.js';
import { outboxRepository } from '../outbox/repository.js';
import { paymentProvider } from '../../infrastructure/payment/index.js';
import { withTx } from '../../infrastructure/postgres.js';
import { env } from '../../config/env.js';
import { AppError } from '../../errors/AppError.js';
import {
  logger,
  getRequestId,
  setOriginRequestId,
  runWithRequestContext,
} from '../../middleware/requestLogger.js';
import {
  paymentsTotal,
  paymentIdempotencyReplaysTotal,
  webhookEventsTotal,
  refundsIssuedTotal,
  refundsTotal,
} from '../../infrastructure/metrics/index.js';

function isPermanentRefundError(err) {
  if (!err) return false;
  if (err.permanent === true) return true;
  const code = Number(err.statusCode);
  return Number.isInteger(code) && code >= 400 && code < 500 && code !== 408 && code !== 429;
}

export const paymentsService = {
  /**
   * Create a payment with strict LLD Section 7 idempotency.
   * In ONE database transaction: insert payment (CREATED) and complete the idempotency record.
   * Call the provider afterwards.
   */
  async createPayment({ userId, orderId, idempotencyKey, metadata = {} }) {
    if (!idempotencyKey) {
      throw new AppError('MISSING_IDEMPOTENCY_KEY', 400, 'Idempotency-Key header is required');
    }

    const canonicalBody = JSON.stringify({ order_id: orderId });
    const requestHash = crypto.createHash('sha256').update(canonicalBody).digest('hex');
    const operation = 'create_payment';
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    // Phase 1: In ONE transaction, resolve idempotency + validate order + insert payment
    const { isReplay, payment } = await withTx(async (tx) => {
      // 1. Attempt to insert idempotency record as IN_PROGRESS
      const insertedKey = await paymentsRepository.insertIdempotencyKey(
        {
          userId,
          operation,
          idempotencyKey,
          requestHash,
          status: 'IN_PROGRESS',
          expiresAt,
        },
        tx,
      );

      // If key already existed, handle conflict
      if (!insertedKey) {
        const existingKey = await paymentsRepository.findIdempotencyKey(
          { userId, operation, idempotencyKey },
          tx,
        );

        if (!existingKey) {
          throw new AppError('CONFLICT', 409, 'Idempotency key collision');
        }

        // Different request hash -> key reused with different parameters
        if (existingKey.request_hash !== requestHash) {
          throw new AppError(
            'IDEMPOTENCY_KEY_REUSED',
            422,
            'Idempotency key was previously used with a different request payload',
          );
        }

        // Same hash + IN_PROGRESS -> concurrent request
        if (existingKey.status === 'IN_PROGRESS') {
          throw new AppError(
            'REQUEST_IN_PROGRESS',
            409,
            'An identical request is currently in progress, please retry shortly',
          );
        }

        // Same hash + COMPLETED -> return stored payment
        if (existingKey.status === 'COMPLETED' && existingKey.response_reference) {
          const storedPayment = await paymentsRepository.findById(existingKey.response_reference, tx);
          if (storedPayment) {
            return { isReplay: true, payment: storedPayment };
          }
        }
      }

      // 2. Lock order row (Change #2: serializes with cancelOrder) & validate status
      const order = await ordersService.getOrderForUpdate(orderId, tx);

      if (order.user_id !== userId) {
        throw new AppError('FORBIDDEN', 403, 'You do not own this order');
      }

      if (order.status !== 'HELD') {
        throw new AppError('ORDER_NOT_HOLDABLE', 409, 'Order must be in HELD status to process payment');
      }

      // Check hold expiry
      const now = Date.now();
      const holdExpiryTime = new Date(order.hold_expires_at).getTime();
      if (holdExpiryTime <= now) {
        throw new AppError('HOLD_EXPIRED', 410, 'Order hold has expired');
      }

      // Reject if hold has less than PAYMENT_MIN_HOLD_SECONDS left (configurable, default 60s)
      const remainingHoldSec = (holdExpiryTime - now) / 1000;
      if (remainingHoldSec < env.PAYMENT_MIN_HOLD_SECONDS) {
        throw new AppError(
          'HOLD_EXPIRING_SOON',
          410,
          `Order hold expires in less than ${env.PAYMENT_MIN_HOLD_SECONDS} seconds; please re-hold the order`,
        );
      }

      // 3. Create payment record (amount strictly from server order total)
      let createdPayment;
      const checkoutRequestId = getRequestId();
      try {
        createdPayment = await paymentsRepository.createPayment(
          {
            orderId: order.id,
            amountMinor: order.total_amount_minor,
            currency: order.currency,
            status: 'CREATED',
            originRequestId: checkoutRequestId,
          },
          tx,
        );
      } catch (err) {
        // Handle partial unique index violation (idx_payments_order_id_active)
        if (err.code === '23505') {
          throw new AppError('ACTIVE_PAYMENT_EXISTS', 409, 'An active payment already exists for this order');
        }
        throw err;
      }

      paymentsTotal.inc({ status: 'created' });

      // 4. Durably complete idempotency record in the same transaction
      await paymentsRepository.updateIdempotencyKey(
        {
          userId,
          operation,
          idempotencyKey,
          status: 'COMPLETED',
          responseReference: createdPayment.id,
        },
        tx,
      );

      // Saga Hook: Transition saga to PAYING (step 3)
      await ordersService.onPaymentInitiated(order.id, tx);

      return { isReplay: false, payment: createdPayment };
    });

    // Replays return existing payment state with 200 OK
    if (isReplay) {
      paymentIdempotencyReplaysTotal.inc();
      return { status: 200, payment };
    }

    // Phase 2: Call provider outside the initial transaction
    // Transition to PENDING
    await paymentsRepository.updateStatusGuarded(payment.id, ['CREATED'], 'PENDING');

    const derivedKey = `charge_${payment.id}`;
    let charge;

    try {
      charge = await paymentProvider.createCharge({
        amount_minor: payment.amount_minor,
        currency: payment.currency,
        idempotencyKey: derivedKey,
        reference: `ch_${payment.id}`,
        metadata,
      });

      // Update provider reference and move to PROCESSING
      const updated = await paymentsRepository.updateStatusGuarded(
        payment.id,
        ['PENDING', 'CREATED'],
        'PROCESSING',
        { providerReference: charge.reference },
      );

      paymentsTotal.inc({ status: 'processing' });

      return {
        status: 202,
        payment: updated || { ...payment, status: 'PROCESSING', provider_reference: charge.reference },
      };
    } catch (err) {
      // Timeout or network error leaves payment in PROCESSING (ambiguous) -> return 202
      if (err.code === 'ETIMEDOUT' || err.name === 'TimeoutError' || err.code === 'ECONNRESET') {
        logger.warn({ paymentId: payment.id, err: err.message }, 'Provider call timed out; payment marked PROCESSING');
        await paymentsRepository.updateStatusGuarded(
          payment.id,
          ['PENDING', 'CREATED'],
          'PROCESSING',
          { providerReference: `ch_${payment.id}` },
        );
        paymentsTotal.inc({ status: 'processing' });
        return {
          status: 202,
          payment: { ...payment, status: 'PROCESSING' },
          message: 'Payment is processing; confirmation will arrive via webhook or reconciliation',
        };
      }

      // Failure from provider or unreachable transport -> mark FAILED and release holds
      const isTransportOutage = !err.statusCode;
      logger.error({ paymentId: payment.id, err: err.message, isTransportOutage }, 'Payment provider charge failed');
      await paymentsRepository.updateStatusGuarded(payment.id, ['PENDING', 'CREATED'], 'FAILED');
      try {
        await reservationsService.releaseOrderReservations(payment.order_id);
        await ordersService.updateOrderStatus(payment.order_id, ['HELD'], 'FAILED');
      } catch (cleanupErr) {
        logger.error({ cleanupErr: cleanupErr.message }, 'Failed releasing holds on payment rejection');
      }

      if (isTransportOutage) {
        paymentsTotal.inc({ status: 'provider_unavailable' });
        throw new AppError(
          'PROVIDER_UNAVAILABLE',
          503,
          'Payment provider is temporarily unavailable',
        );
      }

      paymentsTotal.inc({ status: 'failed' });
      throw new AppError(
        'PAYMENT_FAILED',
        400,
        err.message || 'Payment could not be processed',
      );
    }
  },

  async getPaymentById(id, user) {
    const payment = await paymentsRepository.findById(id);
    if (!payment) {
      throw new AppError('PAYMENT_NOT_FOUND', 404, 'Payment not found');
    }

    if (user.role !== 'ADMIN') {
      const order = await ordersService.getOrderInternal(payment.order_id);
      if (order.user_id !== user.id) {
        throw new AppError('FORBIDDEN', 403, 'You do not have permission to view this payment');
      }
    }

    return payment;
  },

  /**
   * Webhook handler.
   * Entire process runs in ONE transaction:
   * 1. Check signature & timestamp (5 min window).
   * 2. Insert payment_transactions (provider_event_id ON CONFLICT DO NOTHING).
   * 3. Apply guarded transition on payment & reservations & order.
   * 4. Record outbox events.
   * If any step throws, everything rolls back so a redelivery works.
   */
  async handleWebhook({ rawBody, headers }) {
    // 1. Verify signature and timestamp
    const verification = paymentProvider.verifyWebhook(rawBody, headers);
    if (!verification.valid) {
      if (verification.reason === 'STALE_TIMESTAMP') {
        webhookEventsTotal.inc({ outcome: 'rejected_stale' });
        throw new AppError('STALE_TIMESTAMP', 400, 'Webhook timestamp is older than 5 minutes');
      }
      webhookEventsTotal.inc({ outcome: 'rejected_signature' });
      throw new AppError('INVALID_SIGNATURE', 401, 'Invalid webhook signature');
    }

    let event;
    try {
      event = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
    } catch {
      throw new AppError('VALIDATION_ERROR', 400, 'Malformed webhook JSON payload');
    }

    const { event_id, type, data } = event;
    if (!event_id || !data || !data.reference) {
      throw new AppError('VALIDATION_ERROR', 400, 'Missing event_id or data.reference');
    }

    // Locate payment by reference or ID
    let payment = await paymentsRepository.findByProviderReference(data.reference);
    if (!payment) {
      // Try stripping prefix or checking by ID
      const rawId = data.reference.startsWith('ch_') ? data.reference.slice(3) : data.reference;
      payment = await paymentsRepository.findById(rawId);
    }

    if (!payment) {
      logger.warn({ reference: data.reference }, 'Webhook received for unknown payment reference; ignoring');
      return { status: 'ignored', reason: 'PAYMENT_NOT_FOUND' };
    }

    // Bind checkout origin_request_id into webhook logs & context (Step 13B Change #8)
    if (payment.origin_request_id) {
      setOriginRequestId(payment.origin_request_id);
    }

    // Verify amount and currency match
    if (data.amount_minor !== undefined && data.currency !== undefined) {
      if (
        Number(data.amount_minor) !== Number(payment.amount_minor) ||
        data.currency !== payment.currency
      ) {
        logger.warn(
          {
            paymentId: payment.id,
            expected: { amount: payment.amount_minor, currency: payment.currency },
            received: { amount: data.amount_minor, currency: data.currency },
          },
          'Webhook amount or currency mismatch; ignoring',
        );
        return { status: 'ignored', reason: 'AMOUNT_OR_CURRENCY_MISMATCH' };
      }
    }

    const eventStatus = data.status || (type === 'payment.succeeded' ? 'SUCCESS' : 'FAILED');
    let refundConfig = null;
    let isDuplicate = false;
    let processedOutcome = null;

    await runWithRequestContext({ originRequestId: payment.origin_request_id || null }, async () => {
      // 2. Execute everything in ONE transaction
      await withTx(async (tx) => {
        // Deduplicate: insert transaction log
        const txRow = await paymentsRepository.insertTransaction(
          {
            paymentId: payment.id,
            providerEventId: event_id,
            type: 'WEBHOOK',
            amountMinor: payment.amount_minor,
          },
          tx,
        );

        // Duplicate event: return early (commit empty tx)
        if (!txRow) {
          isDuplicate = true;
          logger.info({ event_id }, 'Duplicate webhook event received; ignoring');
          return;
        }

        // Check current payment status: if already in a terminal state, don't overwrite
        if (['SUCCESS', 'PARTIALLY_REFUNDED', 'REFUNDED', 'FAILED'].includes(payment.status)) {
          logger.info({ paymentId: payment.id, status: payment.status }, 'Payment already in terminal state; ignoring transition');
          return;
        }

        const originReqPayload = payment.origin_request_id
          ? { origin_request_id: payment.origin_request_id }
          : {};

        if (eventStatus === 'SUCCESS') {
          // Change #1: Lock order row to check whether order became CANCELLING / CANCELLED before capture
          const lockedOrder = await ordersService.findOrderForUpdateInternal(payment.order_id, tx);

          if (lockedOrder && (lockedOrder.status === 'CANCELLING' || lockedOrder.status === 'CANCELLED')) {
            logger.warn(
              { paymentId: payment.id, orderId: lockedOrder.id, orderStatus: lockedOrder.status },
              'Payment capture webhook arrived for cancelled/cancelling order; issuing full refund without modifying order status',
            );

            await paymentsRepository.updateStatusGuarded(
              payment.id,
              ['CREATED', 'PENDING', 'PROCESSING'],
              'SUCCESS',
              { providerReference: data.reference },
              tx,
            );

            await outboxRepository.createEvent(
              {
                aggregateId: payment.id,
                eventType: 'payment.refund_required',
                payload: {
                  paymentId: payment.id,
                  orderId: payment.order_id,
                  amountMinor: payment.amount_minor,
                  currency: payment.currency,
                  reason: 'ORDER_CANCELLED',
                  ...originReqPayload,
                },
              },
              tx,
            );

            refundConfig = {
              paymentId: payment.id,
              amountMinor: Number(payment.amount_minor),
              reason: 'ORDER_CANCELLED_LATE_WEBHOOK',
              idempotencyKey: `late_webhook_refund_${payment.id}`,
              originRequestId: payment.origin_request_id || null,
            };
            processedOutcome = 'succeeded';
            return;
          }

          // Saga Hook: Transition saga to CONFIRMING (step 4)
          await ordersService.onPaymentSucceededBeforeConfirm(payment.order_id, tx);

          // Attempt to confirm reservations
          let confirmError = null;
          try {
            await reservationsService.confirmOrderReservations(payment.order_id, tx);
          } catch (err) {
            if (err.code === 'HOLD_EXPIRED' || err.statusCode === 410) {
              confirmError = err;
            } else {
              // Any unexpected system/database failure throws and rolls back the entire transaction!
              throw err;
            }
          }

          if (confirmError) {
            // If confirm threw HOLD_EXPIRED or capacity unavailable:
            // Money was captured, but booking was lost!
            // Mark order FAILED, release remaining holds, keep payment SUCCESS, emit 'payment.refund_required'
            logger.warn(
              { paymentId: payment.id, err: confirmError.message },
              'Reservations confirmation failed after payment capture; marking order FAILED and scheduling refund',
            );

            await reservationsService.releaseOrderReservations(payment.order_id, tx);
            await ordersService.updateOrderStatus(payment.order_id, ['HELD'], 'FAILED', tx);
            await ordersService.onBookingRefundRequired(payment.order_id, tx);
            await paymentsRepository.updateStatusGuarded(
              payment.id,
              ['CREATED', 'PENDING', 'PROCESSING'],
              'SUCCESS',
              { providerReference: data.reference },
              tx,
            );

            await outboxRepository.createEvent(
              {
                aggregateId: payment.id,
                eventType: 'payment.refund_required',
                payload: {
                  paymentId: payment.id,
                  orderId: payment.order_id,
                  amountMinor: payment.amount_minor,
                  currency: payment.currency,
                  reason: 'CONFIRMATION_FAILED',
                  details: confirmError.message,
                  ...originReqPayload,
                },
              },
              tx,
            );

            refundConfig = {
              paymentId: payment.id,
              amountMinor: Number(payment.amount_minor),
              reason: 'CONFIRMATION_FAILED',
              idempotencyKey: `auto_refund_${payment.id}`,
              originRequestId: payment.origin_request_id || null,
            };
            processedOutcome = 'succeeded';
          } else {
            // Confirm succeeded: complete booking
            await ordersService.updateOrderStatus(payment.order_id, ['HELD'], 'CONFIRMED', tx);
            await ordersService.onBookingConfirmed(payment.order_id, tx);
            await paymentsRepository.updateStatusGuarded(
              payment.id,
              ['CREATED', 'PENDING', 'PROCESSING'],
              'SUCCESS',
              { providerReference: data.reference },
              tx,
            );

            await outboxRepository.createEvent(
              {
                aggregateId: payment.id,
                eventType: 'payment.succeeded',
                payload: {
                  paymentId: payment.id,
                  orderId: payment.order_id,
                  amountMinor: payment.amount_minor,
                  currency: payment.currency,
                  ...originReqPayload,
                },
              },
              tx,
            );

            await outboxRepository.createEvent(
              {
                aggregateId: payment.order_id,
                eventType: 'order.confirmed',
                payload: {
                  orderId: payment.order_id,
                  paymentId: payment.id,
                  ...originReqPayload,
                },
              },
              tx,
            );
            processedOutcome = 'succeeded';
          }
        } else {
          // Payment FAILED
          await reservationsService.releaseOrderReservations(payment.order_id, tx);
          await ordersService.updateOrderStatus(payment.order_id, ['HELD'], 'FAILED', tx);
          await ordersService.onPaymentFailed(payment.order_id, tx);
          await paymentsRepository.updateStatusGuarded(
            payment.id,
            ['CREATED', 'PENDING', 'PROCESSING'],
            'FAILED',
            { providerReference: data.reference },
            tx,
          );

          await outboxRepository.createEvent(
            {
              aggregateId: payment.id,
              eventType: 'payment.failed',
              payload: {
                paymentId: payment.id,
                orderId: payment.order_id,
                ...originReqPayload,
              },
            },
            tx,
          );
          processedOutcome = 'failed';
        }
      });

      if (isDuplicate) {
        webhookEventsTotal.inc({ outcome: 'duplicate' });
      } else {
        webhookEventsTotal.inc({ outcome: 'processed' });
        if (processedOutcome) {
          paymentsTotal.inc({ status: processedOutcome });
        }
      }

      // 3. Post-commit: issue refund if required (BR-05 or late webhook after cancel)
      if (refundConfig) {
        await this.issueRefund({ ...refundConfig, throwOnFailure: true }).catch((err) => {
          logger.error({ paymentId: payment.id, err: err.message }, 'Async refund trigger failed; will be retried');
        });
      }
    });

    return { status: 'processed', event_id };
  },

  /**
   * Executes a persisted refund record against the provider (Step 14A).
   * - Creates/reuses a refunds row keyed by idempotencyKey (with DB over-refund trigger guard).
   * - Calls provider with idempotency key derived strictly from refund.id (`refund_<refund.id>`).
   * - Updates refund -> SUCCEEDED and transitions payment to PARTIALLY_REFUNDED or REFUNDED.
   * - Transient failure keeps refund PENDING for retry; permanent rejection or exhausted attempts sets FAILED.
   */
  async issueRefund({
    paymentId,
    amountMinor,
    reason,
    idempotencyKey,
    originRequestId = null,
    maxAttempts = env.REFUND_MAX_ATTEMPTS,
    throwOnFailure = false,
  }) {
    const reqId = originRequestId || getRequestId();

    const { payment, refund, alreadyTerminal } = await withTx(async (tx) => {
      const lockedPayment = await paymentsRepository.findByIdForUpdate(paymentId, tx);
      if (!lockedPayment) {
        throw new AppError('PAYMENT_NOT_FOUND', 404, 'Payment not found');
      }

      let row = await paymentsRepository.findRefundByIdempotencyKey(idempotencyKey, tx);
      if (row) {
        return {
          payment: lockedPayment,
          refund: row,
          alreadyTerminal: row.status === 'SUCCEEDED' || row.status === 'FAILED',
        };
      }

      if (!['SUCCESS', 'PARTIALLY_REFUNDED'].includes(lockedPayment.status)) {
        throw new AppError(
          'PAYMENT_NOT_REFUNDABLE',
          409,
          `Payment in status ${lockedPayment.status} cannot be refunded`,
        );
      }

      row = await paymentsRepository.insertRefund(
        {
          paymentId: lockedPayment.id,
          amountMinor: Number(amountMinor),
          reason,
          idempotencyKey,
          originRequestId: reqId || lockedPayment.origin_request_id || null,
        },
        tx,
      );

      if (!row) {
        row = await paymentsRepository.findRefundByIdempotencyKey(idempotencyKey, tx);
      } else {
        refundsTotal.inc({ status: 'pending' });
      }

      return {
        payment: lockedPayment,
        refund: row,
        alreadyTerminal: row.status === 'SUCCEEDED' || row.status === 'FAILED',
      };
    });

    if (alreadyTerminal) {
      return {
        status: refund.status,
        refund,
        payment,
      };
    }

    return this.executePendingRefund(refund, payment, { maxAttempts, throwOnFailure });
  },

  /**
   * Executes provider refund and finalizes DB state for an existing PENDING refund row.
   */
  async executePendingRefund(
    refundRow,
    paymentRow = null,
    { maxAttempts = env.REFUND_MAX_ATTEMPTS, throwOnFailure = false } = {},
  ) {
    const payment = paymentRow || (await paymentsRepository.findById(refundRow.payment_id));
    if (!payment) {
      throw new AppError('PAYMENT_NOT_FOUND', 404, 'Payment not found for refund');
    }

    const chargeRef = payment.provider_reference || `ch_${payment.id}`;
    const providerKey = `refund_${refundRow.id}`;

    let providerResult;
    try {
      providerResult = await paymentProvider.refund({
        chargeRef,
        amount_minor: Number(refundRow.amount_minor),
        idempotencyKey: providerKey,
      });
    } catch (err) {
      const permanent = isPermanentRefundError(err);
      const updatedRefund = await paymentsRepository.markRefundFailure({
        refundId: refundRow.id,
        errorMessage: err.message || 'Refund failed at provider',
        permanent,
        maxAttempts,
      });

      const finalRow = updatedRefund || (await paymentsRepository.findRefundById(refundRow.id));
      if (finalRow?.status === 'FAILED') {
        refundsTotal.inc({ status: 'failed' });
        logger.error(
          { refundId: finalRow.id, paymentId: payment.id, err: err.message },
          'Refund failed permanently and entered FAILED state',
        );
      }

      if (throwOnFailure) {
        throw err;
      }

      return {
        status: finalRow?.status || 'PENDING',
        refund: finalRow,
        payment,
        error: err,
      };
    }

    const { updatedRefund, updatedPayment } = await withTx(async (tx) => {
      const lockedPay = await paymentsRepository.findByIdForUpdate(payment.id, tx);
      const markedRefund = await paymentsRepository.markRefundSucceeded(
        {
          refundId: refundRow.id,
          providerReference: providerResult.refund_reference,
        },
        tx,
      );

      if (!markedRefund) {
        const currentRefund = await paymentsRepository.findRefundById(refundRow.id, tx);
        return { updatedRefund: currentRefund, updatedPayment: lockedPay };
      }

      const succeededSum = BigInt(await paymentsRepository.sumSucceededRefundsByPaymentId(lockedPay.id, tx));
      const payTotal = BigInt(lockedPay.amount_minor);
      const nextStatus = succeededSum >= payTotal ? 'REFUNDED' : 'PARTIALLY_REFUNDED';

      const transitioned = await paymentsRepository.updateStatusGuarded(
        lockedPay.id,
        ['SUCCESS', 'PARTIALLY_REFUNDED'],
        nextStatus,
        {},
        tx,
      );

      const effectiveOriginReqId =
        refundRow.origin_request_id || lockedPay.origin_request_id || getRequestId();

      await outboxRepository.createEvent(
        {
          aggregateId: lockedPay.id,
          eventType: 'payment.refunded',
          payload: {
            paymentId: lockedPay.id,
            refundId: markedRefund.id,
            orderId: lockedPay.order_id,
            refundReference: markedRefund.provider_reference,
            amountMinor: Number(markedRefund.amount_minor),
            totalRefundedMinor: Number(succeededSum),
            currency: lockedPay.currency,
            paymentStatus: nextStatus,
            reason: markedRefund.reason,
            ...(effectiveOriginReqId ? { origin_request_id: effectiveOriginReqId } : {}),
          },
        },
        tx,
      );

      refundsTotal.inc({ status: 'succeeded' });
      refundsIssuedTotal.inc();
      paymentsTotal.inc({ status: nextStatus.toLowerCase() });

      return {
        updatedRefund: markedRefund,
        updatedPayment: transitioned || lockedPay,
      };
    });

    return {
      status: 'SUCCEEDED',
      refund: updatedRefund,
      payment: updatedPayment,
      refund_reference: updatedRefund?.provider_reference,
    };
  },

  /**
   * Automatic full refund path (BR-05), unified onto the refunds table.
   */
  async triggerRefund(payment, options = {}) {
    return this.issueRefund({
      paymentId: payment.id,
      amountMinor: Number(payment.amount_minor),
      reason: 'CONFIRMATION_FAILED',
      idempotencyKey: `auto_refund_${payment.id}`,
      originRequestId: payment.origin_request_id || null,
      throwOnFailure: true,
      ...options,
    });
  },

  /**
   * Reconcile a single payment stuck in PROCESSING.
   */
  async reconcilePayment(paymentId) {
    const payment = await paymentsRepository.findById(paymentId);
    if (!payment) {
      throw new AppError('PAYMENT_NOT_FOUND', 404, 'Payment not found');
    }

    if (payment.status !== 'PROCESSING') {
      return { status: 'already_terminal', paymentStatus: payment.status };
    }

    return runWithRequestContext({ originRequestId: payment.origin_request_id || null }, async () => {
      const chargeRef = payment.provider_reference || `ch_${payment.id}`;
      let charge;
      try {
        charge = await paymentProvider.getCharge(chargeRef);
      } catch (err) {
        logger.warn({ paymentId, err: err.message }, 'Failed to fetch charge from provider during reconciliation');
        paymentsTotal.inc({ status: 'provider_unavailable' });
        return { status: 'provider_unavailable' };
      }

      // Build synthetic webhook payload and run through handleWebhook
      const syntheticEvent = {
        event_id: `reconcile_${payment.id}_${Date.now()}`,
        type: charge.status === 'SUCCESS' ? 'payment.succeeded' : 'payment.failed',
        data: {
          reference: chargeRef,
          status: charge.status,
          amount_minor: charge.amount_minor,
          currency: charge.currency,
        },
      };

      const timestamp = Math.floor(Date.now() / 1000);
      const rawBody = JSON.stringify(syntheticEvent);
      const signature = crypto
        .createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET)
        .update(`${timestamp}.${rawBody}`)
        .digest('hex');

      return this.handleWebhook({
        rawBody,
        headers: {
          'x-timestamp': String(timestamp),
          'x-signature': `t=${timestamp},v1=${signature}`,
        },
      });
    });
  },

  /**
   * Retry all pending refunds (cancellation & BR-05) and resume any CANCELLING order upon completion.
   */
  async retryPendingRefunds({ maxAttempts = env.REFUND_MAX_ATTEMPTS } = {}) {
    // Ensure any legacy SUCCESS payment on a FAILED order has a pending refund row
    const legacyPayments = await paymentsRepository.findPendingRefunds();
    for (const payment of legacyPayments) {
      await paymentsRepository.insertRefund({
        paymentId: payment.id,
        amountMinor: Number(payment.amount_minor),
        reason: 'CONFIRMATION_FAILED',
        idempotencyKey: `auto_refund_${payment.id}`,
        originRequestId: payment.origin_request_id || null,
      }).catch(() => {});
    }

    const pendingRows = await paymentsRepository.findPendingRefundRows(20);
    const results = [];
    for (const row of pendingRows) {
      await runWithRequestContext({ originRequestId: row.origin_request_id || null }, async () => {
        try {
          const res = await this.executePendingRefund(row, null, { maxAttempts, throwOnFailure: false });
          if (res.status === 'SUCCEEDED') {
            if (row.order_status === 'CANCELLING') {
              await ordersService.completeCancellationAfterRefund(row.order_id).catch((finErr) => {
                logger.error(
                  { orderId: row.order_id, err: finErr.message },
                  'Failed finalizing CANCELLING order after pending refund succeeded',
                );
              });
            }
            results.push({ paymentId: row.payment_id, refundId: row.id, status: 'refunded', refund: res.refund });
          } else {
            results.push({
              paymentId: row.payment_id,
              refundId: row.id,
              status: res.status === 'FAILED' ? 'failed_permanently' : 'failed',
              error: res.error?.message,
            });
          }
        } catch (err) {
          logger.error({ paymentId: row.payment_id, refundId: row.id, err: err.message }, 'Retry pending refund failed');
          results.push({ paymentId: row.payment_id, refundId: row.id, status: 'failed', error: err.message });
        }
      });
    }
    return results;
  },

  /**
   * Resume stuck CREATED or PENDING payments older than threshold (Change #3).
   */
  async resumePendingPayments(olderThanSeconds = 30) {
    const stuck = await paymentsRepository.findStuckCreatedOrPending(olderThanSeconds);
    const results = [];
    for (const payment of stuck) {
      await runWithRequestContext({ originRequestId: payment.origin_request_id || null }, async () => {
        const derivedKey = `charge_${payment.id}`;
        try {
          const charge = await paymentProvider.createCharge({
            amount_minor: payment.amount_minor,
            currency: payment.currency,
            idempotencyKey: derivedKey,
            reference: `ch_${payment.id}`,
          });
          const updated = await paymentsRepository.updateStatusGuarded(
            payment.id,
            ['CREATED', 'PENDING'],
            'PROCESSING',
            { providerReference: charge.reference },
          );
          if (updated) {
            paymentsTotal.inc({ status: 'processing' });
          }
          results.push({ paymentId: payment.id, status: 'resumed' });
        } catch (err) {
          if (!err?.statusCode) {
            paymentsTotal.inc({ status: 'provider_unavailable' });
          }
          results.push({ paymentId: payment.id, status: 'failed', error: err.message });
        }
      });
    }
    return results;
  },

  /**
   * Non-throwing internal payment lookup by ID (Change #2 & #6).
   */
  async findPaymentInternal(id, client = undefined) {
    return paymentsRepository.findById(id, client);
  },

  /**
   * Admin manual retry for a permanently FAILED refund (Step 14B).
   * Atomically transitions FAILED -> PENDING and writes audit log in one tx before calling provider.
   */
  async adminRetryFailedRefund(refundId, { actor, reason, requestId, auditWriter }) {
    const { refund, payment } = await withTx(async (tx) => {
      const existing = await paymentsRepository.findRefundByIdForUpdate(refundId, tx);
      if (!existing) {
        throw new AppError('REFUND_NOT_FOUND', 404, 'Refund not found');
      }

      if (existing.status !== 'FAILED') {
        throw new AppError(
          'REFUND_NOT_RETRYABLE',
          409,
          `Only FAILED refunds can be retried by admin (current: ${existing.status})`,
        );
      }

      const requeued = await paymentsRepository.requeueFailedRefundForRetry(refundId, tx);
      if (!requeued) {
        throw new AppError('REFUND_NOT_RETRYABLE', 409, 'Refund state changed concurrently');
      }

      const parentPayment = await paymentsRepository.findById(existing.payment_id, tx);

      if (auditWriter) {
        await auditWriter(
          {
            actor,
            action: 'REFUND_RETRY',
            entity: 'REFUND',
            entityId: requeued.id,
            beforeState: {
              status: existing.status,
              attempts: existing.attempts,
              last_error: existing.last_error,
            },
            afterState: {
              status: requeued.status,
              attempts: requeued.attempts,
            },
            reason,
            requestId,
            details: {
              payment_id: existing.payment_id,
              order_id: parentPayment?.order_id || null,
              amount_minor: Number(existing.amount_minor),
            },
          },
          tx,
        );
      }

      return { refund: requeued, payment: parentPayment };
    });

    const execRes = await this.executePendingRefund(refund, payment, {
      maxAttempts: Math.max(env.REFUND_MAX_ATTEMPTS, Number(refund.attempts || 0) + 1),
      throwOnFailure: false,
    });

    if (execRes.status === 'SUCCEEDED' && payment?.order_id) {
      const order = await ordersService.findOrderInternal(payment.order_id);
      if (order?.status === 'CANCELLING') {
        await ordersService.completeCancellationAfterRefund(order.id);
      }
    }

    return {
      refund: execRes.refund || refund,
      payment: execRes.payment || payment,
      execution_status: execRes.status,
    };
  },

  /**
   * Delete expired idempotency_keys on the provided transaction client.
   */
  async deleteExpiredIdempotencyKeys(client = undefined) {
    return paymentsRepository.deleteExpiredIdempotencyKeys(client);
  },

  /**
   * Payment reconciler batch job (Change #4):
   * - Small batch of stuck PROCESSING payments
   * - Max time budget per tick (maxDurationMs)
   * - Also runs resumePendingPayments and retryPendingRefunds within the time budget
   */
  async reconcileStuckPayments({
    olderThanSeconds = 30,
    batchSize = 10,
    maxDurationMs = 8000,
  } = {}) {
    const deadline = Date.now() + maxDurationMs;
    const stuckProcessing = await paymentsRepository.findStuckProcessing(olderThanSeconds, batchSize);
    const reconciled = [];

    for (const payment of stuckProcessing) {
      if (Date.now() >= deadline) break;
      try {
        const res = await this.reconcilePayment(payment.id);
        reconciled.push({ paymentId: payment.id, result: res });
      } catch (err) {
        logger.error({ paymentId: payment.id, err: err.message }, 'Failed reconciling stuck payment');
        reconciled.push({ paymentId: payment.id, status: 'error', error: err.message });
      }
    }

    let resumed = [];
    if (Date.now() < deadline) {
      resumed = await this.resumePendingPayments(olderThanSeconds);
    }

    let refunded = [];
    if (Date.now() < deadline) {
      refunded = await this.retryPendingRefunds();
    }

    return { reconciled, resumed, refunded };
  },

  /**
   * Internal service method for cross-module lookup (Change #2).
   */
  async getLatestPaymentForOrder(orderId, client = undefined) {
    const payments = await paymentsRepository.findByOrderId(orderId, client);
    if (!payments || payments.length === 0) return null;
    const latest = payments[0];
    const refunds = await paymentsRepository.findRefundsByPaymentId(latest.id, client);
    const refundedAmountMinor = refunds
      .filter((r) => r.status === 'SUCCEEDED')
      .reduce((acc, r) => acc + Number(r.amount_minor), 0);

    return {
      id: latest.id,
      status: latest.status,
      amount_minor: Number(latest.amount_minor),
      currency: latest.currency,
      refunded_amount_minor: refundedAmountMinor,
      refunds,
    };
  },

  async findOrderPaymentsForUpdate(orderId, client) {
    return paymentsRepository.findByOrderIdForUpdate(orderId, client);
  },

  async getRefundsByOrderId(orderId, client = undefined) {
    return paymentsRepository.findRefundsByOrderId(orderId, client);
  },
};
