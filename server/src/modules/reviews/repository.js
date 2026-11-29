import { db } from '../../infrastructure/postgres.js';

export const reviewsRepository = {
  async findById(id, client = db) {
    const res = await client.query(
      `SELECT id, user_id, order_id, order_item_id, resource_type, resource_id,
              rating, comment, status, hidden_reason, hidden_at, hidden_by,
              created_at, updated_at
       FROM reviews
       WHERE id = $1`,
      [id],
    );
    return res.rows[0] || null;
  },

  async findByIdForUpdate(id, client = db) {
    const res = await client.query(
      `SELECT id, user_id, order_id, order_item_id, resource_type, resource_id,
              rating, comment, status, hidden_reason, hidden_at, hidden_by,
              created_at, updated_at
       FROM reviews
       WHERE id = $1
       FOR UPDATE`,
      [id],
    );
    return res.rows[0] || null;
  },

  async findByOrderItemId(orderItemId, client = db) {
    const res = await client.query(
      `SELECT id, user_id, order_id, order_item_id, resource_type, resource_id,
              rating, comment, status, created_at, updated_at
       FROM reviews
       WHERE order_item_id = $1`,
      [orderItemId],
    );
    return res.rows[0] || null;
  },

  async findByUserAndOrderItemIds(userId, orderItemIds, client = db) {
    if (!Array.isArray(orderItemIds) || orderItemIds.length === 0) {
      return [];
    }
    const res = await client.query(
      `SELECT id, user_id, order_id, order_item_id, resource_type, resource_id,
              rating, comment, status, created_at, updated_at
       FROM reviews
       WHERE user_id = $1
         AND order_item_id = ANY($2::uuid[])`,
      [userId, orderItemIds],
    );
    return res.rows;
  },

  async createReview(
    { userId, orderId, orderItemId, resourceType, resourceId, rating, comment },
    client = db,
  ) {
    const res = await client.query(
      `INSERT INTO reviews (
         user_id, order_id, order_item_id, resource_type, resource_id, rating, comment, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'VISIBLE')
       RETURNING id, user_id, order_id, order_item_id, resource_type, resource_id,
                 rating, comment, status, created_at, updated_at`,
      [userId, orderId, orderItemId, resourceType, resourceId, rating, comment],
    );
    return res.rows[0];
  },

  async updateReview(id, { rating, hasComment, comment }, client = db) {
    const res = await client.query(
      `UPDATE reviews
       SET rating = COALESCE($2, rating),
           comment = CASE WHEN $3::boolean THEN $4 ELSE comment END,
           updated_at = now()
       WHERE id = $1
       RETURNING id, user_id, order_id, order_item_id, resource_type, resource_id,
                 rating, comment, status, created_at, updated_at`,
      [id, rating ?? null, Boolean(hasComment), comment ?? null],
    );
    return res.rows[0] || null;
  },

  async softDeleteByOwner(id, client = db) {
    const res = await client.query(
      `UPDATE reviews
       SET status = 'DELETED',
           updated_at = now()
       WHERE id = $1
       RETURNING id, user_id, order_id, order_item_id, resource_type, resource_id,
                 rating, comment, status, created_at, updated_at`,
      [id],
    );
    return res.rows[0] || null;
  },

  async hideByAdmin(id, { adminId, reason }, client = db) {
    const res = await client.query(
      `UPDATE reviews
       SET status = 'HIDDEN',
           hidden_reason = $2,
           hidden_at = now(),
           hidden_by = $3,
           updated_at = now()
       WHERE id = $1
       RETURNING id, user_id, order_id, order_item_id, resource_type, resource_id,
                 rating, comment, status, hidden_reason, hidden_at, hidden_by,
                 created_at, updated_at`,
      [id, reason, adminId],
    );
    return res.rows[0] || null;
  },

  async listVisibleByResource({ resourceType, resourceId, limit, offset }, client = db) {
    const listPromise = client.query(
      `SELECT id, user_id, resource_type, resource_id, rating, comment, created_at, updated_at
       FROM reviews
       WHERE resource_type = $1
         AND resource_id = $2
         AND status = 'VISIBLE'
       ORDER BY created_at DESC, id DESC
       LIMIT $3 OFFSET $4`,
      [resourceType, resourceId, limit, offset],
    );

    const countPromise = client.query(
      `SELECT COUNT(*)::int AS total
       FROM reviews
       WHERE resource_type = $1
         AND resource_id = $2
         AND status = 'VISIBLE'`,
      [resourceType, resourceId],
    );

    const [listRes, countRes] = await Promise.all([listPromise, countPromise]);
    return {
      rows: listRes.rows,
      total: Number(countRes.rows[0]?.total || 0),
    };
  },

  async listVisibleByResourceIds({ resourceType, resourceIds, limit, offset }, client = db) {
    if (!Array.isArray(resourceIds) || resourceIds.length === 0) {
      return { rows: [], total: 0 };
    }
    const listPromise = client.query(
      `SELECT id, user_id, resource_type, resource_id, rating, comment, created_at, updated_at
       FROM reviews
       WHERE resource_type = $1
         AND resource_id = ANY($2::uuid[])
         AND status = 'VISIBLE'
       ORDER BY created_at DESC, id DESC
       LIMIT $3 OFFSET $4`,
      [resourceType, resourceIds, limit, offset],
    );

    const countPromise = client.query(
      `SELECT COUNT(*)::int AS total
       FROM reviews
       WHERE resource_type = $1
         AND resource_id = ANY($2::uuid[])
         AND status = 'VISIBLE'`,
      [resourceType, resourceIds],
    );

    const [listRes, countRes] = await Promise.all([listPromise, countPromise]);
    return {
      rows: listRes.rows,
      total: Number(countRes.rows[0]?.total || 0),
    };
  },
};
