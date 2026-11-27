/**
 * Migration 024: Step 14C — Reviews for completed bookings & listing rating aggregates
 * - Adds optional users.first_name (for public first-name-only reviewer display)
 * - Adds atomic rating_sum and rating_count columns to properties and services
 * - Replaces 4-column unique constraint on reviews with UNIQUE (order_item_id)
 * - Adds review status ('VISIBLE' | 'HIDDEN' | 'DELETED') + admin moderation columns
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    -- 1. Optional first_name on users (never expose email on public reviews)
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS first_name text;

    -- 2. Listing rating aggregates (updated atomically in SQL inside review transactions)
    ALTER TABLE properties
      ADD COLUMN IF NOT EXISTS rating_sum bigint NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS rating_count integer NOT NULL DEFAULT 0;

    ALTER TABLE properties
      DROP CONSTRAINT IF EXISTS properties_rating_sum_check,
      DROP CONSTRAINT IF EXISTS properties_rating_count_check;

    ALTER TABLE properties
      ADD CONSTRAINT properties_rating_sum_check CHECK (rating_sum >= 0),
      ADD CONSTRAINT properties_rating_count_check CHECK (rating_count >= 0);

    ALTER TABLE services
      ADD COLUMN IF NOT EXISTS rating_sum bigint NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS rating_count integer NOT NULL DEFAULT 0;

    ALTER TABLE services
      DROP CONSTRAINT IF EXISTS services_rating_sum_check,
      DROP CONSTRAINT IF EXISTS services_rating_count_check;

    ALTER TABLE services
      ADD CONSTRAINT services_rating_sum_check CHECK (rating_sum >= 0),
      ADD CONSTRAINT services_rating_count_check CHECK (rating_count >= 0);

    -- 3. Reviews table: bind to order_item_id uniquely & support visibility/moderation status
    ALTER TABLE reviews
      DROP CONSTRAINT IF EXISTS reviews_user_id_order_id_resource_type_resource_id_key;

    ALTER TABLE reviews
      ADD COLUMN IF NOT EXISTS order_item_id uuid REFERENCES order_items(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'VISIBLE',
      ADD COLUMN IF NOT EXISTS hidden_reason text,
      ADD COLUMN IF NOT EXISTS hidden_at timestamptz,
      ADD COLUMN IF NOT EXISTS hidden_by uuid;

    -- Backfill order_item_id if any legacy rows exist without one
    UPDATE reviews r
    SET order_item_id = oi.id
    FROM order_items oi
    WHERE r.order_item_id IS NULL
      AND oi.order_id = r.order_id
      AND oi.resource_type = r.resource_type
      AND oi.resource_id = r.resource_id;

    ALTER TABLE reviews
      ALTER COLUMN order_item_id SET NOT NULL;

    ALTER TABLE reviews
      DROP CONSTRAINT IF EXISTS reviews_order_item_id_key,
      DROP CONSTRAINT IF EXISTS reviews_status_check;

    ALTER TABLE reviews
      ADD CONSTRAINT reviews_order_item_id_key UNIQUE (order_item_id),
      ADD CONSTRAINT reviews_status_check CHECK (status IN ('VISIBLE', 'HIDDEN', 'DELETED'));

    CREATE INDEX IF NOT EXISTS idx_reviews_resource_visible
      ON reviews (resource_type, resource_id, created_at DESC, id DESC)
      WHERE status = 'VISIBLE';

    CREATE INDEX IF NOT EXISTS idx_reviews_user_created
      ON reviews (user_id, created_at DESC);
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_reviews_user_created;
    DROP INDEX IF EXISTS idx_reviews_resource_visible;

    ALTER TABLE reviews
      DROP CONSTRAINT IF EXISTS reviews_status_check,
      DROP CONSTRAINT IF EXISTS reviews_order_item_id_key;

    ALTER TABLE reviews
      DROP COLUMN IF EXISTS hidden_by,
      DROP COLUMN IF EXISTS hidden_at,
      DROP COLUMN IF EXISTS hidden_reason,
      DROP COLUMN IF EXISTS status,
      DROP COLUMN IF EXISTS order_item_id;

    ALTER TABLE reviews
      ADD CONSTRAINT reviews_user_id_order_id_resource_type_resource_id_key
      UNIQUE (user_id, order_id, resource_type, resource_id);

    ALTER TABLE services
      DROP CONSTRAINT IF EXISTS services_rating_count_check,
      DROP CONSTRAINT IF EXISTS services_rating_sum_check;

    ALTER TABLE services
      DROP COLUMN IF EXISTS rating_count,
      DROP COLUMN IF EXISTS rating_sum;

    ALTER TABLE properties
      DROP CONSTRAINT IF EXISTS properties_rating_count_check,
      DROP CONSTRAINT IF EXISTS properties_rating_sum_check;

    ALTER TABLE properties
      DROP COLUMN IF EXISTS rating_count,
      DROP COLUMN IF EXISTS rating_sum;

    ALTER TABLE users
      DROP COLUMN IF EXISTS first_name;
  `);
};
