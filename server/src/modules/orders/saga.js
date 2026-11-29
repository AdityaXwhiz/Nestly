import { sagaRepository } from './sagaRepository.js';
import { ordersRepository } from './repository.js';
import { evaluateCancellationPolicy } from './cancellationPolicy.js';
import { reservationsService } from '../reservations/service.js';
import { outboxRepository } from '../outbox/repository.js';
import { auditService } from '../admin/auditService.js';
import { withTx, db } from '../../infrastructure/postgres.js';
import { env } from '../../config/env.js';
import { AppError } from '../../errors/AppError.js';
import { logger, getRequestId, runWithRequestContext } from '../../middleware/requestLogger.js';
import {
  ordersTotal,
  orderCancellationsTotal,
  sagaOutcomesTotal,
  adminModerationActionsTotal,
} from '../../infrastructure/metrics/index.js';

// Test failure injection hooks (active only when NODE_ENV=test)
const failureHooks = new Map();

export function setFailureHook(name, fn) {
  if (process.env.NODE_ENV === 'test') {
    failureHooks.set(name, fn);
  }
}

export function clearFailureHooks() {
  failureHooks.clear();
}

function triggerFailureHook(name, context) {
  if (process.env.NODE_ENV === 'test' && failureHooks.has(name)) {
    const fn = failureHooks.get(name);
    fn(context);
  }
}

export const sagaOrchestrator = {
  /**
   * Execute hold phase via Saga orchestrator.
   * Steps:
   * 0. Init / reset saga row inside transaction.
   * 1. Hold property (if present).
   * 2. Hold each service sequentially.
   * 3. Update order to HELD with earliest expiry, saga to AWAITING_PAYMENT.
   * Failure at any step triggers backward compensation in reverse order.
   */
  async executeHold(orderId, user) {
    if (user.role !== 'CUSTOMER') {
      throw new AppError('FORBIDDEN', 403, 'Only customers may place orders on hold');
    }

    const holdRequestId = getRequestId();

    // Phase 1: Lock order and acquire / reset saga row
    const { order, saga, items } = await withTx(async (tx) => {
      const lockedOrder = await ordersRepository.findByIdForUpdate(orderId, tx);
      if (!lockedOrder) {
        throw new AppError('ORDER_NOT_FOUND', 404, 'Order not found');
      }

      if (lockedOrder.user_id !== user.id) {
        throw new AppError('FORBIDDEN', 403, 'You do not own this order');
      }

      if (lockedOrder.status !== 'PENDING') {
        throw new AppError('ORDER_NOT_HOLDABLE', 409, 'Only PENDING orders can be placed on hold');
      }

      // Try inserting new saga row
      let sagaRow = await sagaRepository.insertSaga(
        {
          orderId: lockedOrder.id,
          state: 'STARTED',
          step: 0,
          context: { held_reservations: [], requestId: holdRequestId },
        },
        tx,
      );

      // If saga already existed (e.g. from previous attempt)
      if (!sagaRow) {
        const existingSaga = await sagaRepository.findByOrderIdForUpdate(lockedOrder.id, tx);
        if (!existingSaga) {
          throw new AppError('ORDER_NOT_HOLDABLE', 409, 'Order is currently being processed');
        }

        // Change #4: Saga reset from FAILED to STARTED only if order is still PENDING
        if (existingSaga.state === 'FAILED') {
          sagaRow = await sagaRepository.resetFailedSaga(
            lockedOrder.id,
            { held_reservations: [], requestId: holdRequestId },
            tx,
          );
        } else {
          // If in any other state (STARTED, HOLDING_*, AWAITING_PAYMENT, etc.), reject parallel hold
          throw new AppError(
            'ORDER_NOT_HOLDABLE',
            409,
            'Order is currently being held or already processed',
          );
        }
      }

      const orderItems = await ordersRepository.findItemsByOrderId(lockedOrder.id, tx);
      return { order: lockedOrder, saga: sagaRow, items: orderItems };
    });

    const heldReservations = [];
    let currentItem = null;

    try {
      // Step 1: Hold Property (if present)
      const propertyItem = items.find((i) => i.resource_type === 'PROPERTY');
      if (propertyItem) {
        currentItem = propertyItem;
        await sagaRepository.updateState(saga.id, {
          state: 'HOLDING_PROPERTY',
          step: 1,
          context: { held_reservations: heldReservations, requestId: holdRequestId },
        });

        const reservation = await reservationsService.hold(
          {
            order_item_id: propertyItem.id,
            resource_type: propertyItem.resource_type,
            resource_id: propertyItem.resource_id,
            quantity: propertyItem.quantity,
            slot: propertyItem.slot,
          },
          order.during,
        );
        heldReservations.push(reservation);

        await sagaRepository.updateState(saga.id, {
          state: 'HOLDING_PROPERTY',
          step: 1,
          context: { held_reservations: heldReservations, requestId: holdRequestId },
        });

        triggerFailureHook('after_property_hold', { sagaId: saga.id, orderId: order.id });
      }

      // Step 2: Hold each service
      const serviceItems = items.filter((i) => i.resource_type === 'SERVICE');
      if (serviceItems.length > 0) {
        await sagaRepository.updateState(saga.id, {
          state: 'HOLDING_SERVICES',
          step: 2,
          context: { held_reservations: heldReservations, requestId: holdRequestId },
        });

        for (const svcItem of serviceItems) {
          currentItem = svcItem;
          const reservation = await reservationsService.hold(
            {
              order_item_id: svcItem.id,
              resource_type: svcItem.resource_type,
              resource_id: svcItem.resource_id,
              quantity: svcItem.quantity,
              slot: svcItem.slot,
            },
            order.during,
          );
          heldReservations.push(reservation);

          await sagaRepository.updateState(saga.id, {
            state: 'HOLDING_SERVICES',
            step: 2,
            context: { held_reservations: heldReservations, requestId: holdRequestId },
          });

          triggerFailureHook('after_service_hold', {
            sagaId: saga.id,
            orderId: order.id,
            serviceId: svcItem.resource_id,
          });
        }
      }

      // Step 3: Complete hold phase
      const earliestExpiry = new Date(
        Math.min(...heldReservations.map((r) => new Date(r.hold_expires_at).getTime())),
      );

      // Guarded transition to HELD
      const updatedOrder = await ordersRepository.updateStatusGuarded(
        order.id,
        'PENDING',
        'HELD',
        { holdExpiresAt: earliestExpiry },
      );

      if (!updatedOrder) {
        throw new AppError(
          'ORDER_NOT_HOLDABLE',
          409,
          'Order was modified or is no longer in PENDING state',
        );
      }

      ordersTotal.inc({ status: 'held' });

      // Mark saga AWAITING_PAYMENT (Change #1)
      await sagaRepository.updateState(saga.id, {
        state: 'AWAITING_PAYMENT',
        step: 2,
        context: { held_reservations: heldReservations, requestId: holdRequestId },
      });

      return {
        order_id: updatedOrder.id,
        status: updatedOrder.status,
        hold_expires_at: updatedOrder.hold_expires_at,
        server_time: new Date().toISOString(),
      };
    } catch (err) {
      if (err.isSimulatedCrash) {
        throw err;
      }
      sagaOutcomesTotal.inc({ outcome: 'compensation' });

      // Failure during holding phase -> run compensations in reverse order (Change #2)
      await sagaRepository.updateState(saga.id, {
        state: 'COMPENSATING',
        step: 0,
        context: { held_reservations: heldReservations, requestId: holdRequestId, error: err.message },
      });

      for (const r of heldReservations.slice().reverse()) {
        try {
          await reservationsService.release(r.id);
        } catch (compErr) {
          logger.error({ reservationId: r.id, err: compErr.message }, 'Saga compensation release failed');
        }
      }

      // Mark saga FAILED; order stays PENDING
      await sagaRepository.updateState(saga.id, {
        state: 'FAILED',
        step: 0,
        context: { held_reservations: [], requestId: holdRequestId, error: err.message },
      });

      if (err instanceof AppError) {
        if (currentItem && !err.details?.resource_id) {
          err.details = {
            ...err.details,
            resource_id: currentItem.resource_id,
            resource_type: currentItem.resource_type,
          };
        }
        throw err;
      }

      throw new AppError(
        'RESOURCE_CONFLICT',
        409,
        err.message || 'One or more items could not be held',
        {
          resource_id: currentItem?.resource_id,
          resource_type: currentItem?.resource_type,
        },
      );
    }
  },

  // ------------------ Hooks Called by Payments Module (Change #6) ------------------

  async onPaymentInitiated(orderId, client = db) {
    return sagaRepository.updateStateByOrderId(
      orderId,
      { state: 'PAYING', step: 3 },
      client,
    );
  },

  async onPaymentSucceededBeforeConfirm(orderId, client = db) {
    return sagaRepository.updateStateByOrderId(
      orderId,
      { state: 'CONFIRMING', step: 4 },
      client,
    );
  },

  async onBookingConfirmed(orderId, client = db) {
    return sagaRepository.updateStateByOrderId(
      orderId,
      { state: 'COMPLETED', step: 4 },
      client,
    );
  },

  async onBookingRefundRequired(orderId, client = db) {
    return sagaRepository.updateStateByOrderId(
      orderId,
      { state: 'REFUNDING', step: 4 },
      client,
    );
  },

  async onPaymentFailed(orderId, client = db) {
    return sagaRepository.updateStateByOrderId(
      orderId,
      { state: 'FAILED', step: 0 },
      client,
    );
  },

  // ------------------ Cancellation Forward-Only Saga (Step 14A) ------------------

  /**
   * Cancels an order with state-based idempotency and forward-only recovery for CONFIRMED bookings.
   * Locks order row FOR UPDATE to serialize cleanly against createPayment (Change #2).
   */
  async executeCancel(
    orderId,
    user,
    { expected_refund_amount_minor: expectedRefundAmountMinor, reason, now = new Date() } = {},
  ) {
    const cancelRequestId = getRequestId();
    const { paymentsService } = await import('../payments/service.js');

    const phase1 = await withTx(async (tx) => {
      const order = await ordersRepository.findByIdForUpdate(orderId, tx);
      if (!order) {
        throw new AppError('ORDER_NOT_FOUND', 404, 'Order not found');
      }

      if (order.user_id !== user.id && user.role !== 'ADMIN') {
        throw new AppError('FORBIDDEN', 403, 'You do not have permission to cancel this order');
      }

      // 1. State-based idempotency (Change #8): already CANCELLED returns the same outcome
      if (order.status === 'CANCELLED') {
        const [refunds, saga] = await Promise.all([
          paymentsService.getRefundsByOrderId(order.id, tx),
          sagaRepository.findByOrderId(order.id, tx),
        ]);
        const refundRow = refunds[0] || null;
        const cancelMeta = saga?.context?.cancellation || {};
        return {
          mode: 'DONE',
          httpStatus: 200,
          body: {
            order_id: order.id,
            status: order.status,
            cancellation_tier: order.cancellation_tier || cancelMeta.tier || null,
            cancellation_reason: order.cancellation_reason || cancelMeta.reason || null,
            cancelled_at: order.cancelled_at,
            refundable_amount_minor:
              cancelMeta.refundable_amount_minor !== undefined
                ? Number(cancelMeta.refundable_amount_minor)
                : refundRow
                  ? Number(refundRow.amount_minor)
                  : 0,
            refund_percentage:
              cancelMeta.refund_percentage !== undefined ? Number(cancelMeta.refund_percentage) : 0,
            refund: refundRow
              ? {
                  id: refundRow.id,
                  status: refundRow.status,
                  amount_minor: Number(refundRow.amount_minor),
                  provider_reference: refundRow.provider_reference,
                  reason: refundRow.reason,
                }
              : null,
          },
        };
      }

      // Already in CANCELLING: drive the persisted forward-only saga to completion without new refund
      if (order.status === 'CANCELLING') {
        return { mode: 'DRIVE_FORWARD', orderId: order.id };
      }

      if (order.status === 'FAILED' || order.status === 'DRAFT') {
        orderCancellationsTotal.inc({ outcome: 'rejected_not_cancellable' });
        throw new AppError(
          'NOT_CANCELLABLE',
          409,
          `Orders in ${order.status} status cannot be cancelled`,
        );
      }

      // 2. Lock payments for order inside same tx and reject HELD orders with in-flight payment
      const payments = await paymentsService.findOrderPaymentsForUpdate(order.id, tx);
      const inFlightPayment = payments.find((p) =>
        ['CREATED', 'PENDING', 'PROCESSING'].includes(p.status),
      );
      if (order.status === 'HELD' && inFlightPayment) {
        orderCancellationsTotal.inc({ outcome: 'rejected_in_progress' });
        throw new AppError(
          'PAYMENT_IN_PROGRESS',
          409,
          'A payment is currently in progress for this order; please retry after payment settles',
        );
      }

      // 3. Evaluate D-1 policy (or ADMIN 100% override) at server clock `now`
      const preview = evaluateCancellationPolicy({
        order,
        userRole: user.role,
        now,
      });

      if (!preview.cancellable) {
        orderCancellationsTotal.inc({ outcome: 'rejected_not_cancellable' });
        throw new AppError(
          'NOT_CANCELLABLE',
          409,
          preview.reason_code === 'PAST_START_TIME'
            ? 'Orders cannot be cancelled on or after booking start time'
            : 'This order cannot be cancelled',
          { preview },
        );
      }

      // Change #5: Detect policy tier shift between preview and submit
      if (
        expectedRefundAmountMinor !== undefined &&
        Number(expectedRefundAmountMinor) !== Number(preview.refundable_amount_minor)
      ) {
        orderCancellationsTotal.inc({ outcome: 'rejected_policy_changed' });
        throw new AppError(
          'POLICY_CHANGED',
          409,
          'Refund policy tier changed since preview; please confirm with updated amount',
          { preview },
        );
      }

      // Change #7: ADMIN cancellations store explicit reason 'ADMIN'
      const effectiveReason = user.role === 'ADMIN' ? 'ADMIN' : reason || 'CUSTOMER_REQUESTED';
      const nowDate = now instanceof Date ? now : new Date(now);

      // 4a. Unpaid states: PENDING (nothing held) & HELD (release holds atomically in one tx)
      if (order.status === 'PENDING' || order.status === 'HELD') {
        const wasHeld = order.status === 'HELD';
        if (wasHeld) {
          await reservationsService.releaseOrderReservations(order.id, tx);
        }

        const updatedOrder = await ordersRepository.updateStatusGuarded(
          order.id,
          [order.status],
          'CANCELLED',
          {
            cancelledAt: nowDate,
            cancellationReason: effectiveReason,
            cancellationTier: preview.tier,
          },
          tx,
        );

        await sagaRepository.upsertCancellationSaga(
          {
            orderId: order.id,
            state: 'CANCELLED',
            step: 3,
            context: {
              requestId: cancelRequestId,
              origin_request_id: cancelRequestId,
              cancellation: {
                startedAt: nowDate.toISOString(),
                cancelledByUserId: user.id,
                cancelledByRole: user.role,
                reason: effectiveReason,
                tier: preview.tier,
                refund_percentage: 0,
                refundable_amount_minor: 0,
                payment_id: null,
                reservations_released: true,
              },
            },
          },
          tx,
        );

        await outboxRepository.createEvent(
          {
            aggregateId: order.id,
            eventType: 'order.cancelled',
            payload: {
              orderId: order.id,
              userId: order.user_id,
              reason: effectiveReason,
              tier: preview.tier,
              refundPercentage: 0,
              refundableAmountMinor: 0,
              paymentId: null,
              origin_request_id: cancelRequestId,
            },
          },
          tx,
        );

        ordersTotal.inc({ status: 'cancelled' });
        orderCancellationsTotal.inc({
          outcome: wasHeld ? 'cancelled_held' : 'cancelled_pending',
        });

        let recordedAdminAudit = false;
        if (user.role === 'ADMIN') {
          await auditService.recordAction(
            {
              actor: user,
              action: 'ORDER_CANCEL',
              entity: 'ORDER',
              entityId: updatedOrder.id,
              beforeState: {
                status: order.status,
                cancellation_reason: order.cancellation_reason || null,
              },
              afterState: {
                status: updatedOrder.status,
                cancellation_reason: updatedOrder.cancellation_reason,
                cancellation_tier: updatedOrder.cancellation_tier,
              },
              reason: reason || 'ADMIN',
              requestId: cancelRequestId,
              details: { refundable_amount_minor: 0 },
            },
            tx,
          );
          recordedAdminAudit = true;
        }

        return {
          mode: 'DONE',
          recordedAdminAudit,
          httpStatus: 200,
          body: {
            order_id: updatedOrder.id,
            status: updatedOrder.status,
            cancellation_tier: updatedOrder.cancellation_tier,
            cancellation_reason: updatedOrder.cancellation_reason,
            cancelled_at: updatedOrder.cancelled_at,
            refundable_amount_minor: 0,
            refund_percentage: 0,
            refund: null,
          },
        };
      }

      // 4b. CONFIRMED order: freeze policy & move order + saga into forward-only CANCELLING phase
      const paidPayment = payments.find((p) =>
        ['SUCCESS', 'PARTIALLY_REFUNDED'].includes(p.status),
      );
      const existingSaga = await sagaRepository.findByOrderIdForUpdate(order.id, tx);

      const updatedOrder = await ordersRepository.updateStatusGuarded(
        order.id,
        ['CONFIRMED'],
        'CANCELLING',
        {
          cancellationReason: effectiveReason,
          cancellationTier: preview.tier,
        },
        tx,
      );

      if (!updatedOrder) {
        throw new AppError('NOT_CANCELLABLE', 409, 'Order status changed concurrently');
      }

      const frozenContext = {
        ...(existingSaga?.context || {}),
        requestId: cancelRequestId,
        origin_request_id: cancelRequestId,
        cancellation: {
          startedAt: nowDate.toISOString(),
          cancelledByUserId: user.id,
          cancelledByRole: user.role,
          reason: effectiveReason,
          tier: preview.tier,
          refund_percentage: preview.refund_percentage,
          refundable_amount_minor: preview.refundable_amount_minor,
          payment_id: paidPayment?.id || null,
          refund_idempotency_key: `order_cancel_${order.id}`,
          reservations_released: false,
        },
      };

      await sagaRepository.upsertCancellationSaga(
        {
          orderId: order.id,
          state: 'CANCELLING',
          step: 1,
          context: frozenContext,
        },
        tx,
      );

      let recordedAdminAudit = false;
      if (user.role === 'ADMIN') {
        await auditService.recordAction(
          {
            actor: user,
            action: 'ORDER_CANCEL',
            entity: 'ORDER',
            entityId: updatedOrder.id,
            beforeState: {
              status: order.status,
              cancellation_reason: order.cancellation_reason || null,
            },
            afterState: {
              status: updatedOrder.status,
              cancellation_reason: updatedOrder.cancellation_reason,
              cancellation_tier: updatedOrder.cancellation_tier,
            },
            reason: reason || 'ADMIN',
            requestId: cancelRequestId,
            details: {
              refundable_amount_minor: preview.refundable_amount_minor,
              refund_percentage: preview.refund_percentage,
            },
          },
          tx,
        );
        recordedAdminAudit = true;
      }

      return { mode: 'DRIVE_FORWARD', orderId: order.id, recordedAdminAudit };
    });

    if (phase1.recordedAdminAudit) {
      adminModerationActionsTotal.inc({ action: 'ORDER_CANCEL', outcome: 'success' });
    }

    if (phase1.mode === 'DONE') {
      return { httpStatus: phase1.httpStatus, body: phase1.body };
    }

    return this.driveCancellationForward(phase1.orderId);
  },

  /**
   * Executes steps 1 -> 2 -> 3 of forward-only CONFIRMED order cancellation.
   * Safe to invoke from executeCancel, saga recovery, or retryPendingRefunds.
   */
  async driveCancellationForward(orderId) {
    const { paymentsService } = await import('../payments/service.js');

    const snapshot = await withTx(async (tx) => {
      const order = await ordersRepository.findByIdForUpdate(orderId, tx);
      const saga = await sagaRepository.findByOrderIdForUpdate(orderId, tx);
      return { order, saga };
    });

    const { order, saga } = snapshot;
    if (!order || !saga) {
      throw new AppError('ORDER_NOT_FOUND', 404, 'Order or saga not found');
    }

    if (order.status === 'CANCELLED') {
      const refunds = await paymentsService.getRefundsByOrderId(order.id);
      const refundRow = refunds[0] || null;
      const cancelMeta = saga.context?.cancellation || {};
      return {
        httpStatus: 200,
        body: {
          order_id: order.id,
          status: order.status,
          cancellation_tier: order.cancellation_tier || cancelMeta.tier || null,
          cancellation_reason: order.cancellation_reason || cancelMeta.reason || null,
          cancelled_at: order.cancelled_at,
          refundable_amount_minor: Number(cancelMeta.refundable_amount_minor || 0),
          refund_percentage: Number(cancelMeta.refund_percentage || 0),
          refund: refundRow
            ? {
                id: refundRow.id,
                status: refundRow.status,
                amount_minor: Number(refundRow.amount_minor),
                provider_reference: refundRow.provider_reference,
                reason: refundRow.reason,
              }
            : null,
        },
      };
    }

    const cancelMeta = saga.context?.cancellation || {};
    const originReqId = saga.context?.origin_request_id || saga.context?.requestId || getRequestId();

    // Step 1 -> Step 2: Release reservations (idempotent, guarded)
    if (saga.step < 2 || !cancelMeta.reservations_released) {
      await withTx(async (tx) => {
        await reservationsService.releaseOrderReservations(order.id, tx);
        const updatedContext = {
          ...(saga.context || {}),
          cancellation: {
            ...cancelMeta,
            reservations_released: true,
          },
        };
        await sagaRepository.updateState(
          saga.id,
          { state: 'CANCELLING', step: 2, context: updatedContext },
          tx,
        );
      });

      triggerFailureHook('after_cancel_release', { sagaId: saga.id, orderId: order.id });
    }

    // Step 2 -> Step 3: Execute refund if policy yields refundable_amount_minor > 0
    let refundRow = null;
    if (Number(cancelMeta.refundable_amount_minor || 0) > 0 && cancelMeta.payment_id) {
      const refundResult = await paymentsService.issueRefund({
        paymentId: cancelMeta.payment_id,
        amountMinor: Number(cancelMeta.refundable_amount_minor),
        reason: cancelMeta.reason || 'CUSTOMER_REQUESTED',
        idempotencyKey: cancelMeta.refund_idempotency_key || `order_cancel_${order.id}`,
        originRequestId: originReqId,
        throwOnFailure: false,
      });

      refundRow = refundResult.refund;

      // Transient PENDING or permanent FAILED refund keeps order in CANCELLING (Change #4)
      if (refundResult.status !== 'SUCCEEDED') {
        const refreshedOrder = await ordersRepository.findById(order.id);
        return {
          httpStatus: 202,
          body: {
            order_id: refreshedOrder.id,
            status: refreshedOrder.status,
            cancellation_tier: refreshedOrder.cancellation_tier || cancelMeta.tier || null,
            cancellation_reason: refreshedOrder.cancellation_reason || cancelMeta.reason || null,
            cancelled_at: refreshedOrder.cancelled_at,
            refundable_amount_minor: Number(cancelMeta.refundable_amount_minor),
            refund_percentage: Number(cancelMeta.refund_percentage || 0),
            refund: refundRow
              ? {
                  id: refundRow.id,
                  status: refundRow.status,
                  amount_minor: Number(refundRow.amount_minor),
                  provider_reference: refundRow.provider_reference,
                  reason: refundRow.reason,
                  attempts: refundRow.attempts,
                  last_error: refundRow.last_error,
                }
              : null,
          },
        };
      }
    }

    // Step 3: Refund succeeded (or 0% tier) -> finalize CANCELLED + emit order.cancelled
    const finalOrder = await withTx(async (tx) => {
      const cancelledAt = cancelMeta.startedAt ? new Date(cancelMeta.startedAt) : new Date();
      const updated = await ordersRepository.updateStatusGuarded(
        order.id,
        ['CANCELLING'],
        'CANCELLED',
        {
          cancelledAt,
          cancellationReason: cancelMeta.reason || 'CUSTOMER_REQUESTED',
          cancellationTier: cancelMeta.tier || null,
        },
        tx,
      );

      await sagaRepository.updateState(
        saga.id,
        { state: 'CANCELLED', step: 3 },
        tx,
      );

      if (updated) {
        await outboxRepository.createEvent(
          {
            aggregateId: order.id,
            eventType: 'order.cancelled',
            payload: {
              orderId: order.id,
              userId: order.user_id,
              reason: cancelMeta.reason || 'CUSTOMER_REQUESTED',
              tier: cancelMeta.tier || null,
              refundPercentage: Number(cancelMeta.refund_percentage || 0),
              refundableAmountMinor: Number(cancelMeta.refundable_amount_minor || 0),
              paymentId: cancelMeta.payment_id || null,
              refundId: refundRow?.id || null,
              origin_request_id: originReqId,
            },
          },
          tx,
        );

        ordersTotal.inc({ status: 'cancelled' });
        if (cancelMeta.cancelledByRole === 'ADMIN') {
          orderCancellationsTotal.inc({ outcome: 'cancelled_admin' });
        } else if (Number(cancelMeta.refund_percentage) === 100) {
          orderCancellationsTotal.inc({ outcome: 'cancelled_confirmed_full' });
        } else if (Number(cancelMeta.refund_percentage) > 0) {
          orderCancellationsTotal.inc({ outcome: 'cancelled_confirmed_partial' });
        } else {
          orderCancellationsTotal.inc({ outcome: 'cancelled_confirmed_zero' });
        }
      }

      return updated || (await ordersRepository.findById(order.id, tx));
    });

    return {
      httpStatus: 200,
      body: {
        order_id: finalOrder.id,
        status: finalOrder.status,
        cancellation_tier: finalOrder.cancellation_tier,
        cancellation_reason: finalOrder.cancellation_reason,
        cancelled_at: finalOrder.cancelled_at,
        refundable_amount_minor: Number(cancelMeta.refundable_amount_minor || 0),
        refund_percentage: Number(cancelMeta.refund_percentage || 0),
        refund: refundRow
          ? {
              id: refundRow.id,
              status: refundRow.status,
              amount_minor: Number(refundRow.amount_minor),
              provider_reference: refundRow.provider_reference,
              reason: refundRow.reason,
            }
          : null,
      },
    };
  },

  // ------------------ Saga Recovery (Changes #1, #2, #5) ------------------

  /**
   * Recovers non-terminal sagas updated before threshold.
   * Claims and processes each stale saga with FOR UPDATE SKIP LOCKED so concurrent
   * recovery passes partition work without self-locking during external provider calls.
   */
  async recoverSagas({ olderThanSeconds = env.SAGA_STALE_SECONDS } = {}) {
    const results = [];

    // 1. Atomically claim a batch of stale unsettled sagas by bumping updated_at = now()
    //    using FOR UPDATE SKIP LOCKED, returning their pre-claim state and order info.
    const claimedSagas = await withTx(async (tx) => {
      const stale = await sagaRepository.findStaleUnsettledSagas(olderThanSeconds, 20, tx);
      for (const s of stale) {
        // Touch updated_at inside the lock transaction so a concurrent recoverSagas()
        // either skips the locked row (while tx is open) or sees updated_at = now() after commit.
        await tx.query('UPDATE saga_instances SET updated_at = now() WHERE id = $1;', [s.id]);
      }
      return stale;
    });

    for (const saga of claimedSagas) {
      const originRequestId = saga.context?.origin_request_id || saga.context?.requestId || null;
      await runWithRequestContext(
        { requestId: saga.context?.requestId || null, originRequestId },
        async () => {
          try {
            // Rule 1: AWAITING_PAYMENT (Change #1)
            if (saga.state === 'AWAITING_PAYMENT') {
              const holdExpiry = new Date(saga.hold_expires_at).getTime();
              // If hold still active, ignore it (customer still paying)
              if (holdExpiry > Date.now()) {
                results.push({ sagaId: saga.id, orderId: saga.order_id, action: 'ignored_active_hold' });
                return;
              }

              // Hold expired: fail safe, release leftover holds, return order to PENDING, set saga FAILED
              await reservationsService.releaseOrderReservations(saga.order_id);
              await ordersRepository.updateStatusGuarded(saga.order_id, ['HELD'], 'PENDING');
              await sagaRepository.updateState(saga.id, { state: 'FAILED', step: 0 });
              sagaOutcomesTotal.inc({ outcome: 'recovery' });
              results.push({
                sagaId: saga.id,
                orderId: saga.order_id,
                action: 'expired_awaiting_payment_recovered',
              });
              return;
            }

            // Rule 2: Interrupted during pre-payment holding phase (Fail safe: compensate)
            if (
              ['STARTED', 'HOLDING_PROPERTY', 'HOLDING_SERVICES', 'COMPENSATING'].includes(saga.state)
            ) {
              await reservationsService.releaseOrderReservations(saga.order_id);
              await ordersRepository.updateStatusGuarded(saga.order_id, ['HELD'], 'PENDING');
              await sagaRepository.updateState(saga.id, { state: 'FAILED', step: 0 });
              sagaOutcomesTotal.inc({ outcome: 'recovery' });
              results.push({
                sagaId: saga.id,
                orderId: saga.order_id,
                action: 'holding_phase_compensated',
              });
              return;
            }

            // Rule 3: PAYING (Change #5: delegate to payment reconciler)
            if (saga.state === 'PAYING') {
              const { paymentsRepository } = await import('../payments/repository.js');
              const { paymentsService } = await import('../payments/service.js');
              const payments = await paymentsRepository.findByOrderId(saga.order_id);
              const activePayment = payments.find(
                (p) => p.status === 'PROCESSING' || p.status === 'PENDING',
              );
              if (activePayment) {
                await paymentsService.reconcilePayment(activePayment.id);
                sagaOutcomesTotal.inc({ outcome: 'recovery' });
                results.push({ sagaId: saga.id, orderId: saga.order_id, action: 'paying_reconciled' });
              } else {
                results.push({
                  sagaId: saga.id,
                  orderId: saga.order_id,
                  action: 'no_active_payment_to_reconcile',
                });
              }
              return;
            }

            // Rule 4: CONFIRMING (crashed after payment capture before confirmation)
            if (saga.state === 'CONFIRMING') {
              const { paymentsRepository } = await import('../payments/repository.js');
              const { paymentsService } = await import('../payments/service.js');
              const payments = await paymentsRepository.findByOrderId(saga.order_id);
              const payment = payments.find(
                (p) => p.status === 'SUCCESS' || p.status === 'PROCESSING',
              );

              let confirmOk = true;
              try {
                await reservationsService.confirmOrderReservations(saga.order_id);
              } catch {
                confirmOk = false;
              }

              if (confirmOk) {
                const updated = await ordersRepository.updateStatusGuarded(saga.order_id, ['HELD'], 'CONFIRMED');
                if (updated) ordersTotal.inc({ status: 'confirmed' });
                await sagaRepository.updateState(saga.id, { state: 'COMPLETED', step: 4 });
                sagaOutcomesTotal.inc({ outcome: 'recovery' });
                results.push({
                  sagaId: saga.id,
                  orderId: saga.order_id,
                  action: 'confirming_completed',
                });
              } else {
                // Confirm failed: refund customer (BR-05)
                await reservationsService.releaseOrderReservations(saga.order_id);
                const updated = await ordersRepository.updateStatusGuarded(saga.order_id, ['HELD'], 'FAILED');
                if (updated) ordersTotal.inc({ status: 'failed' });
                await sagaRepository.updateState(saga.id, { state: 'REFUNDING', step: 4 });
                if (payment) {
                  await paymentsService.triggerRefund(payment);
                }
                await sagaRepository.updateState(saga.id, { state: 'FAILED', step: 0 });
                sagaOutcomesTotal.inc({ outcome: 'recovery' });
                results.push({
                  sagaId: saga.id,
                  orderId: saga.order_id,
                  action: 'confirming_failed_refunded',
                });
              }
              return;
            }

            // Rule 5: REFUNDING (Change #2: always continue forward)
            if (saga.state === 'REFUNDING') {
              const { paymentsRepository } = await import('../payments/repository.js');
              const { paymentsService } = await import('../payments/service.js');
              const payments = await paymentsRepository.findByOrderId(saga.order_id);
              const payment = payments.find((p) => p.status === 'SUCCESS');
              if (payment) {
                await paymentsService.triggerRefund(payment);
              }
              const updated = await ordersRepository.updateStatusGuarded(saga.order_id, ['HELD'], 'FAILED');
              if (updated) ordersTotal.inc({ status: 'failed' });
              await sagaRepository.updateState(saga.id, { state: 'FAILED', step: 0 });
              sagaOutcomesTotal.inc({ outcome: 'recovery' });
              results.push({ sagaId: saga.id, orderId: saga.order_id, action: 'refunding_completed' });
              return;
            }

            // Rule 6: CANCELLING (Step 14A: forward-only cancellation resume)
            if (saga.state === 'CANCELLING') {
              const res = await this.driveCancellationForward(saga.order_id);
              sagaOutcomesTotal.inc({ outcome: 'recovery' });
              results.push({
                sagaId: saga.id,
                orderId: saga.order_id,
                action:
                  res.body?.status === 'CANCELLED'
                    ? 'cancelling_completed'
                    : 'cancelling_refund_pending_or_failed',
              });
              return;
            }
          } catch (recoveryErr) {
            logger.error(
              { sagaId: saga.id, err: recoveryErr.message },
              'Saga recovery error on instance',
            );
            results.push({ sagaId: saga.id, orderId: saga.order_id, error: recoveryErr.message });
          }
        },
      );
    }

    return results;
  },
};
