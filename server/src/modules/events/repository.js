import { db } from '../../infrastructure/postgres.js';

const EVENT_RETURNING = `
  id,
  customer_id,
  name,
  event_type,
  lower(during) AS start_at,
  upper(during) AS end_at,
  guest_count,
  notes,
  status,
  created_at,
  updated_at
`;

export const eventsRepository = {
  async createEvent(
    { customerId, name, eventType, during, guestCount, notes = null, status = 'PLANNED' },
    client = db,
  ) {
    const res = await client.query(
      `INSERT INTO events (customer_id, name, event_type, during, guest_count, notes, status)
       VALUES ($1, $2, $3, $4::tstzrange, $5, $6, $7)
       RETURNING ${EVENT_RETURNING}`,
      [customerId, name, eventType, during, guestCount, notes, status],
    );
    return res.rows[0];
  },

  async findById(id, client = db) {
    const res = await client.query(
      `SELECT ${EVENT_RETURNING}
       FROM events
       WHERE id = $1`,
      [id],
    );
    return res.rows[0] || null;
  },

  async listByCustomerId(customerId, { event_type, status, limit = 20, offset = 0 } = {}, client = db) {
    const conditions = ['customer_id = $1'];
    const values = [customerId];
    let paramIndex = 2;

    if (event_type) {
      conditions.push(`event_type = $${paramIndex}`);
      values.push(event_type);
      paramIndex++;
    }

    if (status) {
      conditions.push(`status = $${paramIndex}`);
      values.push(status);
      paramIndex++;
    }

    const whereClause = conditions.join(' AND ');

    const listPromise = client.query(
      `SELECT ${EVENT_RETURNING}
       FROM events
       WHERE ${whereClause}
       ORDER BY created_at DESC, id DESC
       LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...values, limit, offset],
    );

    const countPromise = client.query(
      `SELECT count(*)::int AS total
       FROM events
       WHERE ${whereClause}`,
      values,
    );

    const [listRes, countRes] = await Promise.all([listPromise, countPromise]);
    return {
      rows: listRes.rows,
      total: Number(countRes.rows[0]?.total || 0),
    };
  },

  async updateEvent(id, fields, client = db) {
    const setClauses = [];
    const values = [];
    let paramIndex = 1;

    const scalarMap = {
      name: 'name',
      event_type: 'event_type',
      guest_count: 'guest_count',
      notes: 'notes',
      status: 'status',
    };

    for (const [key, col] of Object.entries(scalarMap)) {
      if (fields[key] !== undefined) {
        setClauses.push(`${col} = $${paramIndex}`);
        values.push(fields[key]);
        paramIndex++;
      }
    }

    if (fields.duringRange !== undefined) {
      setClauses.push(`during = $${paramIndex}::tstzrange`);
      values.push(fields.duringRange);
      paramIndex++;
    }

    if (setClauses.length === 0) {
      return this.findById(id, client);
    }

    setClauses.push('updated_at = now()');
    values.push(id);

    const res = await client.query(
      `UPDATE events
       SET ${setClauses.join(', ')}
       WHERE id = $${paramIndex}
       RETURNING ${EVENT_RETURNING}`,
      values,
    );
    return res.rows[0] || null;
  },

  async deleteById(id, client = db) {
    const res = await client.query('DELETE FROM events WHERE id = $1 RETURNING id', [id]);
    return res.rows[0] || null;
  },
};
