import { db } from '../../infrastructure/postgres.js';

export const favoritesRepository = {
  async upsertFavorite({ userId, resourceType, resourceId }, client = db) {
    const res = await client.query(
      `INSERT INTO favorites (user_id, resource_type, resource_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, resource_type, resource_id)
       DO UPDATE SET user_id = EXCLUDED.user_id
       RETURNING id, user_id, resource_type, resource_id, created_at`,
      [userId, resourceType, resourceId],
    );
    return res.rows[0];
  },

  async deleteFavorite({ userId, resourceType, resourceId }, client = db) {
    const res = await client.query(
      `DELETE FROM favorites
       WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3
       RETURNING id, user_id, resource_type, resource_id`,
      [userId, resourceType, resourceId],
    );
    return res.rows[0] || null;
  },

  async listByUser({ userId, resourceType = null, limit = 20, offset = 0 }, client = db) {
    const clauses = ['user_id = $1'];
    const params = [userId];

    if (resourceType) {
      params.push(resourceType);
      clauses.push(`resource_type = $${params.length}`);
    }

    const whereSql = clauses.join(' AND ');
    const countRes = await client.query(
      `SELECT count(*)::int AS total FROM favorites WHERE ${whereSql}`,
      params,
    );
    const total = countRes.rows[0]?.total || 0;

    params.push(limit);
    const limitParam = `$${params.length}`;
    params.push(offset);
    const offsetParam = `$${params.length}`;

    const rowsRes = await client.query(
      `SELECT id, user_id, resource_type, resource_id, created_at
       FROM favorites
       WHERE ${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params,
    );

    return { favorites: rowsRes.rows, total };
  },

  async findFavoriteIds({ userId, resourceType, resourceIds }, client = db) {
    if (!userId || !Array.isArray(resourceIds) || resourceIds.length === 0) {
      return [];
    }
    const res = await client.query(
      `SELECT resource_id
       FROM favorites
       WHERE user_id = $1
         AND resource_type = $2
         AND resource_id = ANY($3::uuid[])`,
      [userId, resourceType, resourceIds],
    );
    return res.rows.map((r) => r.resource_id);
  },
};
