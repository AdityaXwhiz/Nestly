import { db } from '../../infrastructure/postgres.js';
import { SERVICE_PRICE_BUCKETS_INR } from '../../config/catalogTypes.js';

export function escapeLikePattern(str) {
  return String(str).replace(/[%_\\]/g, '\\$&');
}

export function expandCategoryFilter(category) {
  if (!category) return null;
  if (category === 'music_and_dj') return ['music_and_dj', 'music'];
  return [category];
}

const SERVICE_SELECT_COLUMNS = `
  id, provider_id, title, description, category, kind, price_minor,
  currency, duration_minutes, capacity, tags, included_items, status,
  rating_sum, rating_count, version, created_at, updated_at
`;

const SERVICE_INTERNAL_COLUMNS = `
  id, provider_id, title, description, category, kind, price_minor,
  currency, duration_minutes, capacity, tags, included_items, status,
  suspension_reason, rating_sum, rating_count, version, created_at, updated_at
`;

function buildServiceFilterSql(filters = {}) {
  const conditions = ["status = 'ACTIVE'"];
  const values = [];
  let paramIndex = 1;

  if (filters.q) {
    const escaped = escapeLikePattern(filters.q.trim().toLowerCase());
    conditions.push(
      `(lower(title) LIKE '%' || $${paramIndex} || '%' ESCAPE '\\' OR lower(description) LIKE '%' || $${paramIndex} || '%' ESCAPE '\\')`,
    );
    values.push(escaped);
    paramIndex += 1;
  }

  if (filters.category) {
    const cats = expandCategoryFilter(filters.category);
    conditions.push(`category = ANY($${paramIndex}::text[])`);
    values.push(cats);
    paramIndex += 1;
  }

  if (filters.kind) {
    conditions.push(`kind = $${paramIndex}`);
    values.push(filters.kind);
    paramIndex += 1;
  }

  if (filters.tag) {
    conditions.push(`tags @> ARRAY[$${paramIndex}]::text[]`);
    values.push(filters.tag.trim().toLowerCase());
    paramIndex += 1;
  }

  if (filters.min_price !== undefined) {
    conditions.push(`price_minor >= $${paramIndex}`);
    values.push(Number(filters.min_price));
    paramIndex += 1;
  }

  if (filters.max_price !== undefined) {
    conditions.push(`price_minor <= $${paramIndex}`);
    values.push(Number(filters.max_price));
    paramIndex += 1;
  }

  if (filters.min_rating !== undefined) {
    conditions.push(`rating_count > 0 AND (rating_sum::float8 / rating_count) >= $${paramIndex}`);
    values.push(Number(filters.min_rating));
    paramIndex += 1;
  }

  return {
    whereSql: conditions.join(' AND '),
    values,
    nextIndex: paramIndex,
  };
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
      tags = [],
      includedItems = [],
      status,
    },
    client = db,
  ) {
    const query = `
      INSERT INTO services (
        provider_id, title, description, category, kind, price_minor,
        currency, duration_minutes, capacity, tags, included_items, status
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11::text[], $12)
      RETURNING ${SERVICE_INTERNAL_COLUMNS}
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
      tags,
      includedItems,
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
      tags: 'tags',
      included_items: 'included_items',
      status: 'status',
    };

    for (const [key, col] of Object.entries(columnMap)) {
      if (fields[key] !== undefined) {
        const cast = key === 'tags' || key === 'included_items' ? '::text[]' : '';
        setClauses.push(`${col} = $${paramIndex}${cast}`);
        values.push(fields[key]);
        paramIndex += 1;
      }
    }

    if (setClauses.length === 0) {
      return this.findById(id, client);
    }

    setClauses.push('updated_at = now()');
    values.push(id);

    const query = `
      UPDATE services
      SET ${setClauses.join(', ')}
      WHERE id = $${paramIndex}
      RETURNING ${SERVICE_INTERNAL_COLUMNS}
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
      RETURNING ${SERVICE_INTERNAL_COLUMNS}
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
      RETURNING ${SERVICE_INTERNAL_COLUMNS}
    `;
    const result = await client.query(query, [sumDelta, countDelta, id]);
    return result.rows[0] || null;
  },

  async bumpServiceVersion(id, client = db) {
    const query = `
      UPDATE services
      SET updated_at = now()
      WHERE id = $1
      RETURNING ${SERVICE_INTERNAL_COLUMNS}
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findById(id, client = db) {
    const res = await client.query(
      `SELECT ${SERVICE_INTERNAL_COLUMNS} FROM services WHERE id = $1`,
      [id],
    );
    return res.rows[0] || null;
  },

  async findByIds(ids, client = db) {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const res = await client.query(
      `SELECT ${SERVICE_SELECT_COLUMNS} FROM services WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    return res.rows;
  },

  async findByIdForUpdate(id, client = db) {
    const res = await client.query(
      `SELECT ${SERVICE_INTERNAL_COLUMNS} FROM services WHERE id = $1 FOR UPDATE`,
      [id],
    );
    return res.rows[0] || null;
  },

  async findActiveById(id, client = db) {
    const res = await client.query(
      `SELECT ${SERVICE_SELECT_COLUMNS} FROM services WHERE id = $1 AND status = 'ACTIVE'`,
      [id],
    );
    return res.rows[0] || null;
  },

  async listActive(filters, { limit, offset }, client = db) {
    const { whereSql, values, nextIndex } = buildServiceFilterSql(filters);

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

    const queryValues = [...values, limit, offset];
    const query = `
      SELECT ${SERVICE_SELECT_COLUMNS}
      FROM services
      WHERE ${whereSql}
      ${orderBySql}
      LIMIT $${nextIndex} OFFSET $${nextIndex + 1}
    `;

    const result = await client.query(query, queryValues);
    return result.rows;
  },

  async countActive(filters, client = db) {
    const { whereSql, values } = buildServiceFilterSql(filters);
    const result = await client.query(
      `SELECT count(*)::int AS total FROM services WHERE ${whereSql}`,
      values,
    );
    return result.rows[0].total;
  },

  async getActiveFacets(filters = {}, client = db) {
    const { whereSql, values } = buildServiceFilterSql(filters);

    const [catRes, kindRes, priceRes] = await Promise.all([
      client.query(
        `SELECT category AS value, count(*)::int AS count
         FROM services
         WHERE ${whereSql}
         GROUP BY category
         ORDER BY count DESC, value ASC`,
        values,
      ),
      client.query(
        `SELECT kind AS value, count(*)::int AS count
         FROM services
         WHERE ${whereSql}
         GROUP BY kind
         ORDER BY count DESC, value ASC`,
        values,
      ),
      client.query(
        `SELECT
           count(*) FILTER (WHERE price_minor < 1000000)::int AS under_10k,
           count(*) FILTER (WHERE price_minor >= 1000000 AND price_minor < 3000000)::int AS bucket_10_30k,
           count(*) FILTER (WHERE price_minor >= 3000000 AND price_minor < 7500000)::int AS bucket_30_75k,
           count(*) FILTER (WHERE price_minor >= 7500000)::int AS over_75k
         FROM services
         WHERE ${whereSql}`,
        values,
      ),
    ]);

    const pRow = priceRes.rows[0] || {};
    const countsByKey = {
      under_10k: Number(pRow.under_10k || 0),
      '10k_to_30k': Number(pRow.bucket_10_30k || 0),
      '30k_to_75k': Number(pRow.bucket_30_75k || 0),
      over_75k: Number(pRow.over_75k || 0),
    };

    return {
      categories: catRes.rows.map((r) => ({ value: r.value, count: r.count })),
      kinds: kindRes.rows.map((r) => ({ value: r.value, count: r.count })),
      price_buckets: SERVICE_PRICE_BUCKETS_INR.map((b) => ({
        ...b,
        count: countsByKey[b.key] || 0,
      })),
    };
  },

  async findSimilarActive(service, limit = 6, client = db) {
    const query = `
      SELECT ${SERVICE_SELECT_COLUMNS}
      FROM services
      WHERE status = 'ACTIVE'
        AND id <> $1
      ORDER BY
        (CASE WHEN category = $2 THEN 4 ELSE 0 END
         + CASE WHEN kind = $3 THEN 2 ELSE 0 END
         + CASE WHEN tags && $4::text[] THEN 2 ELSE 0 END
         + CASE WHEN price_minor BETWEEN $5::bigint AND $6::bigint THEN 1 ELSE 0 END) DESC,
        CASE WHEN rating_count > 0 THEN rating_sum::float8 / rating_count ELSE 0 END DESC,
        rating_count DESC,
        created_at DESC
      LIMIT $7
    `;
    const price = Number(service.price_minor || 0);
    const minBand = Math.floor(price * 0.5);
    const maxBand = Math.ceil(price * 1.5);
    const res = await client.query(query, [
      service.id,
      service.category,
      service.kind,
      service.tags || [],
      minBand,
      maxBand,
      limit,
    ]);
    return res.rows;
  },

  async suggestActive(prefix, limit = 6, client = db) {
    const escaped = escapeLikePattern(prefix.trim().toLowerCase());
    const res = await client.query(
      `SELECT id, title, category, kind
       FROM services
       WHERE status = 'ACTIVE'
         AND lower(title) LIKE '%' || $1 || '%' ESCAPE '\\'
       ORDER BY
         CASE WHEN lower(title) LIKE $1 || '%' ESCAPE '\\' THEN 0 ELSE 1 END,
         rating_count DESC,
         created_at DESC
       LIMIT $2`,
      [escaped, limit],
    );
    return res.rows;
  },

  async deleteById(id, client = db) {
    const res = await client.query('DELETE FROM services WHERE id = $1 RETURNING id', [id]);
    return res.rows[0] || null;
  },

  async findByProviderId(providerId, client = db) {
    const res = await client.query(
      `SELECT ${SERVICE_INTERNAL_COLUMNS}
       FROM services
       WHERE provider_id = $1
       ORDER BY created_at DESC, id DESC`,
      [providerId],
    );
    return res.rows;
  },

  async getActiveCategoriesSummary(client = db) {
    const query = `
      WITH cat_counts AS (
        SELECT
          category,
          count(*)::int AS count
        FROM services
        WHERE status = 'ACTIVE'
        GROUP BY category
      ),
      cat_covers AS (
        SELECT DISTINCT ON (s.category)
          s.category,
          si.url AS cover_image_url,
          si.key AS cover_image_key,
          si.variants AS cover_image_variants
        FROM services s
        JOIN service_images si
          ON si.service_id = s.id
         AND si.status = 'READY'
        WHERE s.status = 'ACTIVE'
        ORDER BY
          s.category,
          CASE WHEN s.rating_count > 0 THEN s.rating_sum::float8 / s.rating_count ELSE 0 END DESC,
          s.rating_count DESC,
          si.is_cover DESC,
          si.sort_order ASC,
          s.created_at DESC
      )
      SELECT
        cc.category,
        cc.count,
        cv.cover_image_url,
        cv.cover_image_key,
        cv.cover_image_variants
      FROM cat_counts cc
      LEFT JOIN cat_covers cv
        ON cv.category = cc.category
      ORDER BY cc.count DESC, cc.category ASC
    `;
    const res = await client.query(query);
    return res.rows;
  },

  async listForAdmin({ status = null, q = null } = {}, { limit = 20, offset = 0 } = {}, client = db) {
    const conditions = [];
    const values = [];
    let idx = 1;

    if (status) {
      conditions.push(`status = $${idx}`);
      values.push(status);
      idx += 1;
    }
    if (q) {
      const escaped = escapeLikePattern(q.trim().toLowerCase());
      conditions.push(
        `(lower(title) LIKE '%' || $${idx} || '%' ESCAPE '\\' OR lower(category) LIKE '%' || $${idx} || '%' ESCAPE '\\' OR lower(description) LIKE '%' || $${idx} || '%' ESCAPE '\\')`,
      );
      values.push(escaped);
      idx += 1;
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [listRes, countRes] = await Promise.all([
      client.query(
        `SELECT ${SERVICE_INTERNAL_COLUMNS}
         FROM services
         ${whereSql}
         ORDER BY created_at DESC, id DESC
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...values, limit, offset],
      ),
      client.query(
        `SELECT count(*)::int AS total FROM services ${whereSql}`,
        values,
      ),
    ]);

    return {
      rows: listRes.rows,
      total: Number(countRes.rows[0]?.total || 0),
    };
  },
};
