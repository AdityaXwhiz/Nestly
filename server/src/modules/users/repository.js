import { db } from '../../infrastructure/postgres.js';

function escapeLikePattern(str) {
  return String(str).replace(/[%_\\]/g, '\\$&');
}

const USER_PUBLIC_COLUMNS = `
  id, email, role, full_name, first_name, phone, avatar_url,
  status, suspension_reason, suspended_at, created_at, updated_at
`;

/**
 * Users repository: parameterized SQL only.
 * Accepts an optional db client to participate in transactions.
 */
export const usersRepository = {
  /**
   * Insert a new user record.
   * Returns the user row without password_hash or internal keys.
   */
  async createUser(
    { email, role, passwordHash, status = 'ACTIVE', firstName = null, fullName = null },
    client = db,
  ) {
    const query = `
      INSERT INTO users (email, role, password_hash, status, first_name, full_name)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING ${USER_PUBLIC_COLUMNS}
    `;
    const result = await client.query(query, [
      email,
      role,
      passwordHash,
      status,
      firstName,
      fullName,
    ]);
    return result.rows[0];
  },

  /**
   * Find a user by email, including password_hash and token_version for authentication.
   */
  async findByEmail(email, client = db) {
    const query = `
      SELECT ${USER_PUBLIC_COLUMNS}, password_hash, token_version
      FROM users
      WHERE email = $1
    `;
    const result = await client.query(query, [email]);
    return result.rows[0] || null;
  },

  /**
   * Find a user by ID, excluding password_hash and internal avatar_key.
   */
  async findById(id, client = db) {
    const query = `
      SELECT ${USER_PUBLIC_COLUMNS}
      FROM users
      WHERE id = $1
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  /**
   * Internal lookup including password_hash and token_version (for password change).
   */
  async findByIdWithSecrets(id, client = db) {
    const query = `
      SELECT id, email, role, status, password_hash, token_version
      FROM users
      WHERE id = $1
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  /**
   * Internal lookup for existing avatar storage key.
   */
  async findAvatarKeyById(id, client = db) {
    const query = `
      SELECT id, avatar_key, avatar_url
      FROM users
      WHERE id = $1
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  /**
   * Public-safe host identity lookup (strictly excludes email, phone, password_hash).
   */
  async findPublicHostUserById(id, client = db) {
    const query = `
      SELECT id, first_name, full_name, avatar_url, role, status, created_at
      FROM users
      WHERE id = $1
    `;
    const result = await client.query(query, [id]);
    return result.rows[0] || null;
  },

  /**
   * Lightweight lookup used by authN status/role/token_version cache fallback.
   */
  async findAuthStateById(id, client = db) {
    const query = `
      SELECT id, role, status, token_version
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

  async updateProfile(id, { updateFullName = false, fullName = null, firstName = null, updatePhone = false, phone = null }, client = db) {
    const sets = [];
    const params = [];

    if (updateFullName) {
      params.push(fullName);
      sets.push(`full_name = $${params.length}`);
      params.push(firstName);
      sets.push(`first_name = $${params.length}`);
    }

    if (updatePhone) {
      params.push(phone);
      sets.push(`phone = $${params.length}`);
    }

    if (sets.length === 0) {
      return this.findById(id, client);
    }

    sets.push('updated_at = now()');
    params.push(id);

    const query = `
      UPDATE users
      SET ${sets.join(', ')}
      WHERE id = $${params.length}
      RETURNING ${USER_PUBLIC_COLUMNS}
    `;
    const result = await client.query(query, params);
    return result.rows[0] || null;
  },

  async updateAvatar(id, { avatarKey, avatarUrl }, client = db) {
    const query = `
      UPDATE users
      SET avatar_key = $1,
          avatar_url = $2,
          updated_at = now()
      WHERE id = $3
      RETURNING ${USER_PUBLIC_COLUMNS}
    `;
    const result = await client.query(query, [avatarKey, avatarUrl, id]);
    return result.rows[0] || null;
  },

  async updatePasswordAndBumpTokenVersion(id, passwordHash, client = db) {
    const query = `
      UPDATE users
      SET password_hash = $1,
          token_version = token_version + 1,
          updated_at = now()
      WHERE id = $2
      RETURNING id, role, status, token_version
    `;
    const result = await client.query(query, [passwordHash, id]);
    return result.rows[0] || null;
  },

  async createPendingAvatarUpload({ userId, key, contentType, sizeBytes }, client = db) {
    const query = `
      INSERT INTO user_avatar_uploads (user_id, key, content_type, size_bytes, status)
      VALUES ($1, $2, $3, $4, 'PENDING')
      RETURNING id, user_id, key, content_type, size_bytes, status, created_at
    `;
    const result = await client.query(query, [userId, key, contentType, sizeBytes]);
    return result.rows[0];
  },

  async findAvatarUploadById(uploadId, userId, client = db) {
    const query = `
      SELECT id, user_id, key, content_type, size_bytes, status, created_at
      FROM user_avatar_uploads
      WHERE id = $1 AND user_id = $2
    `;
    const result = await client.query(query, [uploadId, userId]);
    return result.rows[0] || null;
  },

  async findAvatarUploadByKey(key, userId, client = db) {
    const query = `
      SELECT id, user_id, key, content_type, size_bytes, status, created_at
      FROM user_avatar_uploads
      WHERE key = $1 AND user_id = $2
      ORDER BY created_at DESC
      LIMIT 1
    `;
    const result = await client.query(query, [key, userId]);
    return result.rows[0] || null;
  },

  async markAvatarUploadReady(uploadId, client = db) {
    const query = `
      UPDATE user_avatar_uploads
      SET status = 'READY'
      WHERE id = $1
      RETURNING id, status
    `;
    const result = await client.query(query, [uploadId]);
    return result.rows[0] || null;
  },

  async deleteAvatarUpload(uploadId, client = db) {
    const query = `DELETE FROM user_avatar_uploads WHERE id = $1`;
    await client.query(query, [uploadId]);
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
        SELECT ${USER_PUBLIC_COLUMNS}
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
      'SELECT id, first_name, full_name, avatar_url FROM users WHERE id = ANY($1::uuid[]);',
      [userIds],
    );
    return res.rows;
  },

  async findPublicParticipantsByIds(userIds, client = db) {
    if (!userIds || userIds.length === 0) {
      return [];
    }
    const res = await client.query(
      'SELECT id, first_name, full_name, avatar_url, role FROM users WHERE id = ANY($1::uuid[]);',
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
          token_version = CASE WHEN $1 = 'SUSPENDED' THEN token_version + 1 ELSE token_version END,
          updated_at = now()
      WHERE id = $4
      RETURNING ${USER_PUBLIC_COLUMNS}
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
