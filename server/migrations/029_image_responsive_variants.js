/**
 * Migration 029: Frontend V2 Phase 1 — Responsive WebP image variant metadata
 * (width, height, variants jsonb) on property_images and service_images.
 *
 * Key convention:
 *   Original: {prefix}/{entityId}/{imageId}.{ext}
 *   480w WebP: {prefix}/{entityId}/{imageId}_w480.webp
 *   960w WebP: {prefix}/{entityId}/{imageId}_w960.webp
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    ALTER TABLE property_images
      ADD COLUMN IF NOT EXISTS width int,
      ADD COLUMN IF NOT EXISTS height int,
      ADD COLUMN IF NOT EXISTS variants jsonb NOT NULL DEFAULT '{}'::jsonb;

    ALTER TABLE service_images
      ADD COLUMN IF NOT EXISTS width int,
      ADD COLUMN IF NOT EXISTS height int,
      ADD COLUMN IF NOT EXISTS variants jsonb NOT NULL DEFAULT '{}'::jsonb;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql(`
    ALTER TABLE service_images
      DROP COLUMN IF EXISTS variants,
      DROP COLUMN IF EXISTS height,
      DROP COLUMN IF EXISTS width;

    ALTER TABLE property_images
      DROP COLUMN IF EXISTS variants,
      DROP COLUMN IF EXISTS height,
      DROP COLUMN IF EXISTS width;
  `);
};
