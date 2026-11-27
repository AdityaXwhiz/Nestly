import { db } from '../../infrastructure/postgres.js';
import { env } from '../../config/env.js';

export const ALLOWED_PAYMENT_TRANSITIONS = Object.freeze({
  CREATED: ['PENDING', 'PROCESSING', 'FAILED'],
  PENDING: ['PROCESSING', 'FAILED'],
  PROCESSING: ['SUCCESS', 'FAILED'],
  SUCCESS: ['PARTIALLY_REFUNDED', 'REFUNDED'],
  PARTIALLY_REFUNDED: ['PARTIALLY_REFUNDED', 'REFUNDED'],
  FAILED: [],
  REFUNDED: [],
});

export const paymentsRepository = {
  // ------------------ Idempotency Keys ------------------
  async insertIdempotencyKey(
    { userId, operation, idempotencyKey, requestHash, status = 'IN_PROGRESS', responseReference = null, expiresAt },
    client = db,
  ) {
    const query = `
      INSERT INTO idempotency_keys (
        user_id, operation, idempotency_key, request_hash, status, response_reference, expires_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (user_id, operation, idempotency_key) DO NOTHING
      RETURNING *;
    `;
    const res = await client.query(query, [
      userId,
      operation,
      idempotencyKey,
      requestHash,
      status,
      responseReference,
      expiresAt,
    ]);
    return res.rows[0] || null;
  },

  async findIdempotencyKey({ userId, operation, idempotencyKey }, client = db) {
    const query = `
      SELECT *
      FROM idempotency_keys
      WHERE user_id = $1 AND operation = $2 AND idempotency_key = $3;
    `;
    const res = await client.query(query, [userId, operation, idempotencyKey]);
    return res.rows[0] || null;
  },

  async updateIdempotencyKey(
    { userId, operation, idempotencyKey, status, responseReference },
    client = db,
  ) {
    const query = `
      UPDATE idempotency_keys
      SET status = $1, response_reference = $2
      WHERE user_id = $3 AND operation = $4 AND idempotency_key = $5
      RETURNING *;
    `;
    const res = await client.query(query, [
      status,
      responseReference,
      userId,
      operation,
      idempotencyKey,
    ]);
    return res.rows[0] || null;
  },

  /**
   * Delete expired idempotency_keys rows (cleanup scheduler).
   * Uses idx_idempotency_keys_expires_at.
   */
  async deleteExpiredIdempotencyKeys(client = db) {
    const query = `
      DELETE FROM idempotency_keys
      WHERE expires_at <= now()
      RETURNING idempotency_key;
    `;
    const res = await client.query(query);
    return res.rowCount;
  },

  // ------------------ Payments ------------------
  async createPayment(
    { orderId, amountMinor, currency, status = 'CREATED', providerReference = null, originRequestId = null },
    client = db,
  ) {
    const query = `
      INSERT INTO payments (
        order_id, amount_minor, currency, status, provider_reference, origin_request_id
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *;
    `;
    const res = await client.query(query, [
      orderId,
      amountMinor,
      currency,
      status,
      providerReference,
      originRequestId,
    ]);
    return res.rows[0];
  },

  async findById(id, client = db) {
    const query = 'SELECT * FROM payments WHERE id = $1;';
    const res = await client.query(query, [id]);
    return res.rows[0] || null;
  },

  async findByIdForUpdate(id, client = db) {
    const query = 'SELECT * FROM payments WHERE id = $1 FOR UPDATE;';
    const res = await client.query(query, [id]);
    return res.rows[0] || null;
  },

  async findByOrderId(orderId, client = db) {
    const query = 'SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at DESC;';
    const res = await client.query(query, [orderId]);
    return res.rows;
  },

  async findByOrderIdForUpdate(orderId, client = db) {
    const query = 'SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at DESC FOR UPDATE;';
    const res = await client.query(query, [orderId]);
    return res.rows;
  },

  async findByProviderReference(providerReference, client = db) {
    const query = 'SELECT * FROM payments WHERE provider_reference = $1;';
    const res = await client.query(query, [providerReference]);
    return res.rows[0] || null;
  },

  /**
   * Guarded update of payment status enforcing ALLOWED_PAYMENT_TRANSITIONS.
   * fromStatuses: array or string of allowed current statuses.
   * If row was already modified or transition is not allowed, returns null (no-op).
   */
  async updateStatusGuarded(
    id,
    fromStatuses,
    toStatus,
    { providerReference = null } = {},
    client = db,
  ) {
    const requested = Array.isArray(fromStatuses) ? fromStatuses : [fromStatuses];
    const allowedFrom = requested.filter((from) =>
      ALLOWED_PAYMENT_TRANSITIONS[from]?.includes(toStatus),
    );
    if (allowedFrom.length === 0) {
      return null;
    }

    const query = `
      UPDATE payments
      SET status = $1,
          provider_reference = COALESCE($2, provider_reference),
          updated_at = now()
      WHERE id = $3 AND status = ANY($4)
      RETURNING *;
    `;
    const res = await client.query(query, [toStatus, providerReference, id, allowedFrom]);
    return res.rows[0] || null;
  },

  // ------------------ Refunds ------------------
  async insertRefund(
    { paymentId, amountMinor, reason, idempotencyKey, originRequestId = null },
    client = db,
  ) {
    const query = `
      INSERT INTO refunds (
        payment_id, amount_minor, reason, status, idempotency_key, origin_request_id
      )
      VALUES ($1, $2, $3, 'PENDING', $4, $5)
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING *;
    `;
    const res = await client.query(query, [
      paymentId,
      amountMinor,
      reason,
      idempotencyKey,
      originRequestId,
    ]);
    return res.rows[0] || null;
  },

  async findRefundById(id, client = db) {
    const res = await client.query('SELECT * FROM refunds WHERE id = $1;', [id]);
    return res.rows[0] || null;
  },

  async findRefundByIdForUpdate(id, client = db) {
    const res = await client.query('SELECT * FROM refunds WHERE id = $1 FOR UPDATE;', [id]);
    return res.rows[0] || null;
  },

  async requeueFailedRefundForRetry(refundId, client = db) {
    const query = `
      UPDATE refunds
      SET status = 'PENDING',
          last_error = NULL,
          updated_at = now()
      WHERE id = $1 AND status = 'FAILED'
      RETURNING *;
    `;
    const res = await client.query(query, [refundId]);
    return res.rows[0] || null;
  },

  async findRefundByIdempotencyKey(idempotencyKey, client = db) {
    const res = await client.query('SELECT * FROM refunds WHERE idempotency_key = $1;', [
      idempotencyKey,
    ]);
    return res.rows[0] || null;
  },

  async findRefundsByPaymentId(paymentId, client = db) {
    const res = await client.query(
      'SELECT * FROM refunds WHERE payment_id = $1 ORDER BY created_at DESC, id DESC;',
      [paymentId],
    );
    return res.rows;
  },

  async findRefundsByOrderId(orderId, client = db) {
    const query = `
      SELECT r.*
      FROM refunds r
      JOIN payments p ON p.id = r.payment_id
      WHERE p.order_id = $1
      ORDER BY r.created_at DESC, r.id DESC;
    `;
    const res = await client.query(query, [orderId]);
    return res.rows;
  },

  async sumSucceededRefundsByPaymentId(paymentId, client = db) {
    const query = `
      SELECT COALESCE(SUM(amount_minor), 0)::bigint AS sum_minor
      FROM refunds
      WHERE payment_id = $1 AND status = 'SUCCEEDED';
    `;
    const res = await client.query(query, [paymentId]);
    return res.rows[0]?.sum_minor ?? 0;
  },

  async markRefundSucceeded({ refundId, providerReference }, client = db) {
    const query = `
      UPDATE refunds
      SET status = 'SUCCEEDED',
          provider_reference = COALESCE($2, provider_reference),
          succeeded_at = COALESCE(succeeded_at, now()),
          attempts = attempts + 1,
          last_error = NULL,
          updated_at = now()
      WHERE id = $1 AND status = 'PENDING'
      RETURNING *;
    `;
    const res = await client.query(query, [refundId, providerReference]);
    return res.rows[0] || null;
  },

  async markRefundFailure(
    { refundId, errorMessage, permanent = false, maxAttempts = env.REFUND_MAX_ATTEMPTS },
    client = db,
  ) {
    const query = `
      UPDATE refunds
      SET attempts = attempts + 1,
          last_error = $2,
          status = CASE
            WHEN $3::boolean OR (attempts + 1) >= $4::int THEN 'FAILED'
            ELSE 'PENDING'
          END,
          updated_at = now()
      WHERE id = $1 AND status = 'PENDING'
      RETURNING *;
    `;
    const res = await client.query(query, [refundId, errorMessage, permanent, maxAttempts]);
    return res.rows[0] || null;
  },

  /**
   * Find pending refund rows (for retry scheduler) and legacy SUCCESS payments on FAILED orders missing a refund row.
   */
  async findPendingRefundRows(limit = 20, client = db) {
    const query = `
      SELECT r.*, p.order_id, p.amount_minor AS payment_amount_minor, p.currency, p.provider_reference AS charge_reference, o.status AS order_status
      FROM refunds r
      JOIN payments p ON p.id = r.payment_id
      JOIN orders o ON o.id = p.order_id
      WHERE r.status = 'PENDING'
      ORDER BY r.created_at ASC
      LIMIT $1;
    `;
    const res = await client.query(query, [limit]);
    return res.rows;
  },

  /**
   * Find payments in SUCCESS status whose order has FAILED and have no refund row yet.
   */
  async findPendingRefunds(client = db) {
    const query = `
      SELECT p.*
      FROM payments p
      JOIN orders o ON o.id = p.order_id
      WHERE p.status = 'SUCCESS'
        AND o.status = 'FAILED'
        AND NOT EXISTS (
          SELECT 1 FROM refunds r WHERE r.payment_id = p.id AND r.status IN ('PENDING', 'SUCCEEDED', 'FAILED')
        )
      ORDER BY p.created_at ASC;
    `;
    const res = await client.query(query);
    return res.rows;
  },

  /**
   * Find payments in CREATED or PENDING status older than a threshold (for resume).
   */
  async findStuckCreatedOrPending(olderThanSeconds, client = db) {
    const query = `
      SELECT *
      FROM payments
      WHERE status IN ('CREATED', 'PENDING')
        AND created_at <= now() - make_interval(secs => $1)
      ORDER BY created_at ASC;
    `;
    const res = await client.query(query, [olderThanSeconds]);
    return res.rows;
  },

  /**
   * Find payments stuck in PROCESSING status older than a threshold (for reconciliation).
   */
  async findStuckProcessing(olderThanSeconds, limit = 10, client = db) {
    const query = `
      SELECT *
      FROM payments
      WHERE status = 'PROCESSING'
        AND updated_at <= now() - make_interval(secs => $1)
      ORDER BY updated_at ASC
      LIMIT $2;
    `;
    const res = await client.query(query, [olderThanSeconds, limit]);
    return res.rows;
  },

  // ------------------ Payment Transactions ------------------
  async insertTransaction(
    { paymentId, providerEventId, type, amountMinor },
    client = db,
  ) {
    const query = `
      INSERT INTO payment_transactions (
        payment_id, provider_event_id, type, amount_minor
      )
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (provider_event_id) DO NOTHING
      RETURNING *;
    `;
    const res = await client.query(query, [paymentId, providerEventId, type, amountMinor]);
    return res.rows[0] || null;
  },

  async deleteById(id, client = db) {
    await client.query('DELETE FROM payments WHERE id = $1;', [id]);
  },
};
