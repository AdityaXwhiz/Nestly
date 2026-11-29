/**
 * Migration 028: Frontend V2 Phase 1 — Refresh tokens table for httpOnly cookie
 * rotation, family reuse detection, 10s grace window, idle (7d) & absolute (30d) expiry.
 *
 * Only the SHA-256 hash of each opaque 256-bit random token is stored.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      family_id uuid NOT NULL,
      token_hash text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      replaced_by uuid REFERENCES refresh_tokens(id) ON DELETE SET NULL,
      user_agent text,
      ip text
    );

    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id
      ON refresh_tokens (user_id)
      WHERE revoked_at IS NULL;

    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family_id
      ON refresh_tokens (family_id, created_at ASC);

    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expires_at
      ON refresh_tokens (expires_at);
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS refresh_tokens CASCADE;
  `);
};
