import { db } from '../../infrastructure/postgres.js';

export const ordersRepository = {
  /**
   * Insert an order and all its order items within a single database transaction.
   * Parameterized SQL only.
   */
  async createOrderWithItems(
    {
      userId,
      status,
      totalAmountMinor,
      currency,
      during,
      guestCount,
      eventId = null,
      packageId = null,
      items,
    },
    client = db,
  ) {
    const orderSql = `
      INSERT INTO orders (
        user_id,
        status,
        total_amount_minor,
        currency,
        during,
        guest_count,
        event_id,
        package_id
      )
      VALUES ($1, $2, $3, $4, $5::tstzrange, $6, $7, $8)
      RETURNING *;
    `;

    const orderRes = await client.query(orderSql, [
      userId,
      status,
      totalAmountMinor,
      currency,
      during,
      guestCount,
      eventId,
      packageId,
    ]);
    const order = orderRes.rows[0];

    const insertedItems = [];
    for (const item of items) {
      const itemSql = `
        INSERT INTO order_items (
          order_id,
          resource_type,
          resource_id,
          quantity,
          unit_price_minor,
          currency,
          title,
          slot,
          pricing_unit
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *;
      `;
      const itemRes = await client.query(itemSql, [
        order.id,
        item.resource_type,
        item.resource_id,
        item.quantity,
        item.unit_price_minor,
        item.currency,
        item.title,
        item.slot || null,
        item.pricing_unit,
      ]);
      insertedItems.push(itemRes.rows[0]);
    }

    return {
      ...order,
      items: insertedItems,
    };
  },

  /**
   * Find an order by its primary key ID.
   */
  async findById(id, client = db) {
    const res = await client.query('SELECT * FROM orders WHERE id = $1;', [id]);
    return res.rows[0] || null;
  },

  /**
   * Find an order by its primary key ID and lock the row for update.
   */
  async findByIdForUpdate(id, client = db) {
    const res = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE;', [id]);
    return res.rows[0] || null;
  },

  /**
   * Find all items belonging to an order, ordered deterministically
   * (PROPERTY first, then SERVICE).
   */
  async findItemsByOrderId(orderId, client = db) {
    const sql = `
      SELECT *
      FROM order_items
      WHERE order_id = $1
      ORDER BY resource_type ASC, created_at ASC, id ASC;
    `;
    const res = await client.query(sql, [orderId]);
    return res.rows;
  },

  /**
   * Guarded update of order status.
   * fromStatus can be a string or array of allowed current statuses.
   * Returns updated row if transition succeeded from fromStatus; null otherwise.
   */
  async updateStatusGuarded(
    id,
    fromStatus,
    toStatus,
    { holdExpiresAt = null, cancelledAt = null, cancellationReason = null, cancellationTier = null } = {},
    client = db,
  ) {
    const fromStatuses = Array.isArray(fromStatus) ? fromStatus : [fromStatus];
    const sql = `
      UPDATE orders
      SET status = $1,
          hold_expires_at = COALESCE($2, hold_expires_at),
          cancelled_at = COALESCE($3, cancelled_at),
          cancellation_reason = COALESCE($4, cancellation_reason),
          cancellation_tier = COALESCE($5, cancellation_tier),
          updated_at = now()
      WHERE id = $6 AND status = ANY($7)
      RETURNING *;
    `;
    const res = await client.query(sql, [
      toStatus,
      holdExpiresAt,
      cancelledAt,
      cancellationReason,
      cancellationTier,
      id,
      fromStatuses,
    ]);
    return res.rows[0] || null;
  },

  /**
   * Delete an order by ID (cascades to order_items and reservations).
   */
  async deleteById(id, client = db) {
    await client.query('DELETE FROM orders WHERE id = $1;', [id]);
  },

  /**
   * List orders paginated, newest first, with optional user/status/date filters.
   */
  async listOrders(
    { userId = null, status = null, from = null, to = null, limit = 20, offset = 0 } = {},
    client = db,
  ) {
    const whereClauses = [];
    const params = [];

    if (userId) {
      params.push(userId);
      whereClauses.push(`user_id = $${params.length}`);
    }
    if (status) {
      params.push(status);
      whereClauses.push(`status = $${params.length}`);
    }
    if (from) {
      params.push(from);
      whereClauses.push(`created_at >= $${params.length}`);
    }
    if (to) {
      params.push(to);
      whereClauses.push(`created_at <= $${params.length}`);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const countSql = `SELECT count(*)::int as total FROM orders ${whereSql};`;
    const countRes = await client.query(countSql, params);
    const total = countRes.rows[0]?.total || 0;

    params.push(limit);
    const limitParam = `$${params.length}`;
    params.push(offset);
    const offsetParam = `$${params.length}`;

    const listSql = `
      SELECT *
      FROM orders
      ${whereSql}
      ORDER BY created_at DESC, id DESC
      LIMIT ${limitParam} OFFSET ${offsetParam};
    `;
    const listRes = await client.query(listSql, params);
    return {
      orders: listRes.rows,
      total,
    };
  },

  /**
   * Look up a single order item with its parent order row locked for update
   * so concurrent review creation checks order status and end time safely.
   */
  async findOrderItemWithOrderForReview(orderItemId, client = db) {
    const res = await client.query(
      `SELECT oi.id,
              oi.order_id,
              oi.resource_type,
              oi.resource_id,
              oi.title,
              o.user_id AS order_user_id,
              o.status AS order_status,
              upper(o.during) AS booking_ends_at
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE oi.id = $1
       FOR UPDATE OF o`,
      [orderItemId],
    );
    return res.rows[0] || null;
  },

  async listOrdersByResourceOwner(
    { resourceType, resourceIds, status = null, limit = 20, offset = 0 },
    client = db,
  ) {
    if (!Array.isArray(resourceIds) || resourceIds.length === 0) {
      return { orders: [], total: 0, itemsByOrderId: new Map() };
    }

    const clauses = [
      `EXISTS (
        SELECT 1 FROM order_items oi
        WHERE oi.order_id = o.id
          AND oi.resource_type = $1
          AND oi.resource_id = ANY($2::uuid[])
      )`,
    ];
    const params = [resourceType, resourceIds];

    if (status) {
      params.push(status);
      clauses.push(`o.status = $${params.length}`);
    }

    const whereSql = clauses.join(' AND ');
    const countRes = await client.query(
      `SELECT count(*)::int AS total FROM orders o WHERE ${whereSql}`,
      params,
    );
    const total = countRes.rows[0]?.total || 0;

    params.push(limit);
    const limitParam = `$${params.length}`;
    params.push(offset);
    const offsetParam = `$${params.length}`;

    const ordersRes = await client.query(
      `SELECT o.*
       FROM orders o
       WHERE ${whereSql}
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params,
    );

    const orders = ordersRes.rows;
    if (orders.length === 0) {
      return { orders: [], total, itemsByOrderId: new Map() };
    }

    const orderIds = orders.map((o) => o.id);
    const itemsRes = await client.query(
      `SELECT *
       FROM order_items
       WHERE order_id = ANY($1::uuid[])
         AND resource_type = $2
         AND resource_id = ANY($3::uuid[])
       ORDER BY created_at ASC, id ASC`,
      [orderIds, resourceType, resourceIds],
    );

    const itemsByOrderId = new Map();
    for (const o of orders) {
      itemsByOrderId.set(o.id, []);
    }
    for (const item of itemsRes.rows) {
      itemsByOrderId.get(item.order_id).push(item);
    }

    return { orders, total, itemsByOrderId };
  },

  async getOwnerOrderStats({ resourceType, resourceIds }, client = db) {
    if (!Array.isArray(resourceIds) || resourceIds.length === 0) {
      return {
        confirmed_bookings: 0,
        upcoming_bookings: 0,
        pending_bookings: 0,
        cancelled_bookings: 0,
        revenue_minor: 0,
        currency: 'INR',
      };
    }

    const res = await client.query(
      `SELECT
         count(DISTINCT o.id) FILTER (WHERE o.status = 'CONFIRMED')::int AS confirmed_bookings,
         count(DISTINCT o.id) FILTER (WHERE o.status = 'CONFIRMED' AND upper(o.during) > now())::int AS upcoming_bookings,
         count(DISTINCT o.id) FILTER (WHERE o.status IN ('PENDING', 'HELD', 'PAYMENT_PENDING'))::int AS pending_bookings,
         count(DISTINCT o.id) FILTER (WHERE o.status IN ('CANCELLED', 'CANCELLING'))::int AS cancelled_bookings,
         COALESCE(SUM(oi.unit_price_minor::bigint * oi.quantity::bigint) FILTER (WHERE o.status = 'CONFIRMED'), 0)::bigint AS revenue_minor,
         COALESCE(MAX(oi.currency) FILTER (WHERE o.status = 'CONFIRMED'), MAX(oi.currency), 'INR') AS currency
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE oi.resource_type = $1
         AND oi.resource_id = ANY($2::uuid[])`,
      [resourceType, resourceIds],
    );

    const row = res.rows[0] || {};
    return {
      confirmed_bookings: Number(row.confirmed_bookings || 0),
      upcoming_bookings: Number(row.upcoming_bookings || 0),
      pending_bookings: Number(row.pending_bookings || 0),
      cancelled_bookings: Number(row.cancelled_bookings || 0),
      revenue_minor: Number(row.revenue_minor || 0),
      currency: row.currency || 'INR',
    };
  },
};
