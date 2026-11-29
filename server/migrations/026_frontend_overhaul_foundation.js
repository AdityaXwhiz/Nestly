/**
 * Migration 026: Phase F0 — Catalog enrichment, service images & cover ordering,
 * favorites, notification read state, and availability block reason.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    -- 1. Properties: property_type, city, state, coordinates, highlights
    ALTER TABLE properties
      ADD COLUMN IF NOT EXISTS property_type text NOT NULL DEFAULT 'villa',
      ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS state text NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS latitude double precision,
      ADD COLUMN IF NOT EXISTS longitude double precision,
      ADD COLUMN IF NOT EXISTS highlights text[] NOT NULL DEFAULT '{}';

    -- Backfill city from location where city is blank
    UPDATE properties
    SET city = location
    WHERE trim(city) = '' AND trim(location) <> '';

    ALTER TABLE properties
      DROP CONSTRAINT IF EXISTS properties_property_type_check,
      DROP CONSTRAINT IF EXISTS properties_coordinates_check;

    ALTER TABLE properties
      ADD CONSTRAINT properties_property_type_check
        CHECK (property_type IN (
          'villa', 'farmhouse', 'banquet_hall', 'rooftop', 'beachfront',
          'heritage', 'garden', 'resort', 'studio', 'loft'
        )),
      ADD CONSTRAINT properties_coordinates_check
        CHECK (
          (latitude IS NULL AND longitude IS NULL)
          OR (
            latitude IS NOT NULL AND longitude IS NOT NULL
            AND latitude BETWEEN -90 AND 90
            AND longitude BETWEEN -180 AND 180
          )
        );

    CREATE INDEX IF NOT EXISTS idx_properties_status_property_type
      ON properties (status, property_type);
    CREATE INDEX IF NOT EXISTS idx_properties_status_lower_city
      ON properties (status, lower(city));
    CREATE INDEX IF NOT EXISTS idx_properties_status_geo
      ON properties (status, latitude, longitude)
      WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

    -- 2. Property images: cover flag + partial unique cover constraint
    ALTER TABLE property_images
      ADD COLUMN IF NOT EXISTS is_cover boolean NOT NULL DEFAULT false;

    WITH first_ready AS (
      SELECT DISTINCT ON (property_id) id
      FROM property_images
      WHERE status = 'READY'
      ORDER BY property_id, sort_order ASC, created_at ASC, id ASC
    )
    UPDATE property_images pi
    SET is_cover = true
    FROM first_ready fr
    WHERE pi.id = fr.id
      AND NOT EXISTS (
        SELECT 1 FROM property_images existing
        WHERE existing.property_id = pi.property_id AND existing.is_cover = true
      );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_property_images_cover
      ON property_images (property_id)
      WHERE is_cover = true;

    -- 3. Services: extended categories, tags, and included_items
    ALTER TABLE services
      DROP CONSTRAINT IF EXISTS services_category_check;

    ALTER TABLE services
      ADD CONSTRAINT services_category_check
        CHECK (category IN (
          'catering', 'decoration', 'cake', 'photography', 'videography',
          'music', 'music_and_dj', 'live_entertainment', 'makeup_and_mehendi',
          'lighting_and_sound', 'rentals', 'transport', 'other'
        ));

    ALTER TABLE services
      ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS included_items text[] NOT NULL DEFAULT '{}';

    CREATE INDEX IF NOT EXISTS idx_services_tags_gin
      ON services USING GIN (tags);

    -- 4. Service images (mirrors property_images + cover flag)
    CREATE TABLE IF NOT EXISTS service_images (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
      key text NOT NULL,
      url text,
      caption text,
      sort_order int NOT NULL DEFAULT 0,
      is_cover boolean NOT NULL DEFAULT false,
      status text NOT NULL DEFAULT 'PENDING',
      content_type text NOT NULL,
      size_bytes bigint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_service_images_key UNIQUE (key),
      CONSTRAINT chk_service_images_status CHECK (status IN ('PENDING', 'READY', 'FAILED')),
      CONSTRAINT chk_service_images_content_type CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
      CONSTRAINT chk_service_images_size_bytes CHECK (size_bytes >= 0 AND size_bytes <= 5242880)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_service_images_cover
      ON service_images (service_id)
      WHERE is_cover = true;
    CREATE INDEX IF NOT EXISTS idx_service_images_pending_created
      ON service_images (created_at)
      WHERE status = 'PENDING';
    CREATE INDEX IF NOT EXISTS idx_service_images_service_ready
      ON service_images (service_id, is_cover DESC, sort_order ASC, created_at ASC)
      WHERE status = 'READY';

    -- 5. Favorites (saved properties & services per user)
    CREATE TABLE IF NOT EXISTS favorites (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resource_type text NOT NULL CHECK (resource_type IN ('PROPERTY', 'SERVICE')),
      resource_id uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_favorites_user_resource UNIQUE (user_id, resource_type, resource_id)
    );

    CREATE INDEX IF NOT EXISTS idx_favorites_user_created
      ON favorites (user_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_favorites_resource
      ON favorites (resource_type, resource_id);

    -- 6. Notifications read state + user inbox index
    ALTER TABLE notifications
      ADD COLUMN IF NOT EXISTS read_at timestamptz;

    CREATE INDEX IF NOT EXISTS idx_notifications_user_created
      ON notifications (user_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
      ON notifications (user_id)
      WHERE read_at IS NULL;

    -- 7. Availability host block reason
    ALTER TABLE availability
      ADD COLUMN IF NOT EXISTS reason text;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql(`
    ALTER TABLE availability DROP COLUMN IF EXISTS reason;

    DROP INDEX IF EXISTS idx_notifications_user_unread;
    DROP INDEX IF EXISTS idx_notifications_user_created;
    ALTER TABLE notifications DROP COLUMN IF EXISTS read_at;

    DROP TABLE IF EXISTS favorites CASCADE;
    DROP TABLE IF EXISTS service_images CASCADE;

    DROP INDEX IF EXISTS idx_services_tags_gin;
    ALTER TABLE services
      DROP COLUMN IF EXISTS included_items,
      DROP COLUMN IF EXISTS tags;

    ALTER TABLE services DROP CONSTRAINT IF EXISTS services_category_check;
    ALTER TABLE services
      ADD CONSTRAINT services_category_check
        CHECK (category IN ('catering', 'decoration', 'cake', 'photography', 'music', 'other'));

    DROP INDEX IF EXISTS uq_property_images_cover;
    ALTER TABLE property_images DROP COLUMN IF EXISTS is_cover;

    DROP INDEX IF EXISTS idx_properties_status_geo;
    DROP INDEX IF EXISTS idx_properties_status_lower_city;
    DROP INDEX IF EXISTS idx_properties_status_property_type;
    ALTER TABLE properties
      DROP CONSTRAINT IF EXISTS properties_coordinates_check,
      DROP CONSTRAINT IF EXISTS properties_property_type_check,
      DROP COLUMN IF EXISTS highlights,
      DROP COLUMN IF EXISTS longitude,
      DROP COLUMN IF EXISTS latitude,
      DROP COLUMN IF EXISTS state,
      DROP COLUMN IF EXISTS city,
      DROP COLUMN IF EXISTS property_type;
  `);
};
