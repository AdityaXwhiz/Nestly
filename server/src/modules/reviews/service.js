import { reviewsRepository } from './repository.js';
import { ordersService } from '../orders/service.js';
import { propertiesService } from '../properties/service.js';
import { servicesService } from '../services/service.js';
import { usersService } from '../users/service.js';
import { auditService } from '../admin/auditService.js';
import { outboxRepository } from '../outbox/repository.js';
import { withTx } from '../../infrastructure/postgres.js';
import { AppError } from '../../errors/AppError.js';
import { getRequestId } from '../../middleware/requestLogger.js';
import {
  reviewsTotal,
  adminModerationActionsTotal,
} from '../../infrastructure/metrics/index.js';

export const REVIEW_EDIT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

let nowProvider = () => new Date();

export function setReviewClock(fn) {
  nowProvider = typeof fn === 'function' ? fn : () => new Date();
}

export function resetReviewClock() {
  nowProvider = () => new Date();
}

/**
 * Strip ASCII C0/C1 control characters (preserving tabs and newlines),
 * normalize CRLF -> LF, and trim whitespace. Does not HTML-escape so the
 * UI remains responsible for output escaping without double-encoding.
 */
export function sanitizeReviewComment(raw) {
  if (raw === undefined || raw === null) return null;
  const normalized = String(raw)
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
    .trim();
  return normalized.length > 0 ? normalized : null;
}

function toPublicReview(row, reviewerFirstName = 'Verified Guest') {
  return {
    id: row.id,
    resource_type: row.resource_type,
    resource_id: row.resource_id,
    rating: Number(row.rating),
    comment: row.comment ?? null,
    reviewer_first_name: reviewerFirstName,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toOwnerReviewSummary(row) {
  const createdMs = new Date(row.created_at).getTime();
  return {
    id: row.id,
    order_item_id: row.order_item_id,
    resource_type: row.resource_type,
    resource_id: row.resource_id,
    rating: Number(row.rating),
    comment: row.comment ?? null,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
    editable_until: new Date(createdMs + REVIEW_EDIT_WINDOW_MS).toISOString(),
  };
}

function getListingAdapter(resourceType) {
  if (resourceType === 'PROPERTY') {
    return {
      getListing: (id) => propertiesService.getPropertyById(id),
      applyRatingDelta: (id, delta, client) => propertiesService.applyRatingDelta(id, delta, client),
      invalidateCaches: (id) => propertiesService.invalidatePropertyCaches(id),
    };
  }
  if (resourceType === 'SERVICE') {
    return {
      getListing: (id) => servicesService.getServiceById(id),
      applyRatingDelta: (id, delta, client) => servicesService.applyRatingDelta(id, delta, client),
      invalidateCaches: (id) => servicesService.invalidateServiceCaches(id),
    };
  }
  throw new AppError('INVALID_RESOURCE_TYPE', 400, 'Unsupported review resource type');
}

export const reviewsService = {
  /**
   * Create a review for a completed, confirmed order item (one per order_item_id).
   */
  async createReview({ order_item_id, rating, comment }, user) {
    if (!user || user.role !== 'CUSTOMER') {
      throw new AppError('FORBIDDEN', 403, 'Only customers can submit reviews');
    }

    const sanitizedComment = sanitizeReviewComment(comment);

    try {
      const txResult = await withTx(async (tx) => {
        const item = await ordersService.getOrderItemForReview(order_item_id, tx);
        if (!item) {
          throw new AppError('ORDER_ITEM_NOT_FOUND', 404, 'Order item not found');
        }

        if (item.order_user_id !== user.id) {
          throw new AppError('FORBIDDEN', 403, 'You can only review your own bookings');
        }

        if (item.order_status !== 'CONFIRMED') {
          throw new AppError(
            'ORDER_NOT_CONFIRMED',
            409,
            'Only confirmed bookings can be reviewed',
          );
        }

        const now = nowProvider();
        const endsAt = new Date(item.booking_ends_at);
        if (Number.isNaN(endsAt.getTime()) || endsAt.getTime() > now.getTime()) {
          throw new AppError(
            'BOOKING_NOT_COMPLETED',
            409,
            'You can submit a review only after the booking end date has passed',
          );
        }

        const existing = await reviewsRepository.findByOrderItemId(order_item_id, tx);
        if (existing) {
          throw new AppError(
            'DUPLICATE_REVIEW',
            409,
            'A review has already been submitted for this order item',
          );
        }

        const created = await reviewsRepository.createReview(
          {
            userId: user.id,
            orderId: item.order_id,
            orderItemId: item.id,
            resourceType: item.resource_type,
            resourceId: item.resource_id,
            rating,
            comment: sanitizedComment,
          },
          tx,
        );

        const adapter = getListingAdapter(item.resource_type);
        const updatedListing = await adapter.applyRatingDelta(
          item.resource_id,
          { sumDelta: rating, countDelta: 1 },
          tx,
        );

        const namesMap = await usersService.getReviewerFirstNamesMap([user.id], tx);
        const reviewerFirstName = namesMap.get(user.id) || 'Verified Guest';

        await outboxRepository.createEvent(
          {
            aggregateId: created.id,
            eventType: 'review.created',
            payload: {
              reviewId: created.id,
              resourceType: item.resource_type,
              resourceId: item.resource_id,
              resourceTitle: item.title,
              rating: Number(created.rating),
              reviewerFirstName,
              createdAt: created.created_at,
            },
          },
          tx,
        );

        return {
          adapter,
          resourceId: item.resource_id,
          review: toPublicReview(created, reviewerFirstName),
          ownerReview: toOwnerReviewSummary(created),
          ratingSummary: {
            rating_sum: updatedListing.rating_sum,
            rating_count: updatedListing.rating_count,
            rating_avg: updatedListing.rating_avg,
          },
        };
      });

      await txResult.adapter.invalidateCaches(txResult.resourceId);
      reviewsTotal.inc({ action: 'created', outcome: 'success' });

      return {
        review: txResult.review,
        owner_review: txResult.ownerReview,
        rating_summary: txResult.ratingSummary,
      };
    } catch (err) {
      if (err?.code === '23505') {
        reviewsTotal.inc({ action: 'created', outcome: 'rejected' });
        throw new AppError(
          'DUPLICATE_REVIEW',
          409,
          'A review has already been submitted for this order item',
        );
      }
      reviewsTotal.inc({ action: 'created', outcome: 'rejected' });
      throw err;
    }
  },

  /**
   * Public paginated list of visible reviews for an active property or service.
   * Returns reviewer first name only; never exposes email, user_id, or order_id.
   */
  async listResourceReviews(resourceType, resourceId, { page = 1, limit = 20 } = {}) {
    const adapter = getListingAdapter(resourceType);
    const listing = await adapter.getListing(resourceId);

    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const offset = (safePage - 1) * safeLimit;

    const { rows, total } = await reviewsRepository.listVisibleByResource({
      resourceType,
      resourceId,
      limit: safeLimit,
      offset,
    });

    const userIds = rows.map((row) => row.user_id);
    const namesMap = await usersService.getReviewerFirstNamesMap(userIds);

    const reviews = rows.map((row) =>
      toPublicReview(row, namesMap.get(row.user_id) || 'Verified Guest'),
    );

    const ratingCount = Number(listing.rating_count ?? 0);
    const ratingSum = Number(listing.rating_sum ?? 0);
    const ratingAvg =
      listing.rating_avg !== undefined
        ? Number(listing.rating_avg)
        : ratingCount > 0
          ? Math.round((ratingSum / ratingCount) * 100) / 100
          : 0;

    return {
      reviews,
      summary: {
        rating_avg: ratingAvg,
        rating_count: ratingCount,
      },
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  },

  /**
   * Edit own visible review within 14 days of creation, updating aggregates atomically.
   */
  async updateReview(reviewId, { rating, comment }, user) {
    if (!user || user.role !== 'CUSTOMER') {
      throw new AppError('FORBIDDEN', 403, 'Only customers can edit their reviews');
    }

    const hasComment = comment !== undefined;
    const sanitizedComment = hasComment ? sanitizeReviewComment(comment) : null;

    try {
      const txResult = await withTx(async (tx) => {
        const existing = await reviewsRepository.findByIdForUpdate(reviewId, tx);
        if (!existing) {
          throw new AppError('REVIEW_NOT_FOUND', 404, 'Review not found');
        }

        if (existing.user_id !== user.id) {
          throw new AppError('FORBIDDEN', 403, 'You can only edit your own reviews');
        }

        if (existing.status !== 'VISIBLE') {
          throw new AppError('REVIEW_NOT_FOUND', 404, 'Review is no longer active');
        }

        const now = nowProvider();
        const createdMs = new Date(existing.created_at).getTime();
        if (now.getTime() - createdMs > REVIEW_EDIT_WINDOW_MS) {
          throw new AppError(
            'REVIEW_EDIT_WINDOW_EXPIRED',
            409,
            'Reviews can only be edited within 14 days of submission',
          );
        }

        const updated = await reviewsRepository.updateReview(
          reviewId,
          { rating, hasComment, comment: sanitizedComment },
          tx,
        );

        const nextRating = Number(updated.rating);
        const sumDelta = nextRating - Number(existing.rating);
        const adapter = getListingAdapter(existing.resource_type);

        let updatedListing = null;
        if (sumDelta !== 0) {
          updatedListing = await adapter.applyRatingDelta(
            existing.resource_id,
            { sumDelta, countDelta: 0 },
            tx,
          );
        }

        const namesMap = await usersService.getReviewerFirstNamesMap([user.id], tx);
        const reviewerFirstName = namesMap.get(user.id) || 'Verified Guest';

        return {
          adapter,
          resourceId: existing.resource_id,
          sumDelta,
          review: toPublicReview(updated, reviewerFirstName),
          ownerReview: toOwnerReviewSummary(updated),
          ratingSummary: updatedListing
            ? {
                rating_sum: updatedListing.rating_sum,
                rating_count: updatedListing.rating_count,
                rating_avg: updatedListing.rating_avg,
              }
            : null,
        };
      });

      if (txResult.sumDelta !== 0) {
        await txResult.adapter.invalidateCaches(txResult.resourceId);
      }
      reviewsTotal.inc({ action: 'updated', outcome: 'success' });

      return {
        review: txResult.review,
        owner_review: txResult.ownerReview,
        ...(txResult.ratingSummary ? { rating_summary: txResult.ratingSummary } : {}),
      };
    } catch (err) {
      reviewsTotal.inc({ action: 'updated', outcome: 'rejected' });
      throw err;
    }
  },

  /**
   * Delete own review (CUSTOMER -> DELETED) or hide any review (ADMIN -> HIDDEN + audit log).
   */
  async deleteOrHideReview(reviewId, { reason } = {}, actor) {
    if (!actor) {
      throw new AppError('UNAUTHORIZED', 401, 'Authentication required');
    }

    const isAdmin = actor.role === 'ADMIN';
    const actionLabel = isAdmin ? 'hidden' : 'deleted';

    try {
      const txResult = await withTx(async (tx) => {
        const existing = await reviewsRepository.findByIdForUpdate(reviewId, tx);
        if (!existing) {
          throw new AppError('REVIEW_NOT_FOUND', 404, 'Review not found');
        }

        if (!isAdmin && existing.user_id !== actor.id) {
          throw new AppError('FORBIDDEN', 403, 'You can only delete your own reviews');
        }

        if (existing.status !== 'VISIBLE') {
          throw new AppError('REVIEW_NOT_FOUND', 404, 'Review is already removed or hidden');
        }

        const adapter = getListingAdapter(existing.resource_type);
        let updated;

        if (isAdmin) {
          const resolvedReason =
            (reason && reason.trim()) || 'Hidden by administrator during moderation';
          updated = await reviewsRepository.hideByAdmin(
            reviewId,
            { adminId: actor.id, reason: resolvedReason },
            tx,
          );

          await auditService.recordAction(
            {
              actor,
              action: 'REVIEW_HIDE',
              entity: 'REVIEW',
              entityId: reviewId,
              beforeState: {
                status: existing.status,
                rating: existing.rating,
                resource_type: existing.resource_type,
                resource_id: existing.resource_id,
              },
              afterState: {
                status: updated.status,
                hidden_reason: updated.hidden_reason,
                hidden_by: updated.hidden_by,
              },
              reason: resolvedReason,
              requestId: getRequestId(),
            },
            tx,
          );
        } else {
          updated = await reviewsRepository.softDeleteByOwner(reviewId, tx);
        }

        const updatedListing = await adapter.applyRatingDelta(
          existing.resource_id,
          { sumDelta: -Number(existing.rating), countDelta: -1 },
          tx,
        );

        return {
          adapter,
          resourceId: existing.resource_id,
          updated,
          ratingSummary: {
            rating_sum: updatedListing.rating_sum,
            rating_count: updatedListing.rating_count,
            rating_avg: updatedListing.rating_avg,
          },
        };
      });

      await txResult.adapter.invalidateCaches(txResult.resourceId);
      reviewsTotal.inc({ action: actionLabel, outcome: 'success' });
      if (isAdmin) {
        adminModerationActionsTotal.inc({ action: 'REVIEW_HIDE', outcome: 'success' });
      }

      return {
        review: {
          id: txResult.updated.id,
          status: txResult.updated.status,
          ...(isAdmin && txResult.updated.hidden_reason
            ? { hidden_reason: txResult.updated.hidden_reason }
            : {}),
        },
        rating_summary: txResult.ratingSummary,
      };
    } catch (err) {
      reviewsTotal.inc({ action: actionLabel, outcome: 'rejected' });
      if (isAdmin) {
        adminModerationActionsTotal.inc({ action: 'REVIEW_HIDE', outcome: 'rejected' });
      }
      throw err;
    }
  },

  /**
   * Read owner review status across module boundaries for GET /orders/:id UI state.
   */
  async getOwnerReviewsByOrderItemIds(userId, orderItemIds) {
    const rows = await reviewsRepository.findByUserAndOrderItemIds(userId, orderItemIds);
    const map = new Map();
    for (const row of rows) {
      map.set(row.order_item_id, toOwnerReviewSummary(row));
    }
    return map;
  },

  /**
   * Paginated visible reviews across a set of resources owned by a host/provider.
   */
  async listVisibleReviewsForResources({
    resourceType,
    resourceIds,
    titleMap = new Map(),
    page = 1,
    limit = 20,
  }) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const offset = (safePage - 1) * safeLimit;

    if (!Array.isArray(resourceIds) || resourceIds.length === 0) {
      return {
        reviews: [],
        pagination: {
          page: safePage,
          limit: safeLimit,
          total: 0,
          totalPages: 1,
          has_more: false,
        },
      };
    }

    const { rows, total } = await reviewsRepository.listVisibleByResourceIds({
      resourceType,
      resourceIds,
      limit: safeLimit,
      offset,
    });

    const namesMap = await usersService.getReviewerFirstNamesMap(rows.map((r) => r.user_id));
    const reviews = rows.map((row) => ({
      ...toPublicReview(row, namesMap.get(row.user_id) || 'Verified Guest'),
      resource_title: titleMap.get(row.resource_id) || null,
    }));

    return {
      reviews,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
        has_more: offset + reviews.length < total,
      },
    };
  },
};
