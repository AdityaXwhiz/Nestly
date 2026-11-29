import { db } from '../../infrastructure/postgres.js';

/**
 * Refresh tokens repository: parameterized SQL only.
 * Only SHA-256 hashes of opaque 256-bit tokens are ever stored.
 */
export const refreshTokenRepository = {
  async createToken(
    { userId, familyId, tokenHash, createdAt = new Date(), expiresAt, userAgent = null, ip = null },
    client = db,
  ) {
    const query = `
      INSERT INTO refresh_tokens (
        user_id, family_id, token_hash, created_at, expires_at, user_agent, ip
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, user_id, family_id, token_hash, created_at, expires_at, revoked_at, replaced_by, user_agent, ip
    `;
    const res = await client.query(query, [
      userId,
      familyId,
      tokenHash,
      createdAt,
      expiresAt,
      userAgent ? String(userAgent).slice(0, 512) : null,
      ip ? String(ip).slice(0, 128) : null,
    ]);
    return res.rows[0];
  },

  async findByHashForUpdate(tokenHash, client = db) {
    const query = `
      SELECT id, user_id, family_id, token_hash, created_at, expires_at, revoked_at, replaced_by, user_agent, ip
      FROM refresh_tokens
      WHERE token_hash = $1
      FOR UPDATE
    `;
    const res = await client.query(query, [tokenHash]);
    return res.rows[0] || null;
  },

  async findByHash(tokenHash, client = db) {
    const query = `
      SELECT id, user_id, family_id, token_hash, created_at, expires_at, revoked_at, replaced_by, user_agent, ip
      FROM refresh_tokens
      WHERE token_hash = $1
    `;
    const res = await client.query(query, [tokenHash]);
    return res.rows[0] || null;
  },

  async findById(id, client = db) {
    const query = `
      SELECT id, user_id, family_id, token_hash, created_at, expires_at, revoked_at, replaced_by
      FROM refresh_tokens
      WHERE id = $1
    `;
    const res = await client.query(query, [id]);
    return res.rows[0] || null;
  },

  async getFamilyCreatedAt(familyId, client = db) {
    const query = `
      SELECT MIN(created_at) AS family_created_at
      FROM refresh_tokens
      WHERE family_id = $1
    `;
    const res = await client.query(query, [familyId]);
    return res.rows[0]?.family_created_at || null;
  },

  async markRotated(id, { replacedById, revokedAt = new Date() }, client = db) {
    const query = `
      UPDATE refresh_tokens
      SET revoked_at = $2,
          replaced_by = $3
      WHERE id = $1
        AND revoked_at IS NULL
      RETURNING id, family_id, revoked_at, replaced_by
    `;
    const res = await client.query(query, [id, revokedAt, replacedById]);
    return res.rows[0] || null;
  },

  async revokeById(id, revokedAt = new Date(), client = db) {
    const query = `
      UPDATE refresh_tokens
      SET revoked_at = COALESCE(revoked_at, $2)
      WHERE id = $1
      RETURNING id, family_id, revoked_at
    `;
    const res = await client.query(query, [id, revokedAt]);
    return res.rows[0] || null;
  },

  async revokeFamily(familyId, revokedAt = new Date(), client = db) {
    const query = `
      UPDATE refresh_tokens
      SET revoked_at = COALESCE(revoked_at, $2)
      WHERE family_id = $1
        AND revoked_at IS NULL
    `;
    const res = await client.query(query, [familyId, revokedAt]);
    return res.rowCount || 0;
  },

  async revokeAllForUser(userId, revokedAt = new Date(), client = db) {
    const query = `
      UPDATE refresh_tokens
      SET revoked_at = COALESCE(revoked_at, $2)
      WHERE user_id = $1
        AND revoked_at IS NULL
    `;
    const res = await client.query(query, [userId, revokedAt]);
    return res.rowCount || 0;
  },

  async listByFamily(familyId, client = db) {
    const query = `
      SELECT id, user_id, family_id, created_at, expires_at, revoked_at, replaced_by
      FROM refresh_tokens
      WHERE family_id = $1
      ORDER BY created_at ASC
    `;
    const res = await client.query(query, [familyId]);
    return res.rows;
  },
};
