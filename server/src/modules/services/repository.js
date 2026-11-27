import { db } from '../../infrastructure/postgres.js';

/**
 * Escapes characters with special meaning in SQL LIKE patterns (_, %, \).
 */
export function escapeLikePattern(str) {
  return str.replace(/[%_\\]/g, '\\$&');
}

export const servicesRepository = {
  async createService(
    {
      providerId,
      title,
      description,
      category,
      kind,
      priceMinor,
      currency,
      durationMinutes,
      capacity,
      status,
    },
    client = db,
  ) {
    const query = `
      INSERT INTO services (
        provider_id, title, description, category, kind, price_minor,
        currency, duration_minutes, capacity, status
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING id, provider_id, title, description, category, kind, price_minor,
                currency, duration_minutes, capacity, status, suspension_reason, rating_sum, rating_count, version, created_at, updated_at
    `;
    const result = await client.query(query, [
      providerId,
      title,
      description,
      category || 'other',
      kind,
      priceMinor,
      currency || 'INR',
      durationMinutes || null,
      capacity || null,
      status || 'ACTIVE',
    ]);
    return result.rows[0];
  },

  async updateService(id, fields, client = db) {
    const setClauses = [];
    const values = [];
    let paramIndex = 1;

    const columnMap = {
      title: 'title',
      description: 'description',
      category: 'category',
      kind: 'kind',
      price_minor: 'price_minor',
      currency: 'currency',
      duration_minutes: 'duration_minutes',
      capacity: 'capacity',
      status: 'status',
    };

    for (const [key, col] of Object.entries(columnMap)) {
      if (fields[key] !== undefined) {
        setClauses.push(`${col} = $${paramIndex}`);
        values.push(fields[key]);
        paramIndex++;
      }
    }

    if (setClauses.length === 0) {
      return this.findById(id, client);
    }

    setClauses.push(`updated_at = now()`);
    values.push(id);

    const query = `
      UPDATE services
      SET ${setClauses.join(', ')}
      WHERE id = $${paramIndex}
      RETURNING id, provider_id, title, description, category, kind, price_minor,
                currency, duration_minutes, capacity, status, suspension_reason, rating_sum, rating_count, version, created_at, updated_at
    `;

    const result = await client.query(query, values);
    return result.rows[0] || null;
  },

  async moderateStatus(id, { status, suspensionReason = null }, client = db) {
    const query = `
      UPDATE services
      SET status = $1,
          suspension_reason = $2,
          updated_at = now()
      WHERE id = $3
      RETURNING id, provider_id, title, description, category, kind, price_minor,
                currency, duration_minutes, capacity, status, suspension_reason, rating_sum, rating_count, version, created_at, updated_at
    `;
    const result = await client.query(query, [status, suspensionReason, id]);
    return result.rows[0] || null;
  },

  async adjustRatingAggregate(id, { sumDelta = 0, countDelta = 0 }, client = db) {
    const query = `
      UPDATE services
      SET rating_sum = rating_sum + $1,
          rating_count = rating_count + $2,
          updated_at = now()
      WHERE id = $3
      RETURNING id, provider_id, title, description, category, kind, price_minor,
                currency, duration_minutes, capacity, status, suspension_reason, rating_sum, rating_count, version, created_at, updated_at
    `;
    const result = await client.query(query, [sumDelta, countDelta, id]);
    return result.rows[0] || null;
  },

  async bumpServiceVersion(id, client = db) {
    const query = `
      UPDATE services
      SET updated_at = now()
      WHERE id = $1
      RETURNING id, provider_id, title, description, category, kind, price_minor,
                currency, duration_minutes, capacity, status, suspension_reason, rating_sum, rating_count, version, created_at, updated_at
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findById(id, client = db) {
    const query = `
      SELECT id, provider_id, title, description, category, kind, price_minor,
             currency, duration_minutes, capacity, status, suspension_reason, rating_sum, rating_count, version, created_at, updated_at
      FROM services
      WHERE id = $1
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findByIds(ids, client = db) {
    if (!Array.isArray(ids) || ids.length === 0) {
      return [];
    }
    const query = `
      SELECT id, provider_id, title, description, category, kind, price_minor,
             currency, duration_minutes, capacity, status, suspension_reason, rating_sum, rating_count, version, created_at, updated_at
      FROM services
      WHERE id = ANY($1::uuid[])
    `;
    const result = await client.query(query, [ids]);
    return result.rows;
  },

  async findByIdForUpdate(id, client = db) {
    const query = `
      SELECT id, provider_id, title, description, category, kind, price_minor,
             currency, duration_minutes, capacity, status, suspension_reason, rating_sum, rating_count, version, created_at, updated_at
      FROM services
      WHERE id = $1
      FOR UPDATE
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findActiveById(id, client = db) {
    const query = `
      SELECT id, provider_id, title, description, category, kind, price_minor,
             currency, duration_minutes, capacity, status, rating_sum, rating_count, version, created_at, updated_at
      FROM services
      WHERE id = $1 AND status = 'ACTIVE'
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async listActive(filters, { limit, offset }, client = db) {
    const conditions = ["status = 'ACTIVE'"];
    const values = [];
    let paramIndex = 1;

    if (filters.q) {
      const escaped = escapeLikePattern(filters.q.trim().toLowerCase());
      conditions.push(`lower(title) LIKE $${paramIndex} || '%' ESCAPE '\\'`);
      values.push(escaped);
      paramIndex++;
    }

    if (filters.category) {
      conditions.push(`category = $${paramIndex}`);
      values.push(filters.category);
      paramIndex++;
    }

    if (filters.max_price !== undefined) {
      conditions.push(`price_minor <= $${paramIndex}`);
      values.push(filters.max_price);
      paramIndex++;
    }

    if (filters.min_rating !== undefined) {
      conditions.push(`rating_count > 0 AND (rating_sum::float8 / rating_count) >= $${paramIndex}`);
      values.push(Number(filters.min_rating));
      paramIndex++;
    }

    let orderBySql = 'ORDER BY created_at DESC, id DESC';
    if (filters.sort === 'rating' || filters.sort === 'rating_desc') {
      orderBySql =
        'ORDER BY CASE WHEN rating_count > 0 THEN rating_sum::float8 / rating_count ELSE 0 END DESC, rating_count DESC, created_at DESC, id DESC';
    } else if (filters.sort === 'rating_asc') {
      orderBySql =
        'ORDER BY CASE WHEN rating_count > 0 THEN rating_sum::float8 / rating_count ELSE 0 END ASC, rating_count ASC, created_at DESC, id DESC';
    } else if (filters.sort === 'price_asc') {
      orderBySql = 'ORDER BY price_minor ASC, created_at DESC, id DESC';
    } else if (filters.sort === 'price_desc') {
      orderBySql = 'ORDER BY price_minor DESC, created_at DESC, id DESC';
    }

    values.push(limit);
    const limitParam = `$${paramIndex++}`;
    values.push(offset);
    const offsetParam = `$${paramIndex++}`;

    const query = `
      SELECT id, provider_id, title, description, category, kind, price_minor,
             currency, duration_minutes, capacity, status, rating_sum, rating_count, version, created_at, updated_at
      FROM services
      WHERE ${conditions.join(' AND ')}
      ${orderBySql}
      LIMIT ${limitParam} OFFSET ${offsetParam}
    `;

    const result = await client.query(query, values);
    return result.rows;
  },

  async countActive(filters, client = db) {
    const conditions = ["status = 'ACTIVE'"];
    const values = [];
    let paramIndex = 1;

    if (filters.q) {
      const escaped = escapeLikePattern(filters.q.trim().toLowerCase());
      conditions.push(`lower(title) LIKE $${paramIndex} || '%' ESCAPE '\\'`);
      values.push(escaped);
      paramIndex++;
    }

    if (filters.category) {
      conditions.push(`category = $${paramIndex}`);
      values.push(filters.category);
      paramIndex++;
    }

    if (filters.max_price !== undefined) {
      conditions.push(`price_minor <= $${paramIndex}`);
      values.push(filters.max_price);
      paramIndex++;
    }

    if (filters.min_rating !== undefined) {
      conditions.push(`rating_count > 0 AND (rating_sum::float8 / rating_count) >= $${paramIndex}`);
      values.push(Number(filters.min_rating));
      paramIndex++;
    }

    const query = `
      SELECT count(*)::int AS total
      FROM services
      WHERE ${conditions.join(' AND ')}
    `;

    const result = await client.query(query, values);
    return result.rows[0].total;
  },

  async deleteById(id, client = db) {
    const query = 'DELETE FROM services WHERE id = $1 RETURNING id';
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findByProviderId(providerId, client = db) {
    const query = `
      SELECT id, provider_id, title, description, category, kind, price_minor,
             currency, duration_minutes, capacity, status, suspension_reason, rating_sum, rating_count, version, created_at, updated_at
      FROM services
      WHERE provider_id = $1
      ORDER BY created_at DESC, id DESC;
    `;
    const res = await client.query(query, [providerId]);
    return res.rows;
  },
};
