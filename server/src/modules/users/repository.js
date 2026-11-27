import { db } from '../../infrastructure/postgres.js';

function escapeLikePattern(str) {
  return String(str).replace(/[%_\\]/g, '\\$&');
}

/**
 * Users repository: parameterized SQL only.
 * Accepts an optional db client to participate in transactions.
 */
export const usersRepository = {
  /**
   * Insert a new user record.
   * Returns the user row without password_hash.
   */
  async createUser({ email, role, passwordHash, status = 'ACTIVE', firstName = null }, client = db) {
    const query = `
      INSERT INTO users (email, role, password_hash, status, first_name)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id, email, role, first_name, status, suspension_reason, suspended_at, created_at, updated_at
    `;
    const result = await client.query(query, [email, role, passwordHash, status, firstName]);
    return result.rows[0];
  },

  /**
   * Find a user by email, including password_hash for authentication.
   */
  async findByEmail(email, client = db) {
    const query = `
      SELECT id, email, role, first_name, status, suspension_reason, suspended_at, password_hash, created_at, updated_at
      FROM users
      WHERE email = $1
    `;
    const result = await client.query(query, [email]);
    return result.rows[0] || null;
  },

  /**
   * Find a user by ID, excluding password_hash.
   */
  async findById(id, client = db) {
    const query = `
      SELECT id, email, role, first_name, status, suspension_reason, suspended_at, created_at, updated_at
      FROM users
      WHERE id = $1
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  /**
   * Lightweight lookup used by authN status/role cache fallback.
   */
  async findAuthStateById(id, client = db) {
    const query = `
      SELECT id, role, status
      FROM users
      WHERE id = $1
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async findByIdForUpdate(id, client = db) {
    const query = `
      SELECT id, email, role, status, suspension_reason, suspended_at, created_at, updated_at
      FROM users
      WHERE id = $1
      FOR UPDATE
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  async listUsers({ role, status, search, limit = 20, offset = 0 } = {}, client = db) {
    const whereClauses = [];
    const params = [];

    if (role) {
      params.push(role);
      whereClauses.push(`role = $${params.length}`);
    }
    if (status) {
      params.push(status);
      whereClauses.push(`status = $${params.length}`);
    }
    if (search) {
      params.push(`%${escapeLikePattern(search.trim())}%`);
      whereClauses.push(`email ILIKE $${params.length} ESCAPE '\\'`);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    const countRes = await client.query(
      `SELECT count(*)::int AS total FROM users ${whereSql}`,
      params,
    );
    const total = countRes.rows[0]?.total || 0;

    params.push(limit);
    const limitParam = `$${params.length}`;
    params.push(offset);
    const offsetParam = `$${params.length}`;

    const listRes = await client.query(
      `
        SELECT id, email, role, first_name, status, suspension_reason, suspended_at, created_at, updated_at
        FROM users
        ${whereSql}
        ORDER BY created_at DESC, id DESC
        LIMIT ${limitParam} OFFSET ${offsetParam}
      `,
      params,
    );

    return {
      users: listRes.rows,
      total,
    };
  },

  async findFirstNamesByIds(userIds, client = db) {
    if (!userIds || userIds.length === 0) {
      return [];
    }
    const res = await client.query(
      'SELECT id, first_name FROM users WHERE id = ANY($1::uuid[]);',
      [userIds],
    );
    return res.rows;
  },

  async updateUserStatus(
    id,
    { status, suspensionReason = null, suspendedAt = null },
    client = db,
  ) {
    const query = `
      UPDATE users
      SET status = $1,
          suspension_reason = $2,
          suspended_at = $3,
          updated_at = now()
      WHERE id = $4
      RETURNING id, email, role, status, suspension_reason, suspended_at, created_at, updated_at
    `;
    const result = await client.query(query, [status, suspensionReason, suspendedAt, id]);
    return result.rows[0] || null;
  },

  /**
   * Delete a user by ID (useful for tests and cleanup).
   */
  async deleteById(id, client = db) {
    const query = `
      DELETE FROM users
      WHERE id = $1
      RETURNING id
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },
};
