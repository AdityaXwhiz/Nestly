/**
 * Migration 023: Step 14B — Admin moderation & immutable audit logging
 * - Adds users.status ('ACTIVE' | 'SUSPENDED'), suspension_reason, suspended_at
 * - Extends properties.status & services.status with 'SUSPENDED' + suspension_reason
 * - Extends audit_logs with actor_role, before_state, after_state, reason, request_id & search indexes
 * - Drops ON DELETE SET NULL mutating FK on audit_logs.actor_id and enforces append-only via BEFORE UPDATE OR DELETE trigger
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    -- 1. Users status & suspension metadata
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ACTIVE',
      ADD COLUMN IF NOT EXISTS suspension_reason text,
      ADD COLUMN IF NOT EXISTS suspended_at timestamptz;

    ALTER TABLE users
      DROP CONSTRAINT IF EXISTS users_status_check;

    ALTER TABLE users
      ADD CONSTRAINT users_status_check
      CHECK (status IN ('ACTIVE', 'SUSPENDED'));

    CREATE INDEX IF NOT EXISTS idx_users_role_status
      ON users (role, status, created_at DESC);

    -- 2. Properties & Services moderation status ('SUSPENDED') + suspension_reason
    ALTER TABLE properties
      ADD COLUMN IF NOT EXISTS suspension_reason text;

    ALTER TABLE properties
      DROP CONSTRAINT IF EXISTS properties_status_check;

    ALTER TABLE properties
      ADD CONSTRAINT properties_status_check
      CHECK (status IN ('ACTIVE', 'INACTIVE', 'DRAFT', 'DELETED', 'SUSPENDED'));

    ALTER TABLE services
      ADD COLUMN IF NOT EXISTS suspension_reason text;

    ALTER TABLE services
      DROP CONSTRAINT IF EXISTS services_status_check;

    ALTER TABLE services
      ADD CONSTRAINT services_status_check
      CHECK (status IN ('ACTIVE', 'INACTIVE', 'DRAFT', 'DELETED', 'SUSPENDED'));

    -- 3. Audit logs enrichment & append-only immutability trigger
    ALTER TABLE audit_logs
      DROP CONSTRAINT IF EXISTS audit_logs_actor_id_fkey;

    ALTER TABLE audit_logs
      ADD COLUMN IF NOT EXISTS actor_role text,
      ADD COLUMN IF NOT EXISTS before_state jsonb,
      ADD COLUMN IF NOT EXISTS after_state jsonb,
      ADD COLUMN IF NOT EXISTS reason text,
      ADD COLUMN IF NOT EXISTS request_id text;

    CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created
      ON audit_logs (actor_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created
      ON audit_logs (action, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_audit_logs_request_id
      ON audit_logs (request_id)
      WHERE request_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
      ON audit_logs (created_at DESC);

    CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
    RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'audit_logs is append-only; % operations are prohibited', TG_OP
        USING ERRCODE = '42501';
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON audit_logs;

    CREATE TRIGGER trg_audit_logs_append_only
      BEFORE UPDATE OR DELETE
      ON audit_logs
      FOR EACH ROW
      EXECUTE FUNCTION prevent_audit_log_mutation();
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON audit_logs;
    DROP FUNCTION IF EXISTS prevent_audit_log_mutation();

    DROP INDEX IF EXISTS idx_audit_logs_created_at;
    DROP INDEX IF EXISTS idx_audit_logs_request_id;
    DROP INDEX IF EXISTS idx_audit_logs_action_created;
    DROP INDEX IF EXISTS idx_audit_logs_actor_created;

    ALTER TABLE audit_logs
      DROP COLUMN IF EXISTS request_id,
      DROP COLUMN IF EXISTS reason,
      DROP COLUMN IF EXISTS after_state,
      DROP COLUMN IF EXISTS before_state,
      DROP COLUMN IF EXISTS actor_role;

    ALTER TABLE audit_logs
      ADD CONSTRAINT audit_logs_actor_id_fkey
      FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL;

    ALTER TABLE services
      DROP CONSTRAINT IF EXISTS services_status_check;

    ALTER TABLE services
      ADD CONSTRAINT services_status_check
      CHECK (status IN ('ACTIVE', 'INACTIVE', 'DRAFT', 'DELETED'));

    ALTER TABLE services
      DROP COLUMN IF EXISTS suspension_reason;

    ALTER TABLE properties
      DROP CONSTRAINT IF EXISTS properties_status_check;

    ALTER TABLE properties
      ADD CONSTRAINT properties_status_check
      CHECK (status IN ('ACTIVE', 'INACTIVE', 'DRAFT', 'DELETED'));

    ALTER TABLE properties
      DROP COLUMN IF EXISTS suspension_reason;

    DROP INDEX IF EXISTS idx_users_role_status;

    ALTER TABLE users
      DROP CONSTRAINT IF EXISTS users_status_check;

    ALTER TABLE users
      DROP COLUMN IF EXISTS suspended_at,
      DROP COLUMN IF EXISTS suspension_reason,
      DROP COLUMN IF EXISTS status;
  `);
};
