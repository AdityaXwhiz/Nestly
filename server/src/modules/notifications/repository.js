import { db } from '../../infrastructure/postgres.js';

/**
 * Notifications repository: parameterized SQL only.
 * Owns the notifications table.
 */
export const notificationsRepository = {
  /**
   * Insert a PENDING notification with natural deduplication on (user_id, event_id, event_type).
   */
  async insertPending({ userId, eventId, eventType, payload = {} }, client = db) {
    const query = `
      INSERT INTO notifications (user_id, event_id, event_type, payload, status)
      VALUES ($1, $2, $3, $4::jsonb, 'PENDING')
      ON CONFLICT (user_id, event_id, event_type) DO NOTHING
      RETURNING *;
    `;
    const res = await client.query(query, [
      userId,
      eventId,
      eventType,
      JSON.stringify(payload),
    ]);
    return res.rows[0] || null;
  },

  /**
   * Insert an already-delivered in-app notification (used by synchronous features like messaging).
   */
  async insertSent({ userId, eventId, eventType, payload = {} }, client = db) {
    const query = `
      INSERT INTO notifications (user_id, event_id, event_type, payload, status, sent_at)
      VALUES ($1, $2, $3, $4::jsonb, 'SENT', now())
      ON CONFLICT (user_id, event_id, event_type) DO NOTHING
      RETURNING *;
    `;
    const res = await client.query(query, [
      userId,
      eventId,
      eventType,
      JSON.stringify(payload),
    ]);
    return res.rows[0] || null;
  },

  /**
   * Find and lock all PENDING notifications for a specific (event_id, event_type).
   * Uses FOR UPDATE SKIP LOCKED so concurrent duplicate deliveries never send the same row twice.
   */
  async findPendingByEvent(eventId, eventType, client = db) {
    const query = `
      SELECT *
      FROM notifications
      WHERE event_id = $1
        AND event_type = $2
        AND status = 'PENDING'
      ORDER BY created_at ASC, id ASC
      FOR UPDATE SKIP LOCKED;
    `;
    const res = await client.query(query, [eventId, eventType]);
    return res.rows;
  },

  /**
   * Guarded transition from PENDING to SENT.
   */
  async markSent(id, client = db) {
    const query = `
      UPDATE notifications
      SET status = 'SENT',
          sent_at = now()
      WHERE id = $1
        AND status = 'PENDING'
      RETURNING *;
    `;
    const res = await client.query(query, [id]);
    return res.rows[0] || null;
  },

  /**
   * Find notifications stuck in PENDING for longer than olderThanMinutes (for retry scheduler).
   * Uses the partial index idx_notifications_pending_created with FOR UPDATE SKIP LOCKED.
   */
  async findStalePending(olderThanMinutes, limit = 50, client = db) {
    const query = `
      SELECT *
      FROM notifications
      WHERE status = 'PENDING'
        AND created_at <= now() - make_interval(mins => $1)
      ORDER BY created_at ASC
      LIMIT $2
      FOR UPDATE SKIP LOCKED;
    `;
    const res = await client.query(query, [olderThanMinutes, limit]);
    return res.rows;
  },

  /**
   * Find all notifications for an event_id (for testing/inspection).
   */
  async findByEventId(eventId, client = db) {
    const query = `
      SELECT *
      FROM notifications
      WHERE event_id = $1
      ORDER BY created_at ASC;
    `;
    const res = await client.query(query, [eventId]);
    return res.rows;
  },

  /**
   * Find all notifications for a user_id.
   */
  async findByUserId(userId, client = db) {
    const query = `
      SELECT *
      FROM notifications
      WHERE user_id = $1
      ORDER BY created_at DESC;
    `;
    const res = await client.query(query, [userId]);
    return res.rows;
  },

  async findById(id, client = db) {
    const res = await client.query(
      `SELECT id, user_id, event_id, event_type, payload, status, read_at, sent_at, created_at
       FROM notifications
       WHERE id = $1`,
      [id],
    );
    return res.rows[0] || null;
  },

  async listPaginatedByUser(userId, { unreadOnly = false, limit = 20, offset = 0 } = {}, client = db) {
    const clauses = ['user_id = $1'];
    const params = [userId];
    if (unreadOnly) {
      clauses.push('read_at IS NULL');
    }
    const whereSql = clauses.join(' AND ');

    const [countRes, unreadRes] = await Promise.all([
      client.query(`SELECT count(*)::int AS total FROM notifications WHERE ${whereSql}`, params),
      client.query(`SELECT count(*)::int AS unread FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [userId]),
    ]);

    const total = countRes.rows[0]?.total || 0;
    const unreadCount = unreadRes.rows[0]?.unread || 0;

    params.push(limit);
    const limitParam = `$${params.length}`;
    params.push(offset);
    const offsetParam = `$${params.length}`;

    const rowsRes = await client.query(
      `SELECT id, user_id, event_id, event_type, payload, status, read_at, sent_at, created_at
       FROM notifications
       WHERE ${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params,
    );

    return {
      notifications: rowsRes.rows,
      total,
      unreadCount,
    };
  },

  async countUnreadByUser(userId, client = db) {
    const res = await client.query(
      `SELECT count(*)::int AS unread FROM notifications WHERE user_id = $1 AND read_at IS NULL`,
      [userId],
    );
    return res.rows[0]?.unread || 0;
  },

  async markRead(id, userId, client = db) {
    const res = await client.query(
      `UPDATE notifications
       SET read_at = COALESCE(read_at, now())
       WHERE id = $1 AND user_id = $2
       RETURNING id, user_id, event_id, event_type, payload, status, read_at, sent_at, created_at`,
      [id, userId],
    );
    return res.rows[0] || null;
  },

  async markAllRead(userId, client = db) {
    const res = await client.query(
      `UPDATE notifications
       SET read_at = now()
       WHERE user_id = $1 AND read_at IS NULL`,
      [userId],
    );
    return res.rowCount || 0;
  },
};
