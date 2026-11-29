import { db } from '../../infrastructure/postgres.js';

export const reservationsRepository = {
  /**
   * Insert a HELD reservation row inside a transaction.
   */
  async insertHeld(
    {
      orderItemId,
      resourceType,
      resourceId,
      during,
      holdExpiresAt,
      isExclusive,
      quantity,
      slot,
    },
    client = db,
  ) {
    const query = `
      INSERT INTO reservations (
        order_item_id, resource_type, resource_id, during,
        status, hold_expires_at, is_exclusive, quantity, slot
      )
      VALUES ($1, $2, $3, $4::tstzrange, 'HELD', $5, $6, $7, $8)
      RETURNING id, order_item_id, resource_type, resource_id, during,
                status, hold_expires_at, is_exclusive, quantity, slot, created_at
    `;
    const result = await client.query(query, [
      orderItemId,
      resourceType,
      resourceId,
      during,
      holdExpiresAt,
      isExclusive,
      quantity || 1,
      slot || null,
    ]);
    return result.rows[0];
  },

  /**
   * Guarded transition to CONFIRMED.
   * Only succeeds if status is HELD/PAYMENT_PENDING and hold has not expired.
   */
  async confirm(reservationId, client = db) {
    const query = `
      UPDATE reservations
      SET status = 'CONFIRMED'
      WHERE id = $1
        AND status IN ('HELD', 'PAYMENT_PENDING')
        AND hold_expires_at > now()
      RETURNING id, order_item_id, resource_type, resource_id, during,
                status, hold_expires_at, is_exclusive, quantity, slot, created_at
    `;
    const result = await client.query(query, [reservationId]);
    return result.rows[0] || null;
  },

  /**
   * Guarded transition to CANCELLED.
   * Returns the row ONLY if status was previously active, ensuring exactly-once release.
   */
  async release(reservationId, client = db) {
    const query = `
      UPDATE reservations
      SET status = 'CANCELLED'
      WHERE id = $1
        AND status IN ('HELD', 'PAYMENT_PENDING', 'CONFIRMED')
      RETURNING id, order_item_id, resource_type, resource_id, during,
                status, is_exclusive, quantity, slot
    `;
    const result = await client.query(query, [reservationId]);
    return result.rows[0] || null;
  },

  /**
   * Expire stale HELD reservations for a given resource.
   * Returns the expired rows so capacity can be restored for capacity-based services.
   */
  async expireStaleHolds(resourceId, client = db) {
    const query = `
      UPDATE reservations
      SET status = 'EXPIRED'
      WHERE resource_id = $1
        AND status = 'HELD'
        AND hold_expires_at <= now()
      RETURNING id, resource_type, resource_id, is_exclusive, quantity, slot
    `;
    const result = await client.query(query, [resourceId]);
    return result.rows;
  },

  /**
   * Hold sweeper batch query (Change #5):
   * Uses the partial index reservations_hold_sweep (WHERE status = 'HELD' AND hold_expires_at <= now())
   * in batches (LIMIT $1) with FOR UPDATE SKIP LOCKED and guarded status = 'HELD' check,
   * guaranteeing that if lazy expiry and the sweeper race on the same row,
   * exactly ONE updates the row and receives it in RETURNING.
   */
  async expireStaleHoldsBatch(batchSize = 200, client = db) {
    const query = `
      WITH to_expire AS (
        SELECT id
        FROM reservations
        WHERE status = 'HELD'
          AND hold_expires_at <= now()
        ORDER BY hold_expires_at ASC
        LIMIT $1
        FOR UPDATE SKIP LOCKED
      )
      UPDATE reservations r
      SET status = 'EXPIRED'
      FROM to_expire
      WHERE r.id = to_expire.id
        AND r.status = 'HELD'
      RETURNING r.id, r.order_item_id, r.resource_type, r.resource_id, r.during,
                r.status, r.hold_expires_at, r.is_exclusive, r.quantity, r.slot;
    `;
    const result = await client.query(query, [batchSize]);
    return result.rows;
  },

  /**
   * Check if a property has host-blocked intervals (is_available = false) in availability table.
   */
  async checkPropertyBlocked(propertyId, during, client = db) {
    const query = `
      SELECT 1 FROM availability
      WHERE resource_type = 'PROPERTY'
        AND resource_id = $1
        AND is_available = false
        AND tstzrange(slot_start, slot_end, '[)') && $2::tstzrange
      LIMIT 1
    `;
    const result = await client.query(query, [propertyId, during]);
    return result.rowCount > 0;
  },

  /**
   * Atomic conditional capacity reservation.
   * Inserts row if absent (seeding capacity from services table) or updates existing.
   * Returns empty array if capacity would be exceeded.
   */
  async incrementCapacity(serviceId, slot, quantity, client = db) {
    // 1. Create the (service_id, slot) service_capacity row on first use (Change #3)
    // Seeding base capacity from services table with 0 initial reserved count
    await client.query(
      `
      INSERT INTO service_capacity (service_id, slot, capacity, reserved)
      SELECT id, $2, capacity, 0
      FROM services
      WHERE id = $1
      ON CONFLICT (service_id, slot) DO NOTHING;
      `,
      [serviceId, slot],
    );

    // 2. Run existing conditional UPDATE to increment reserved count atomically
    const query = `
      UPDATE service_capacity
      SET reserved = reserved + $3,
          updated_at = now()
      WHERE service_id = $1
        AND slot = $2
        AND (reserved + $3) <= capacity
      RETURNING id, service_id, slot, capacity, reserved;
    `;
    const result = await client.query(query, [serviceId, slot, quantity]);
    return result.rows[0] || null;
  },

  /**
   * Decrements reserved capacity, strictly relying on check_reserved_capacity constraint.
   */
  async decrementCapacity(serviceId, slot, quantity, client = db) {
    const query = `
      UPDATE service_capacity
      SET reserved = reserved - $3,
          updated_at = now()
      WHERE service_id = $1
        AND slot = $2
      RETURNING id, service_id, slot, capacity, reserved
    `;
    const result = await client.query(query, [serviceId, slot, quantity]);
    return result.rows[0] || null;
  },

  async findById(id, client = db) {
    const query = `
      SELECT id, order_item_id, resource_type, resource_id, during,
             status, hold_expires_at, is_exclusive, quantity, slot, created_at
      FROM reservations
      WHERE id = $1
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findServiceSlotCapacity(serviceId, slot, client = db) {
    const query = `
      SELECT id, service_id, slot, capacity, reserved
      FROM service_capacity
      WHERE service_id = $1 AND slot = $2
    `;
    const result = await client.query(query, [serviceId, slot]);
    return result.rows[0] || null;
  },

  /**
   * Find an active reservation for an order item (idempotency check).
   */
  async findActiveByOrderItemId(orderItemId, client = db) {
    const query = `
      SELECT id, order_item_id, resource_type, resource_id, during,
             status, hold_expires_at, is_exclusive, quantity, slot, created_at
      FROM reservations
      WHERE order_item_id = $1
        AND status IN ('HELD', 'PAYMENT_PENDING', 'CONFIRMED')
      LIMIT 1;
    `;
    const result = await client.query(query, [orderItemId]);
    return result.rows[0] || null;
  },

  /**
   * Find all reservations linked to order items of an order.
   */
  async findByOrderId(orderId, client = db) {
    const query = `
      SELECT r.id, r.order_item_id, r.resource_type, r.resource_id, r.during,
             r.status, r.hold_expires_at, r.is_exclusive, r.quantity, r.slot, r.created_at
      FROM reservations r
      JOIN order_items oi ON oi.id = r.order_item_id
      WHERE oi.order_id = $1
      ORDER BY r.created_at ASC;
    `;
    const result = await client.query(query, [orderId]);
    return result.rows;
  },

  async listActivePropertyWindow(propertyId, from, to, client = db) {
    const query = `
      SELECT r.id,
             r.order_item_id,
             oi.order_id,
             lower(r.during) AS start,
             upper(r.during) AS end,
             r.status,
             r.hold_expires_at
      FROM reservations r
      LEFT JOIN order_items oi ON oi.id = r.order_item_id
      WHERE r.resource_type = 'PROPERTY'
        AND r.resource_id = $1
        AND (
          r.status = 'CONFIRMED'
          OR (r.status IN ('HELD', 'PAYMENT_PENDING') AND r.hold_expires_at > now())
        )
        AND r.during && tstzrange($2, $3, '[)')
      ORDER BY lower(r.during) ASC
    `;
    const result = await client.query(query, [propertyId, from, to]);
    return result.rows;
  },

  async hasOverlappingPropertyReservation(propertyId, from, to, client = db) {
    const query = `
      SELECT 1
      FROM reservations
      WHERE resource_type = 'PROPERTY'
        AND resource_id = $1
        AND (
          status = 'CONFIRMED'
          OR (status IN ('HELD', 'PAYMENT_PENDING') AND hold_expires_at > now())
        )
        AND during && tstzrange($2, $3, '[)')
      LIMIT 1
    `;
    const result = await client.query(query, [propertyId, from, to]);
    return result.rows.length > 0;
  },

  /**
   * Batch lookup of PROPERTY IDs that have an active (unexpired HELD/PAYMENT_PENDING or CONFIRMED)
   * reservation overlapping [fromIso, toIso). Used by POST /properties/availability-check.
   */
  async listOverlappingReservedPropertyIds(propertyIds, fromIso, toIso, client = db) {
    if (!propertyIds || propertyIds.length === 0) return [];
    const query = `
      SELECT DISTINCT resource_id AS property_id
      FROM reservations
      WHERE resource_type = 'PROPERTY'
        AND resource_id = ANY($1::uuid[])
        AND (
          status = 'CONFIRMED'
          OR (status IN ('HELD', 'PAYMENT_PENDING') AND hold_expires_at > now())
        )
        AND during && tstzrange($2, $3, '[)')
    `;
    const result = await client.query(query, [propertyIds, fromIso, toIso]);
    return result.rows.map((r) => r.property_id);
  },

  /**
   * Batch lookup of active exclusive SERVICE reservations overlapping [fromIso, toIso).
   * Excludes expired HELD rows automatically via hold_expires_at > now().
   */
  async listActiveExclusiveServiceReservationsWindow(serviceIds, fromIso, toIso, client = db) {
    if (!serviceIds || serviceIds.length === 0) return [];
    const query = `
      SELECT resource_id AS service_id,
             lower(during) AS start,
             upper(during) AS end,
             status
      FROM reservations
      WHERE resource_type = 'SERVICE'
        AND is_exclusive = true
        AND resource_id = ANY($1::uuid[])
        AND (
          status = 'CONFIRMED'
          OR (status IN ('HELD', 'PAYMENT_PENDING') AND hold_expires_at > now())
        )
        AND during && tstzrange($2, $3, '[)')
      ORDER BY lower(during) ASC
    `;
    const result = await client.query(query, [serviceIds, fromIso, toIso]);
    return result.rows;
  },

  /**
   * Authoritative active reserved quantities per (service_id, slot) for capacity services.
   * Excludes expired HELD reservations even before the sweeper runs.
   */
  async listActiveCapacityUsageByServiceAndSlots(serviceIds, fromDate, toDate, client = db) {
    if (!serviceIds || serviceIds.length === 0) return [];
    const query = `
      SELECT resource_id AS service_id,
             slot,
             COALESCE(SUM(quantity), 0)::int AS active_reserved
      FROM reservations
      WHERE resource_type = 'SERVICE'
        AND is_exclusive = false
        AND resource_id = ANY($1::uuid[])
        AND slot IS NOT NULL
        AND slot >= $2
        AND slot <= $3
        AND (
          status = 'CONFIRMED'
          OR (status IN ('HELD', 'PAYMENT_PENDING') AND hold_expires_at > now())
        )
      GROUP BY resource_id, slot
    `;
    const result = await client.query(query, [serviceIds, fromDate, toDate]);
    return result.rows;
  },

  /**
   * Batch lookup of service_capacity rows in [fromDate, toDate] (for per-slot capacity overrides).
   */
  async listServiceCapacityRowsInRange(serviceIds, fromDate, toDate, client = db) {
    if (!serviceIds || serviceIds.length === 0) return [];
    const query = `
      SELECT service_id, slot, capacity, reserved
      FROM service_capacity
      WHERE service_id = ANY($1::uuid[])
        AND slot >= $2
        AND slot <= $3
    `;
    const result = await client.query(query, [serviceIds, fromDate, toDate]);
    return result.rows;
  },
};
