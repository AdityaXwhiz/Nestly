/**
 * Migration 025: Step 7b — Event plans, curated packages, property supported event types, and order links
 * - Updates events (name, tstzrange during, notes, validated event_type)
 * - Updates packages (name, event_type, cover_image_url; removes separate price/currency)
 * - Updates package_services (positive quantity per bundled service)
 * - Adds properties.supported_event_types text[] + GIN index + enum CHECK constraint
 * - Adds orders.event_id and orders.package_id nullable foreign keys
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    -- 1. Events: saved customer plans with name, tstzrange date window, notes, and shared event_type enum
    ALTER TABLE events RENAME COLUMN title TO name;

    ALTER TABLE events
      ADD COLUMN IF NOT EXISTS during tstzrange,
      ADD COLUMN IF NOT EXISTS notes text;

    UPDATE events
    SET during = tstzrange(event_date::timestamptz, (event_date + 1)::timestamptz, '[)')
    WHERE during IS NULL AND event_date IS NOT NULL;

    ALTER TABLE events
      ALTER COLUMN during SET NOT NULL,
      DROP COLUMN IF EXISTS event_date;

    ALTER TABLE events
      DROP CONSTRAINT IF EXISTS events_event_type_check,
      DROP CONSTRAINT IF EXISTS events_during_nonempty;

    ALTER TABLE events
      ADD CONSTRAINT events_event_type_check
        CHECK (event_type IN ('wedding', 'birthday', 'corporate', 'baby_shower', 'reception', 'anniversary', 'other')),
      ADD CONSTRAINT events_during_nonempty
        CHECK (NOT isempty(during) AND lower(during) < upper(during));

    CREATE INDEX IF NOT EXISTS idx_events_customer_created
      ON events (customer_id, created_at DESC, id DESC);

    -- 2. Packages: curated bundles of services with no separate package price or discount
    ALTER TABLE packages RENAME COLUMN title TO name;

    ALTER TABLE packages
      DROP CONSTRAINT IF EXISTS packages_price_minor_check,
      DROP COLUMN IF EXISTS price_minor,
      DROP COLUMN IF EXISTS currency,
      ADD COLUMN IF NOT EXISTS event_type text NOT NULL DEFAULT 'other',
      ADD COLUMN IF NOT EXISTS cover_image_url text;

    ALTER TABLE packages
      DROP CONSTRAINT IF EXISTS packages_event_type_check;

    ALTER TABLE packages
      ADD CONSTRAINT packages_event_type_check
        CHECK (event_type IN ('wedding', 'birthday', 'corporate', 'baby_shower', 'reception', 'anniversary', 'other'));

    CREATE INDEX IF NOT EXISTS idx_packages_status_event_type
      ON packages (status, event_type, created_at DESC, id DESC);

    -- 3. Package services: positive quantity per bundled service
    ALTER TABLE package_services
      ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1;

    ALTER TABLE package_services
      DROP CONSTRAINT IF EXISTS package_services_quantity_check;

    ALTER TABLE package_services
      ADD CONSTRAINT package_services_quantity_check CHECK (quantity > 0);

    -- 4. Properties: shared supported_event_types tags
    ALTER TABLE properties
      ADD COLUMN IF NOT EXISTS supported_event_types text[] NOT NULL DEFAULT '{}';

    ALTER TABLE properties
      DROP CONSTRAINT IF EXISTS properties_supported_event_types_check;

    ALTER TABLE properties
      ADD CONSTRAINT properties_supported_event_types_check
        CHECK (supported_event_types <@ ARRAY['wedding', 'birthday', 'corporate', 'baby_shower', 'reception', 'anniversary', 'other']::text[]);

    CREATE INDEX IF NOT EXISTS idx_properties_supported_event_types
      ON properties USING GIN (supported_event_types);

    -- 5. Orders: persist optional event_id and package_id references
    ALTER TABLE orders
      ADD COLUMN IF NOT EXISTS event_id uuid REFERENCES events(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS package_id uuid REFERENCES packages(id) ON DELETE SET NULL;

    CREATE INDEX IF NOT EXISTS idx_orders_event_id
      ON orders (event_id) WHERE event_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_orders_package_id
      ON orders (package_id) WHERE package_id IS NOT NULL;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_orders_package_id;
    DROP INDEX IF EXISTS idx_orders_event_id;
    ALTER TABLE orders
      DROP COLUMN IF EXISTS package_id,
      DROP COLUMN IF EXISTS event_id;

    DROP INDEX IF EXISTS idx_properties_supported_event_types;
    ALTER TABLE properties
      DROP CONSTRAINT IF EXISTS properties_supported_event_types_check,
      DROP COLUMN IF EXISTS supported_event_types;

    ALTER TABLE package_services
      DROP CONSTRAINT IF EXISTS package_services_quantity_check,
      DROP COLUMN IF EXISTS quantity;

    DROP INDEX IF EXISTS idx_packages_status_event_type;
    ALTER TABLE packages
      DROP CONSTRAINT IF EXISTS packages_event_type_check,
      DROP COLUMN IF EXISTS cover_image_url,
      DROP COLUMN IF EXISTS event_type,
      ADD COLUMN IF NOT EXISTS currency varchar(3) NOT NULL DEFAULT 'USD',
      ADD COLUMN IF NOT EXISTS price_minor bigint NOT NULL DEFAULT 0 CHECK (price_minor >= 0);
    ALTER TABLE packages RENAME COLUMN name TO title;

    DROP INDEX IF EXISTS idx_events_customer_created;
    ALTER TABLE events
      DROP CONSTRAINT IF EXISTS events_during_nonempty,
      DROP CONSTRAINT IF EXISTS events_event_type_check,
      ADD COLUMN IF NOT EXISTS event_date date NOT NULL DEFAULT CURRENT_DATE,
      DROP COLUMN IF EXISTS notes,
      DROP COLUMN IF EXISTS during;
    ALTER TABLE events RENAME COLUMN name TO title;
  `);
};
