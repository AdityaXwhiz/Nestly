import { notificationsRepository } from './repository.js';
import { ordersService } from '../orders/service.js';
import { paymentsService } from '../payments/service.js';
import { propertiesService } from '../properties/service.js';
import { servicesService } from '../services/service.js';
import { usersService } from '../users/service.js';
import { withTx } from '../../infrastructure/postgres.js';
import { realtimeBroker } from '../../infrastructure/realtime.js';
import { env } from '../../config/env.js';
import { logger } from '../../middleware/requestLogger.js';
import { AppError } from '../../errors/AppError.js';

/**
 * Fake mailer that logs structured email deliveries and records send count for tests.
 */
export const fakeMailer = {
  sentMessages: [],

  reset() {
    this.sentMessages = [];
  },

  async send(notification) {
    logger.info(
      {
        notificationId: notification.id,
        userId: notification.user_id,
        eventId: notification.event_id,
        eventType: notification.event_type,
      },
      'FakeMailer: sent notification email',
    );
    this.sentMessages.push({
      notificationId: notification.id,
      userId: notification.user_id,
      eventId: notification.event_id,
      eventType: notification.event_type,
      payload: notification.payload,
      sentAt: new Date().toISOString(),
    });
    return { delivered: true };
  },
};

// Test hook for simulating crash after DB insert and before mailer send (Change #1)
let notificationAfterInsertHook = null;

export function setNotificationAfterInsertHook(fn) {
  if (process.env.NODE_ENV === 'test') {
    notificationAfterInsertHook = fn;
  }
}

export function clearNotificationAfterInsertHook() {
  notificationAfterInsertHook = null;
}

const SUPPORTED_NOTIFICATION_EVENTS = new Set([
  'order.confirmed',
  'order.cancelled',
  'payment.failed',
  'payment.refund_required',
  'payment.refunded',
  'review.created',
]);

export const notificationsService = {
  /**
   * Resolve recipients and deliver notifications for a domain event.
   * Change #1: Does NOT use processed_events.
   * 1. Inserts notification rows with ON CONFLICT (user_id, event_id, event_type) DO NOTHING.
   * 2. Sends every row still PENDING via fakeMailer and marks it SENT.
   * Change #2: Uses service methods only (no direct cross-module table queries).
   * Change #6: Unknown event types or missing entities are logged and acked, never thrown.
   */
  async processEvent(envelope) {
    const { eventId, eventType, aggregateId, payload = {} } = envelope;

    if (!SUPPORTED_NOTIFICATION_EVENTS.has(eventType)) {
      logger.warn(
        { eventId, eventType, aggregateId },
        'Notification worker: unknown or unsupported eventType; skipping and acking',
      );
      return { status: 'ignored_unknown_event', sentCount: 0 };
    }

    const recipients = new Map(); // userId -> notification payload

    if (eventType === 'order.confirmed' || eventType === 'order.cancelled') {
      const orderId = payload.orderId || aggregateId;
      const order = await ordersService.findOrderInternal(orderId);
      if (!order) {
        logger.warn(
          { eventId, eventType, orderId },
          'Notification worker: order not found; logging and acking',
        );
        return { status: 'ignored_missing_entity', sentCount: 0 };
      }

      const isCancelled = eventType === 'order.cancelled';
      const cancelMeta = isCancelled
        ? {
            cancellationReason: payload.reason || order.cancellation_reason || 'CUSTOMER',
            cancellationTier: payload.tier || order.cancellation_tier || null,
            refundableAmountMinor: payload.refundableAmountMinor ?? null,
            refundPercentage: payload.refundPercentage ?? null,
          }
        : {};

      // 1. Customer notification
      recipients.set(order.user_id, {
        orderId: order.id,
        recipientRole: 'CUSTOMER',
        totalAmountMinor: order.total_amount_minor,
        currency: order.currency,
        during: order.during,
        ...(isCancelled
          ? {
              ...cancelMeta,
              message: `Order ${order.id} has been cancelled (${cancelMeta.cancellationTier || 'policy applied'}).`,
            }
          : {}),
      });

      // 2. Host & Service Provider notifications
      for (const item of order.items || []) {
        if (item.resource_type === 'PROPERTY') {
          const property = await propertiesService.findPropertyInternal(item.resource_id);
          if (property?.host_id) {
            recipients.set(property.host_id, {
              orderId: order.id,
              orderItemId: item.id,
              recipientRole: 'HOST',
              resourceType: 'PROPERTY',
              resourceId: property.id,
              title: item.title,
              during: order.during,
              ...(isCancelled
                ? {
                    cancellationReason: cancelMeta.cancellationReason,
                    message: `Order ${order.id} for property "${item.title}" has been cancelled.`,
                  }
                : {}),
            });
          }
        } else if (item.resource_type === 'SERVICE') {
          const providerUserId = await servicesService.resolveServiceOwnerUserId(item.resource_id);
          if (providerUserId) {
            recipients.set(providerUserId, {
              orderId: order.id,
              orderItemId: item.id,
              recipientRole: 'PROVIDER',
              resourceType: 'SERVICE',
              resourceId: item.resource_id,
              title: item.title,
              quantity: item.quantity,
              slot: item.slot,
              during: order.during,
              ...(isCancelled
                ? {
                    cancellationReason: cancelMeta.cancellationReason,
                    message: `Order ${order.id} booking for service "${item.title}" has been cancelled.`,
                  }
                : {}),
            });
          }
        }
      }
    } else if (
      eventType === 'payment.failed' ||
      eventType === 'payment.refund_required' ||
      eventType === 'payment.refunded'
    ) {
      const paymentId = payload.paymentId || aggregateId;
      const payment = await paymentsService.findPaymentInternal(paymentId);
      const orderId = payload.orderId || payment?.order_id;
      const order = orderId ? await ordersService.findOrderInternal(orderId) : null;

      if (!order) {
        logger.warn(
          { eventId, eventType, paymentId, orderId },
          'Notification worker: order/payment not found; logging and acking',
        );
        return { status: 'ignored_missing_entity', sentCount: 0 };
      }

      const currency = payment?.currency || payload.currency || order.currency;
      const amountMinor = payload.refundAmountMinor ?? payment?.amount_minor ?? payload.amountMinor;
      let extraPayload = {};

      if (eventType === 'payment.refunded') {
        const reason = payload.reason || null;
        const isConfirmationFailure = reason === 'CONFIRMATION_FAILED';
        extraPayload = {
          refundId: payload.refundId || null,
          refundAmountMinor: amountMinor,
          refundedTotalMinor: payload.refundedTotalMinor ?? null,
          reason,
          message: isConfirmationFailure
            ? `Your payment of ${amountMinor} ${currency} for order ${order.id} has been refunded because confirmation failed.`
            : `Your cancellation refund of ${amountMinor} ${currency} for order ${order.id} has been processed.`,
        };
      }

      recipients.set(order.user_id, {
        orderId: order.id,
        paymentId: payment?.id || paymentId,
        recipientRole: 'CUSTOMER',
        amountMinor: payment?.amount_minor || payload.amountMinor,
        currency,
        ...extraPayload,
      });
    } else if (eventType === 'review.created') {
      const resourceType = payload.resourceType;
      const resourceId = payload.resourceId;
      let ownerUserId = null;
      let recipientRole = null;

      if (resourceType === 'PROPERTY' && resourceId) {
        const property = await propertiesService.findPropertyInternal(resourceId);
        ownerUserId = property?.host_id || null;
        recipientRole = 'HOST';
      } else if (resourceType === 'SERVICE' && resourceId) {
        ownerUserId = await servicesService.resolveServiceOwnerUserId(resourceId);
        recipientRole = 'PROVIDER';
      }

      if (!ownerUserId) {
        logger.warn(
          { eventId, eventType, resourceType, resourceId },
          'Notification worker: listing owner not found for review; logging and acking',
        );
        return { status: 'ignored_missing_entity', sentCount: 0 };
      }

      const reviewerFirstName = payload.reviewerFirstName || 'Verified Guest';
      recipients.set(ownerUserId, {
        reviewId: payload.reviewId || aggregateId,
        resourceType,
        resourceId,
        resourceTitle: payload.resourceTitle || 'Listing',
        rating: payload.rating,
        reviewerFirstName,
        recipientRole,
        message: `${reviewerFirstName} left a ${payload.rating}-star review for "${payload.resourceTitle || 'your listing'}".`,
      });
    }

    // Step 1: Insert PENDING rows with ON CONFLICT (user_id, event_id, event_type) DO NOTHING
    for (const [userId, notifPayload] of recipients.entries()) {
      const user = await usersService.findUserInternal(userId);
      if (!user) {
        logger.warn({ eventId, userId }, 'Notification worker: recipient user missing; skipping user');
        continue;
      }

      await notificationsRepository.insertPending({
        userId,
        eventId,
        eventType,
        payload: notifPayload,
      });
    }

    // Test hook: simulate crash right after inserting PENDING rows, before sending
    if (process.env.NODE_ENV === 'test' && notificationAfterInsertHook) {
      notificationAfterInsertHook(envelope);
    }

    // Step 2: Send every row still PENDING for this event and mark it SENT
    const sentRows = await withTx(async (tx) => {
      const pendingRows = await notificationsRepository.findPendingByEvent(eventId, eventType, tx);
      const delivered = [];

      for (const row of pendingRows) {
        await fakeMailer.send(row);
        const updated = await notificationsRepository.markSent(row.id, tx);
        if (updated) {
          delivered.push(updated);
        }
      }

      return delivered;
    });

    for (const sent of sentRows) {
      const unreadCount = await notificationsRepository.countUnreadByUser(sent.user_id).catch(() => null);
      realtimeBroker
        .publishUserEvent(sent.user_id, 'notification.new', {
          notification: { ...sent, is_read: Boolean(sent.read_at) },
          unread_count: unreadCount,
        })
        .catch(() => {});
    }

    return { status: 'processed', sentCount: sentRows.length };
  },

  /**
   * Synchronously record an in-app notification (e.g. direct message received) and push via SSE.
   */
  async recordInAppNotification({ userId, eventId, eventType, payload = {} }) {
    const inserted = await notificationsRepository.insertSent({
      userId,
      eventId,
      eventType,
      payload,
    });
    if (!inserted) return null;

    const unreadCount = await notificationsRepository.countUnreadByUser(userId).catch(() => null);
    realtimeBroker
      .publishUserEvent(userId, 'notification.new', {
        notification: { ...inserted, is_read: false },
        unread_count: unreadCount,
      })
      .catch(() => {});

    return inserted;
  },

  /**
   * Scheduler job (Change #1):
   * Retries notifications stuck in PENDING for over olderThanMinutes.
   */
  async retryPendingNotifications({
    olderThanMinutes = env.NOTIFICATION_RETRY_MINUTES,
    limit = 50,
  } = {}) {
    return withTx(async (tx) => {
      const staleRows = await notificationsRepository.findStalePending(olderThanMinutes, limit, tx);
      let sentCount = 0;

      for (const row of staleRows) {
        await fakeMailer.send(row);
        const updated = await notificationsRepository.markSent(row.id, tx);
        if (updated) {
          sentCount += 1;
        }
      }

      return { checkedCount: staleRows.length, sentCount };
    });
  },

  async listByEventId(eventId) {
    return notificationsRepository.findByEventId(eventId);
  },

  async listByUserId(userId) {
    return notificationsRepository.findByUserId(userId);
  },

  async listMyNotifications(query = {}, user) {
    const page = Number(query.page || 1);
    const limit = Math.min(Number(query.limit || 20), 50);
    const offset = (page - 1) * limit;
    const unreadOnly = query.unread_only === true || query.unread_only === 'true';

    const { notifications, total, unreadCount } = await notificationsRepository.listPaginatedByUser(
      user.id,
      { unreadOnly, limit, offset },
    );

    return {
      notifications: notifications.map((n) => ({
        ...n,
        is_read: Boolean(n.read_at),
      })),
      unread_count: unreadCount,
      pagination: {
        page,
        limit,
        total,
        has_more: offset + notifications.length < total,
      },
    };
  },

  async markAsRead(id, user) {
    const existing = await notificationsRepository.findById(id);
    if (!existing) {
      throw new AppError('NOTIFICATION_NOT_FOUND', 404, 'Notification not found');
    }
    if (existing.user_id !== user.id) {
      throw new AppError('FORBIDDEN', 403, 'You cannot modify another user notification');
    }

    const updated = await notificationsRepository.markRead(id, user.id);
    const unreadCount = await notificationsRepository.countUnreadByUser(user.id);

    return {
      notification: {
        ...updated,
        is_read: Boolean(updated.read_at),
      },
      unread_count: unreadCount,
    };
  },

  async markAllAsRead(user) {
    const markedCount = await notificationsRepository.markAllRead(user.id);
    return {
      marked_count: markedCount,
      unread_count: 0,
    };
  },
};
