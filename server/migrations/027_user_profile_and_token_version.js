/**
 * Migration 027: Frontend V2 Phase 0.6 — User profile fields (full_name, phone,
 * avatar_key, avatar_url), token_version for password-change revocation, and
 * user_avatar_uploads for the two-prefix presigned avatar upload flow.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS full_name text,
      ADD COLUMN IF NOT EXISTS phone text,
      ADD COLUMN IF NOT EXISTS avatar_key text,
      ADD COLUMN IF NOT EXISTS avatar_url text,
      ADD COLUMN IF NOT EXISTS token_version int NOT NULL DEFAULT 0;

    ALTER TABLE users
      DROP CONSTRAINT IF EXISTS users_token_version_nonnegative;

    ALTER TABLE users
      ADD CONSTRAINT users_token_version_nonnegative
        CHECK (token_version >= 0);

    -- Backfill full_name from existing first_name where present
    UPDATE users
    SET full_name = first_name
    WHERE full_name IS NULL
      AND first_name IS NOT NULL
      AND trim(first_name) <> '';

    -- Pending/confirmed avatar uploads (mirrors two-prefix presigned flow)
    CREATE TABLE IF NOT EXISTS user_avatar_uploads (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key text NOT NULL,
      content_type text NOT NULL,
      size_bytes bigint NOT NULL CHECK (size_bytes > 0),
      status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'READY', 'FAILED')),
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS idx_user_avatar_uploads_user_status
      ON user_avatar_uploads (user_id, status, created_at DESC);
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS user_avatar_uploads CASCADE;

    ALTER TABLE users
      DROP CONSTRAINT IF EXISTS users_token_version_nonnegative,
      DROP COLUMN IF EXISTS token_version,
      DROP COLUMN IF EXISTS avatar_url,
      DROP COLUMN IF EXISTS avatar_key,
      DROP COLUMN IF EXISTS phone,
      DROP COLUMN IF EXISTS full_name;
  `);
};
