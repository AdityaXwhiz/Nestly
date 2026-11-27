import { db } from '../../infrastructure/postgres.js';

/**
 * Escapes characters with special meaning in SQL LIKE patterns (_, %, \).
 */
export function escapeLikePattern(str) {
  return str.replace(/[%_\\]/g, '\\$&');
}

export const propertiesRepository = {
  async createProperty(
    {
      hostId,
      title,
      description,
      location,
      capacity,
      pricingMinor,
      currency,
      status,
      supportedEventTypes = [],
    },
    client = db,
  ) {
    const query = `
      INSERT INTO properties (
        host_id, title, description, location, capacity, pricing_minor, currency, status, supported_event_types
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::text[])
      RETURNING id, host_id, title, description, location, capacity, pricing_minor, currency, status, suspension_reason, supported_event_types, rating_sum, rating_count, version, created_at, updated_at
    `;
    const result = await client.query(query, [
      hostId,
      title,
      description,
      location,
      capacity,
      pricingMinor,
      currency || 'INR',
      status || 'ACTIVE',
      supportedEventTypes,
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
      capacity: 'capacity',
      pricing_minor: 'pricing_minor',
      currency: 'currency',
      status: 'status',
      supported_event_types: 'supported_event_types',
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
      UPDATE properties
      SET ${setClauses.join(', ')}
      WHERE id = $${paramIndex}
      RETURNING id, host_id, title, description, location, capacity, pricing_minor, currency, status, suspension_reason, supported_event_types, rating_sum, rating_count, version, created_at, updated_at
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
      RETURNING id, host_id, title, description, location, capacity, pricing_minor, currency, status, suspension_reason, supported_event_types, rating_sum, rating_count, version, created_at, updated_at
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
      RETURNING id, host_id, title, description, location, capacity, pricing_minor, currency, status, suspension_reason, supported_event_types, rating_sum, rating_count, version, created_at, updated_at
    `;
    const result = await client.query(query, [sumDelta, countDelta, id]);
    return result.rows[0] || null;
  },

  async bumpPropertyVersion(id, client = db) {
    const query = `
      UPDATE properties
      SET updated_at = now()
      WHERE id = $1
      RETURNING id, host_id, title, description, location, capacity, pricing_minor, currency, status, suspension_reason, supported_event_types, rating_sum, rating_count, version, created_at, updated_at
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findById(id, client = db) {
    const query = `
      SELECT id, host_id, title, description, location, capacity, pricing_minor, currency, status, suspension_reason, supported_event_types, rating_sum, rating_count, version, created_at, updated_at
      FROM properties
      WHERE id = $1
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findByIdForUpdate(id, client = db) {
    const query = `
      SELECT id, host_id, title, description, location, capacity, pricing_minor, currency, status, suspension_reason, supported_event_types, rating_sum, rating_count, version, created_at, updated_at
      FROM properties
      WHERE id = $1
      FOR UPDATE
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findActiveById(id, client = db) {
    const query = `
      SELECT id, host_id, title, description, location, capacity, pricing_minor, currency, status, supported_event_types, rating_sum, rating_count, version, created_at, updated_at
      FROM properties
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

    if (filters.location) {
      const escaped = escapeLikePattern(filters.location.trim().toLowerCase());
      conditions.push(`lower(location) LIKE $${paramIndex} || '%' ESCAPE '\\'`);
      values.push(escaped);
      paramIndex++;
    }

    if (filters.min_capacity !== undefined) {
      conditions.push(`capacity >= $${paramIndex}`);
      values.push(filters.min_capacity);
      paramIndex++;
    }

    if (filters.max_price !== undefined) {
      conditions.push(`pricing_minor <= $${paramIndex}`);
      values.push(filters.max_price);
      paramIndex++;
    }

    if (filters.min_rating !== undefined) {
      conditions.push(`rating_count > 0 AND (rating_sum::float8 / rating_count) >= $${paramIndex}`);
      values.push(Number(filters.min_rating));
      paramIndex++;
    }

    if (filters.event_type) {
      conditions.push(`supported_event_types @> ARRAY[$${paramIndex}]::text[]`);
      values.push(filters.event_type);
      paramIndex++;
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
      paramIndex++;
      values.push(amenityNames.length);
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
      orderBySql = 'ORDER BY pricing_minor ASC, created_at DESC, id DESC';
    } else if (filters.sort === 'price_desc') {
      orderBySql = 'ORDER BY pricing_minor DESC, created_at DESC, id DESC';
    }

    values.push(limit);
    const limitParam = `$${paramIndex++}`;
    values.push(offset);
    const offsetParam = `$${paramIndex++}`;

    const query = `
      SELECT id, host_id, title, description, location, capacity, pricing_minor, currency, status, supported_event_types, rating_sum, rating_count, version, created_at, updated_at
      FROM properties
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

    if (filters.location) {
      const escaped = escapeLikePattern(filters.location.trim().toLowerCase());
      conditions.push(`lower(location) LIKE $${paramIndex} || '%' ESCAPE '\\'`);
      values.push(escaped);
      paramIndex++;
    }

    if (filters.min_capacity !== undefined) {
      conditions.push(`capacity >= $${paramIndex}`);
      values.push(filters.min_capacity);
      paramIndex++;
    }

    if (filters.max_price !== undefined) {
      conditions.push(`pricing_minor <= $${paramIndex}`);
      values.push(filters.max_price);
      paramIndex++;
    }

    if (filters.min_rating !== undefined) {
      conditions.push(`rating_count > 0 AND (rating_sum::float8 / rating_count) >= $${paramIndex}`);
      values.push(Number(filters.min_rating));
      paramIndex++;
    }

    if (filters.event_type) {
      conditions.push(`supported_event_types @> ARRAY[$${paramIndex}]::text[]`);
      values.push(filters.event_type);
      paramIndex++;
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
      paramIndex++;
      values.push(amenityNames.length);
      paramIndex++;
    }

    const query = `
      SELECT count(*)::int AS total
      FROM properties
      WHERE ${conditions.join(' AND ')}
    `;

    const result = await client.query(query, values);
    return result.rows[0].total;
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
      paramIndex++;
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
      SELECT id, host_id, title, description, location, capacity, pricing_minor, currency, status, suspension_reason, supported_event_types, rating_sum, rating_count, version, created_at, updated_at
      FROM properties
      WHERE host_id = $1
      ORDER BY created_at DESC, id DESC;
    `;
    const res = await client.query(query, [hostId]);
    return res.rows;
  },
};
