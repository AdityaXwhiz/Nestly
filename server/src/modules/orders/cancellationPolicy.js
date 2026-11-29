import { env } from '../../config/env.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Extracts the booking start Date from a PostgreSQL tstzrange string or object.
 */
export function parseOrderStartDate(during) {
  if (!during) return null;

  if (typeof during === 'object' && during.start) {
    const dt = new Date(during.start);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  const raw = String(during).trim();
  // PostgreSQL tstzrange format: ["2026-12-01 00:00:00+00","2026-12-05 00:00:00+00")
  const stripped = raw.replace(/^[\[()]/, '');
  const commaIdx = stripped.indexOf(',');
  if (commaIdx === -1) return null;

  const lowerToken = stripped.slice(0, commaIdx).replace(/^"|"$/g, '').trim();
  if (!lowerToken || lowerToken === '-infinity') return null;

  const parsed = new Date(lowerToken);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Evaluates Nestly's D-1 time-based cancellation & refund policy.
 *
 * Assumptions (documented in README.md):
 * - Customer refunds are measured strictly against booking start = lower(orders.during).
 * - Platform bears payment-provider processing fees; refund amounts are integer minor units rounded DOWN.
 * - ADMIN cancellations refund 100% prior to booking start regardless of tier and record reason 'ADMIN'.
 */
export function evaluateCancellationPolicy({
  order,
  userRole = 'CUSTOMER',
  tiers = env.CANCELLATION_POLICY_TIERS,
  now = new Date(),
}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const startDate = parseOrderStartDate(order.during);
  const startMs = startDate ? startDate.getTime() : null;

  const baseMeta = {
    order_id: order.id,
    order_status: order.status,
    currency: order.currency,
    order_total_minor: Number(order.total_amount_minor),
    booking_starts_at: startDate ? startDate.toISOString() : null,
    evaluated_at: nowDate.toISOString(),
  };

  if (order.status === 'CANCELLED') {
    return {
      ...baseMeta,
      cancellable: false,
      reason_code: 'ALREADY_CANCELLED',
      tier: order.cancellation_tier || null,
      refund_percentage: 0,
      refundable_amount_minor: 0,
    };
  }

  if (order.status === 'CANCELLING') {
    return {
      ...baseMeta,
      cancellable: false,
      reason_code: 'CANCELLATION_IN_PROGRESS',
      tier: order.cancellation_tier || null,
      refund_percentage: 0,
      refundable_amount_minor: 0,
    };
  }

  if (order.status === 'FAILED' || order.status === 'DRAFT') {
    return {
      ...baseMeta,
      cancellable: false,
      reason_code: 'NOT_CANCELLABLE',
      tier: null,
      refund_percentage: 0,
      refundable_amount_minor: 0,
    };
  }

  if (startMs !== null && nowMs >= startMs) {
    return {
      ...baseMeta,
      cancellable: false,
      reason_code: 'PAST_START_TIME',
      tier: null,
      refund_percentage: 0,
      refundable_amount_minor: 0,
    };
  }

  if (order.status === 'PENDING' || order.status === 'HELD') {
    return {
      ...baseMeta,
      cancellable: true,
      reason_code: null,
      tier: 'UNPAID',
      refund_percentage: 0,
      refundable_amount_minor: 0,
    };
  }

  // CONFIRMED order
  if (userRole === 'ADMIN') {
    return {
      ...baseMeta,
      cancellable: true,
      reason_code: null,
      tier: 'ADMIN',
      refund_percentage: 100,
      refundable_amount_minor: Number(order.total_amount_minor),
    };
  }

  const msBeforeStart = startMs !== null ? startMs - nowMs : Infinity;
  let matchedTier = tiers[tiers.length - 1];
  for (const t of tiers) {
    const thresholdMs = t.min_days_before_start * MS_PER_DAY;
    if (msBeforeStart >= thresholdMs) {
      matchedTier = t;
      break;
    }
  }

  const refundPercent = Number(matchedTier?.refund_percent ?? 0);
  // Change #6: exact integer arithmetic in minor units, always rounded DOWN
  const refundableMinor = Number(
    (BigInt(order.total_amount_minor) * BigInt(refundPercent)) / 100n,
  );

  const tierLabel =
    refundPercent === 100
      ? `FULL_${matchedTier.min_days_before_start}D`
      : refundPercent > 0
        ? `PARTIAL_${matchedTier.min_days_before_start}D`
        : 'NO_REFUND';

  return {
    ...baseMeta,
    cancellable: true,
    reason_code: null,
    tier: tierLabel,
    refund_percentage: refundPercent,
    refundable_amount_minor: refundableMinor,
  };
}
