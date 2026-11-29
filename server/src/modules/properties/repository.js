import { db } from '../../infrastructure/postgres.js';
import { PROPERTY_PRICE_BUCKETS_INR } from '../../config/catalogTypes.js';

export function escapeLikePattern(str) {
  return String(str).replace(/[%_\\]/g, '\\$&');
}

const PROPERTY_SELECT_COLUMNS = `
  id, host_id, title, description, location, city, state, property_type,
  latitude, longitude, highlights, capacity, pricing_minor, currency, status,
  supported_event_types, venue_experience, rating_sum, rating_count, version, created_at, updated_at
`;

const PROPERTY_INTERNAL_COLUMNS = `
  id, host_id, title, description, location, city, state, property_type,
  latitude, longitude, highlights, capacity, pricing_minor, currency, status,
  suspension_reason, supported_event_types, venue_experience, rating_sum, rating_count, version,
  created_at, updated_at
`;

function buildPropertyFilterSql(filters = {}) {
  const conditions = ["status = 'ACTIVE'"];
  const values = [];
  let paramIndex = 1;

  if (filters.q) {
    const escaped = escapeLikePattern(filters.q.trim().toLowerCase());
    conditions.push(
      `(lower(title) LIKE '%' || $${paramIndex} || '%' ESCAPE '\\' OR lower(city) LIKE '%' || $${paramIndex} || '%' ESCAPE '\\' OR lower(location) LIKE '%' || $${paramIndex} || '%' ESCAPE '\\' OR lower(description) LIKE '%' || $${paramIndex} || '%' ESCAPE '\\')`,
    );
    values.push(escaped);
    paramIndex += 1;
  }

  const cityOrLoc = filters.city || filters.location;
  if (cityOrLoc) {
    const escaped = escapeLikePattern(cityOrLoc.trim().toLowerCase());
    conditions.push(
      `(lower(location) LIKE $${paramIndex} || '%' ESCAPE '\\' OR lower(city) LIKE $${paramIndex} || '%' ESCAPE '\\')`,
    );
    values.push(escaped);
    paramIndex += 1;
  }

  if (filters.property_type && filters.property_type.length > 0) {
    const types = Array.isArray(filters.property_type)
      ? filters.property_type
      : [filters.property_type];
    conditions.push(`property_type = ANY($${paramIndex}::text[])`);
    values.push(types);
    paramIndex += 1;
  }

  if (filters.min_capacity !== undefined) {
    conditions.push(`capacity >= $${paramIndex}`);
    values.push(Number(filters.min_capacity));
    paramIndex += 1;
  }

  if (filters.min_price !== undefined) {
    conditions.push(`pricing_minor >= $${paramIndex}`);
    values.push(Number(filters.min_price));
    paramIndex += 1;
  }

  if (filters.max_price !== undefined) {
    conditions.push(`pricing_minor <= $${paramIndex}`);
    values.push(Number(filters.max_price));
    paramIndex += 1;
  }

  if (filters.min_rating !== undefined) {
    conditions.push(`rating_count > 0 AND (rating_sum::float8 / rating_count) >= $${paramIndex}`);
    values.push(Number(filters.min_rating));
    paramIndex += 1;
  }

  if (filters.event_type) {
    conditions.push(`supported_event_types @> ARRAY[$${paramIndex}]::text[]`);
    values.push(filters.event_type);
    paramIndex += 1;
  }

  if (
    filters.north !== undefined &&
    filters.south !== undefined &&
    filters.east !== undefined &&
    filters.west !== undefined
  ) {
    conditions.push(
      `latitude IS NOT NULL AND longitude IS NOT NULL AND latitude BETWEEN $${paramIndex} AND $${paramIndex + 1} AND longitude BETWEEN $${paramIndex + 2} AND $${paramIndex + 3}`,
    );
    values.push(
      Number(filters.south),
      Number(filters.north),
      Number(filters.west),
      Number(filters.east),
    );
    paramIndex += 4;
  }

  if (filters.amenities && filters.amenities.length > 0) {
    const amenityNames = Array.isArray(filters.amenities)
      ? filters.amenities
      : [filters.amenities];
    conditions.push(`id IN (
      SELECT property_id FROM amenities
      WHERE lower(name) = ANY($${paramIndex}::text[])
      GROUP BY property_id
      HAVING count(DISTINCT lower(name)) = $${paramIndex + 1}
    )`);
    values.push(amenityNames.map((a) => a.trim().toLowerCase()));
    values.push(amenityNames.length);
    paramIndex += 2;
  }

  return {
    whereSql: conditions.join(' AND '),
    values,
    nextIndex: paramIndex,
  };
}

export const propertiesRepository = {
  async createProperty(
    {
      hostId,
      title,
      description,
      location,
      city,
      state = '',
      propertyType = 'villa',
      latitude = null,
      longitude = null,
      highlights = [],
      capacity,
      pricingMinor,
      currency,
      status,
      supportedEventTypes = [],
      venueExperience = {},
    },
    client = db,
  ) {
    const query = `
      INSERT INTO properties (
        host_id, title, description, location, city, state, property_type,
        latitude, longitude, highlights, capacity, pricing_minor, currency,
        status, supported_event_types, venue_experience
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11, $12, $13, $14, $15::text[], $16::jsonb)
      RETURNING ${PROPERTY_INTERNAL_COLUMNS}
    `;
    const resolvedLocation = location || city || '';
    const resolvedCity = city || location || '';
    const result = await client.query(query, [
      hostId,
      title,
      description,
      resolvedLocation,
      resolvedCity,
      state || '',
      propertyType || 'villa',
      latitude ?? null,
      longitude ?? null,
      Array.isArray(highlights) ? highlights : [],
      capacity,
      pricingMinor,
      currency || 'INR',
      status || 'ACTIVE',
      supportedEventTypes || [],
      JSON.stringify(venueExperience && typeof venueExperience === 'object' ? venueExperience : {}),
    ]);
    return result.rows[0];
  },

  async updateProperty(id, fields, client = db) {
    const setClauses = [];
    const values = [];
    let paramIndex = 1;

    const columnMap = {
      title: 'title',
      description: 'description',
      location: 'location',
      city: 'city',
      state: 'state',
      property_type: 'property_type',
      latitude: 'latitude',
      longitude: 'longitude',
      highlights: 'highlights',
      capacity: 'capacity',
      pricing_minor: 'pricing_minor',
      currency: 'currency',
      status: 'status',
      supported_event_types: 'supported_event_types',
      venue_experience: 'venue_experience',
    };

    for (const [key, col] of Object.entries(columnMap)) {
      if (fields[key] !== undefined) {
        if (key === 'venue_experience') {
          setClauses.push(`${col} = $${paramIndex}::jsonb`);
          values.push(JSON.stringify(fields[key] || {}));
        } else {
          const cast = key === 'highlights' || key === 'supported_event_types' ? '::text[]' : '';
          setClauses.push(`${col} = $${paramIndex}${cast}`);
          values.push(fields[key]);
        }
        paramIndex += 1;
      }
    }

    if (setClauses.length === 0) {
      return this.findById(id, client);
    }

    setClauses.push('updated_at = now()');
    values.push(id);

    const query = `
      UPDATE properties
      SET ${setClauses.join(', ')}
      WHERE id = $${paramIndex}
      RETURNING ${PROPERTY_INTERNAL_COLUMNS}
    `;

    const result = await client.query(query, values);
    return result.rows[0] || null;
  },

  async moderateStatus(id, { status, suspensionReason = null }, client = db) {
    const query = `
      UPDATE properties
      SET status = $1,
          suspension_reason = $2,
          updated_at = now()
      WHERE id = $3
      RETURNING ${PROPERTY_INTERNAL_COLUMNS}
    `;
    const result = await client.query(query, [status, suspensionReason, id]);
    return result.rows[0] || null;
  },

  async adjustRatingAggregate(id, { sumDelta = 0, countDelta = 0 }, client = db) {
    const query = `
      UPDATE properties
      SET rating_sum = rating_sum + $1,
          rating_count = rating_count + $2,
          updated_at = now()
      WHERE id = $3
      RETURNING ${PROPERTY_INTERNAL_COLUMNS}
    `;
    const result = await client.query(query, [sumDelta, countDelta, id]);
    return result.rows[0] || null;
  },

  async bumpPropertyVersion(id, client = db) {
    const query = `
      UPDATE properties
      SET updated_at = now()
      WHERE id = $1
      RETURNING ${PROPERTY_INTERNAL_COLUMNS}
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findById(id, client = db) {
    const res = await client.query(
      `SELECT ${PROPERTY_INTERNAL_COLUMNS} FROM properties WHERE id = $1`,
      [id],
    );
    return res.rows[0] || null;
  },

  async findByIds(ids, client = db) {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const res = await client.query(
      `SELECT ${PROPERTY_SELECT_COLUMNS} FROM properties WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    return res.rows;
  },

  async findByIdForUpdate(id, client = db) {
    const res = await client.query(
      `SELECT ${PROPERTY_INTERNAL_COLUMNS} FROM properties WHERE id = $1 FOR UPDATE`,
      [id],
    );
    return res.rows[0] || null;
  },

  async findActiveById(id, client = db) {
    const res = await client.query(
      `SELECT ${PROPERTY_SELECT_COLUMNS} FROM properties WHERE id = $1 AND status = 'ACTIVE'`,
      [id],
    );
    return res.rows[0] || null;
  },

  async listActive(filters, { limit, offset }, client = db) {
    const { whereSql, values, nextIndex } = buildPropertyFilterSql(filters);

    let orderBySql = 'ORDER BY created_at DESC, id DESC';
    if (filters.sort === 'rating' || filters.sort === 'rating_desc') {
      orderBySql =
        'ORDER BY CASE WHEN rating_count > 0 THEN rating_sum::float8 / rating_count ELSE 0 END DESC, rating_count DESC, created_at DESC, id DESC';
    } else if (filters.sort === 'rating_asc') {
      orderBySql =
        'ORDER BY CASE WHEN rating_count > 0 THEN rating_sum::float8 / rating_count ELSE 0 END ASC, rating_count ASC, created_at DESC, id DESC';
    } else if (filters.sort === 'price_asc') {
      orderBySql = 'ORDER BY pricing_minor ASC, created_at DESC, id DESC';
    } else if (filters.sort === 'price_desc') {
      orderBySql = 'ORDER BY pricing_minor DESC, created_at DESC, id DESC';
    }

    const queryValues = [...values, limit, offset];
    const query = `
      SELECT ${PROPERTY_SELECT_COLUMNS}
      FROM properties
      WHERE ${whereSql}
      ${orderBySql}
      LIMIT $${nextIndex} OFFSET $${nextIndex + 1}
    `;

    const result = await client.query(query, queryValues);
    return result.rows;
  },

  async countActive(filters, client = db) {
    const { whereSql, values } = buildPropertyFilterSql(filters);
    const result = await client.query(
      `SELECT count(*)::int AS total FROM properties WHERE ${whereSql}`,
      values,
    );
    return result.rows[0].total;
  },

  async getActiveFacets(filters = {}, client = db) {
    const { whereSql, values } = buildPropertyFilterSql(filters);

    const [typeRes, cityRes, amenityRes, priceRes] = await Promise.all([
      client.query(
        `SELECT property_type AS value, count(*)::int AS count
         FROM properties
         WHERE ${whereSql}
         GROUP BY property_type
         ORDER BY count DESC, value ASC`,
        values,
      ),
      client.query(
        `SELECT NULLIF(trim(city), '') AS value, count(*)::int AS count
         FROM properties
         WHERE ${whereSql} AND trim(city) <> ''
         GROUP BY NULLIF(trim(city), '')
         ORDER BY count DESC, value ASC
         LIMIT 20`,
        values,
      ),
      client.query(
        `SELECT lower(a.name) AS value, count(DISTINCT a.property_id)::int AS count
         FROM amenities a
         JOIN properties p ON p.id = a.property_id
         WHERE p.id IN (SELECT id FROM properties WHERE ${whereSql})
         GROUP BY lower(a.name)
         ORDER BY count DESC, value ASC
         LIMIT 25`,
        values,
      ),
      client.query(
        `SELECT
           count(*) FILTER (WHERE pricing_minor < 2500000)::int AS under_25k,
           count(*) FILTER (WHERE pricing_minor >= 2500000 AND pricing_minor < 7500000)::int AS bucket_25_75k,
           count(*) FILTER (WHERE pricing_minor >= 7500000 AND pricing_minor < 15000000)::int AS bucket_75_150k,
           count(*) FILTER (WHERE pricing_minor >= 15000000)::int AS over_150k
         FROM properties
         WHERE ${whereSql}`,
        values,
      ),
    ]);

    const pRow = priceRes.rows[0] || {};
    const countsByKey = {
      under_25k: Number(pRow.under_25k || 0),
      '25k_to_75k': Number(pRow.bucket_25_75k || 0),
      '75k_to_150k': Number(pRow.bucket_75_150k || 0),
      over_150k: Number(pRow.over_150k || 0),
    };

    return {
      property_types: typeRes.rows.map((r) => ({ value: r.value, count: r.count })),
      cities: cityRes.rows.filter((r) => r.value).map((r) => ({ value: r.value, count: r.count })),
      amenities: amenityRes.rows.map((r) => ({ value: r.value, count: r.count })),
      price_buckets: PROPERTY_PRICE_BUCKETS_INR.map((b) => ({
        ...b,
        count: countsByKey[b.key] || 0,
      })),
    };
  },

  async findSimilarActive(property, limit = 6, client = db) {
    const query = `
      SELECT ${PROPERTY_SELECT_COLUMNS}
      FROM properties
      WHERE status = 'ACTIVE'
        AND id <> $1
      ORDER BY
        (CASE WHEN lower(city) = lower($2) THEN 4 ELSE 0 END
         + CASE WHEN property_type = $3 THEN 3 ELSE 0 END
         + CASE WHEN supported_event_types && $4::text[] THEN 2 ELSE 0 END
         + CASE WHEN pricing_minor BETWEEN $5::bigint AND $6::bigint THEN 1 ELSE 0 END) DESC,
        CASE WHEN rating_count > 0 THEN rating_sum::float8 / rating_count ELSE 0 END DESC,
        rating_count DESC,
        created_at DESC
      LIMIT $7
    `;
    const price = Number(property.pricing_minor || 0);
    const minBand = Math.floor(price * 0.5);
    const maxBand = Math.ceil(price * 1.5);
    const res = await client.query(query, [
      property.id,
      property.city || property.location || '',
      property.property_type || 'villa',
      property.supported_event_types || [],
      minBand,
      maxBand,
      limit,
    ]);
    return res.rows;
  },

  async suggestActive(prefix, limit = 8, client = db) {
    const escaped = escapeLikePattern(prefix.trim().toLowerCase());
    const [cityRes, titleRes] = await Promise.all([
      client.query(
        `SELECT city, state, count(*)::int AS count
         FROM properties
         WHERE status = 'ACTIVE'
           AND trim(city) <> ''
           AND lower(city) LIKE '%' || $1 || '%' ESCAPE '\\'
         GROUP BY city, state
         ORDER BY
           CASE WHEN lower(city) LIKE $1 || '%' ESCAPE '\\' THEN 0 ELSE 1 END,
           count DESC,
           city ASC
         LIMIT $2`,
        [escaped, limit],
      ),
      client.query(
        `SELECT id, title, city, property_type
         FROM properties
         WHERE status = 'ACTIVE'
           AND lower(title) LIKE '%' || $1 || '%' ESCAPE '\\'
         ORDER BY
           CASE WHEN lower(title) LIKE $1 || '%' ESCAPE '\\' THEN 0 ELSE 1 END,
           rating_count DESC,
           created_at DESC
         LIMIT $2`,
        [escaped, limit],
      ),
    ]);

    return {
      cities: cityRes.rows,
      titles: titleRes.rows,
    };
  },

  async setAmenities(propertyId, amenityNames, client = db) {
    await client.query('DELETE FROM amenities WHERE property_id = $1', [propertyId]);

    if (!amenityNames || amenityNames.length === 0) {
      return [];
    }

    const uniqueNames = [...new Set(amenityNames.map((a) => a.trim()).filter(Boolean))];
    if (uniqueNames.length === 0) return [];

    const valueRows = [];
    const values = [propertyId];
    let paramIndex = 2;

    for (const name of uniqueNames) {
      valueRows.push(`($1, $${paramIndex})`);
      values.push(name);
      paramIndex += 1;
    }

    const query = `
      INSERT INTO amenities (property_id, name)
      VALUES ${valueRows.join(', ')}
      RETURNING name
    `;
    const result = await client.query(query, values);
    return result.rows.map((r) => r.name);
  },

  async getAmenitiesByPropertyIds(propertyIds, client = db) {
    if (!propertyIds || propertyIds.length === 0) {
      return new Map();
    }

    const query = `
      SELECT property_id, name
      FROM amenities
      WHERE property_id = ANY($1::uuid[])
      ORDER BY created_at ASC
    `;
    const result = await client.query(query, [propertyIds]);

    const map = new Map();
    for (const id of propertyIds) {
      map.set(id, []);
    }
    for (const row of result.rows) {
      map.get(row.property_id).push(row.name);
    }
    return map;
  },

  async deleteById(id, client = db) {
    const query = 'DELETE FROM properties WHERE id = $1 RETURNING id';
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findByHostId(hostId, client = db) {
    const query = `
      SELECT ${PROPERTY_INTERNAL_COLUMNS}
      FROM properties
      WHERE host_id = $1
      ORDER BY created_at DESC, id DESC;
    `;
    const res = await client.query(query, [hostId]);
    return res.rows;
  },

  async findActiveByHostId(hostId, limit = 12, client = db) {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 12), 24);
    const query = `
      SELECT ${PROPERTY_SELECT_COLUMNS}
      FROM properties
      WHERE host_id = $1
        AND status = 'ACTIVE'
      ORDER BY rating_count DESC, created_at DESC, id DESC
      LIMIT $2;
    `;
    const res = await client.query(query, [hostId, safeLimit]);
    return res.rows;
  },

  async getActiveStatsByHostId(hostId, client = db) {
    const query = `
      SELECT
        count(*)::int AS listing_count,
        COALESCE(sum(rating_sum), 0)::bigint AS rating_sum,
        COALESCE(sum(rating_count), 0)::int AS rating_count
      FROM properties
      WHERE host_id = $1
        AND status = 'ACTIVE'
    `;
    const res = await client.query(query, [hostId]);
    return res.rows[0] || { listing_count: 0, rating_sum: 0, rating_count: 0 };
  },

  async getActiveCitiesSummary(limit = 12, client = db) {
    const query = `
      WITH city_counts AS (
        SELECT
          trim(city) AS name,
          COALESCE(MAX(NULLIF(trim(state), '')), '') AS state,
          count(*)::int AS count,
          MIN(pricing_minor)::bigint AS min_price_minor,
          MIN(currency) AS currency
        FROM properties
        WHERE status = 'ACTIVE'
          AND trim(city) <> ''
        GROUP BY trim(city)
      ),
      city_covers AS (
        SELECT DISTINCT ON (lower(trim(p.city)))
          lower(trim(p.city)) AS city_key,
          pi.url AS cover_image_url,
          pi.key AS cover_image_key,
          pi.variants AS cover_image_variants
        FROM properties p
        JOIN property_images pi
          ON pi.property_id = p.id
         AND pi.status = 'READY'
        WHERE p.status = 'ACTIVE'
          AND trim(p.city) <> ''
        ORDER BY
          lower(trim(p.city)),
          CASE WHEN p.rating_count > 0 THEN p.rating_sum::float8 / p.rating_count ELSE 0 END DESC,
          p.rating_count DESC,
          pi.is_cover DESC,
          pi.sort_order ASC,
          p.created_at DESC
      )
      SELECT
        cc.name,
        cc.state,
        cc.count,
        cc.min_price_minor,
        cc.currency,
        cv.cover_image_url,
        cv.cover_image_key,
        cv.cover_image_variants
      FROM city_counts cc
      LEFT JOIN city_covers cv
        ON cv.city_key = lower(cc.name)
      ORDER BY cc.count DESC, cc.name ASC
      LIMIT $1
    `;
    const res = await client.query(query, [limit]);
    return res.rows;
  },

  async findByIdsInternal(ids, client = db) {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const res = await client.query(
      `SELECT ${PROPERTY_INTERNAL_COLUMNS}
       FROM properties
       WHERE id = ANY($1::uuid[])`,
      [ids],
    );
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
        `(lower(title) LIKE '%' || $${idx} || '%' ESCAPE '\\' OR lower(city) LIKE '%' || $${idx} || '%' ESCAPE '\\' OR lower(location) LIKE '%' || $${idx} || '%' ESCAPE '\\')`,
      );
      values.push(escaped);
      idx += 1;
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [listRes, countRes] = await Promise.all([
      client.query(
        `SELECT ${PROPERTY_INTERNAL_COLUMNS}
         FROM properties
         ${whereSql}
         ORDER BY created_at DESC, id DESC
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...values, limit, offset],
      ),
      client.query(
        `SELECT count(*)::int AS total FROM properties ${whereSql}`,
        values,
      ),
    ]);

    return {
      rows: listRes.rows,
      total: Number(countRes.rows[0]?.total || 0),
    };
  },

  async listRecommendedServiceLinks(propertyId, eventType = null, client = db) {
    const params = [propertyId];
    let eventSql = '';
    if (eventType) {
      params.push(eventType);
      eventSql = `AND event_type = $${params.length}`;
    }
    const res = await client.query(
      `
        SELECT id, property_id, service_id, event_type, is_preselected, host_note, sort_order
        FROM property_recommended_services
        WHERE property_id = $1
          ${eventSql}
        ORDER BY event_type ASC, sort_order ASC, created_at ASC;
      `,
      params,
    );
    return res.rows;
  },

  async setRecommendedServiceLinks(propertyId, links = [], client = db) {
    await client.query(
      'DELETE FROM property_recommended_services WHERE property_id = $1;',
      [propertyId],
    );
    if (!Array.isArray(links) || links.length === 0) return [];

    const inserted = [];
    for (let i = 0; i < links.length; i += 1) {
      const link = links[i];
      const res = await client.query(
        `
          INSERT INTO property_recommended_services (
            property_id, service_id, event_type, is_preselected, host_note, sort_order
          )
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (property_id, service_id, event_type)
          DO UPDATE SET
            is_preselected = EXCLUDED.is_preselected,
            host_note = EXCLUDED.host_note,
            sort_order = EXCLUDED.sort_order
          RETURNING *;
        `,
        [
          propertyId,
          link.service_id,
          link.event_type,
          Boolean(link.is_preselected),
          link.host_note || '',
          Number.isInteger(link.sort_order) ? link.sort_order : i,
        ],
      );
      inserted.push(res.rows[0]);
    }
    return inserted;
  },
};
