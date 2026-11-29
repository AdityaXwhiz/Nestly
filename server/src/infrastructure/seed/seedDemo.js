import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { db, withTx } from '../postgres.js';
import { s3Client } from '../s3/client.js';
import {
  generateResponsiveWebpVariants,
  uploadWebpVariantsToS3,
} from '../s3/imageVariants.js';
import { env } from '../../config/env.js';
import { DEMO_PASSWORD } from './demoCredentials.js';
import {
  deterministicUuid,
  DEMO_CUSTOMERS,
  DEMO_HOSTS,
  DEMO_PROVIDERS,
  DEMO_PACKAGES,
  REVIEW_SNIPPETS_POSITIVE,
  REVIEW_SNIPPETS_GOOD,
  buildDemoProperties,
  buildDemoServices,
} from './seedCatalogData.js';
import {
  buildVenueExperienceForProperty,
  buildRecommendedLinksForProperty,
} from './venueExperienceSeed.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SEED_ASSETS_DIR = path.resolve(__dirname, '../../../seed-assets');

// Minimal valid 1x1 JPEG bytes for offline/missing-asset fallback (passes verifyMagicBytes FF D8 FF)
const FALLBACK_JPEG_BYTES = Buffer.from(
  'ffd8ffe000104a46494600010101004800480000ffdb0043000302020302020303030304030304050805050404050a070706080c0a0c0c0b0a0b0b0d0e12100d0e110e0b0b1016101113141515150c0f171816141812141514ffc0000b080001000101011100ffc40014000100000000000000000000000000000009ffc40014100100000000000000000000000000000000ffda0008010100003f007f00ffd9',
  'hex',
);

const processedSeedAssetsCache = new Map();

async function loadSeedAssetBuffers(filenames) {
  const uniqueNames = [...new Set(filenames)];
  await Promise.all(
    uniqueNames.map(async (name) => {
      if (processedSeedAssetsCache.has(name)) return;
      let original = FALLBACK_JPEG_BYTES;
      try {
        const fullPath = path.join(SEED_ASSETS_DIR, name);
        original = await fs.readFile(fullPath);
      } catch {
        original = FALLBACK_JPEG_BYTES;
      }
      const generated = await generateResponsiveWebpVariants(original);
      processedSeedAssetsCache.set(name, {
        original,
        width: generated.width || 960,
        height: generated.height || 640,
        buffers: generated.buffers,
      });
    }),
  );
  return processedSeedAssetsCache;
}

let s3UploadStats = { ok: 0, failed: 0, firstError: null };

async function uploadImageToS3({ key, buffer, s3 = s3Client, bucket = env.S3_BUCKET }) {
  if (!s3) return;
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: buffer,
        ContentType: 'image/jpeg',
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
    s3UploadStats.ok += 1;
  } catch (err) {
    s3UploadStats.failed += 1;
    if (!s3UploadStats.firstError) {
      s3UploadStats.firstError = err?.message || String(err);
    }
    // Non-fatal in unit tests where MinIO may be mocked/unreachable; storage URLs still remain deterministic
  }
}

function isoDateDaysFromNow(daysOffset, hourUtc = 10) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysOffset);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
}

export async function runDemoSeed({ client = db, s3 = s3Client } = {}) {
  if (process.env.NODE_ENV === 'production' || env.NODE_ENV === 'production') {
    throw new Error('Refusing to run seed:demo in production environment');
  }

  s3UploadStats = { ok: 0, failed: 0, firstError: null };
  console.log('[seed:demo] Starting idempotent Phase F0 demo catalog seeding...');

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  // 1. Upsert users (6 customers, 12 hosts, 12 providers)
  const customerUsers = [];
  for (const c of DEMO_CUSTOMERS) {
    const fullName = c.fullName || `${c.firstName} Sharma`;
    const res = await client.query(
      `INSERT INTO users (email, password_hash, role, first_name, full_name, status)
       VALUES ($1, $2, 'CUSTOMER', $3, $4, 'ACTIVE')
       ON CONFLICT (email)
       DO UPDATE SET password_hash = EXCLUDED.password_hash,
                     role = EXCLUDED.role,
                     first_name = COALESCE(users.first_name, EXCLUDED.first_name),
                     full_name = COALESCE(users.full_name, EXCLUDED.full_name),
                     status = 'ACTIVE'
       RETURNING id, email, role, first_name, full_name`,
      [c.email, passwordHash, c.firstName, fullName],
    );
    customerUsers.push(res.rows[0]);
  }

  const hostByEmail = new Map();
  for (const h of DEMO_HOSTS) {
    const fullName = h.fullName || `${h.firstName} Kapoor`;
    const res = await client.query(
      `INSERT INTO users (email, password_hash, role, first_name, full_name, status)
       VALUES ($1, $2, 'HOST', $3, $4, 'ACTIVE')
       ON CONFLICT (email)
       DO UPDATE SET password_hash = EXCLUDED.password_hash,
                     role = EXCLUDED.role,
                     first_name = COALESCE(users.first_name, EXCLUDED.first_name),
                     full_name = COALESCE(users.full_name, EXCLUDED.full_name),
                     status = 'ACTIVE'
       RETURNING id, email, role, first_name, full_name`,
      [h.email, passwordHash, h.firstName, fullName],
    );
    hostByEmail.set(h.email, res.rows[0]);
  }

  const providerUserByEmail = new Map();
  const providerProfileByEmail = new Map();
  for (const p of DEMO_PROVIDERS) {
    const fullName = p.fullName || `${p.firstName} Nair`;
    const uRes = await client.query(
      `INSERT INTO users (email, password_hash, role, first_name, full_name, status)
       VALUES ($1, $2, 'PROVIDER', $3, $4, 'ACTIVE')
       ON CONFLICT (email)
       DO UPDATE SET password_hash = EXCLUDED.password_hash,
                     role = EXCLUDED.role,
                     first_name = COALESCE(users.first_name, EXCLUDED.first_name),
                     full_name = COALESCE(users.full_name, EXCLUDED.full_name),
                     status = 'ACTIVE'
       RETURNING id, email, role, first_name, full_name`,
      [p.email, passwordHash, p.firstName, fullName],
    );
    const providerUser = uRes.rows[0];
    providerUserByEmail.set(p.email, providerUser);

    const profRes = await client.query(
      `INSERT INTO providers (user_id, business_name, bio, status)
       VALUES ($1, $2, $3, 'ACTIVE')
       ON CONFLICT (user_id)
       DO UPDATE SET business_name = EXCLUDED.business_name,
                     bio = EXCLUDED.bio,
                     status = 'ACTIVE'
       RETURNING id, user_id, business_name`,
      [providerUser.id, p.businessName, p.bio],
    );
    providerProfileByEmail.set(p.email, profRes.rows[0]);
  }

  console.log(
    `[seed:demo] Users ready: ${customerUsers.length} customers, ${hostByEmail.size} hosts, ${providerProfileByEmail.size} providers.`,
  );

  // 2. Load asset buffers
  const propertiesSpec = buildDemoProperties();
  const servicesSpec = buildDemoServices();
  const allAssets = [
    ...propertiesSpec.flatMap((p) => p.photos),
    ...servicesSpec.flatMap((s) => s.photos),
    ...DEMO_PACKAGES.map((pkg) => pkg.coverAsset),
  ];
  const assetBuffers = await loadSeedAssetBuffers(allAssets);

  // 3. Upsert 60 Properties + Amenities + 3-6 Photos + Venue Experience each
  const seededProperties = [];
  for (let pIdx = 0; pIdx < propertiesSpec.length; pIdx++) {
    const spec = propertiesSpec[pIdx];
    const venueExperience = buildVenueExperienceForProperty(spec, pIdx);
    const host = hostByEmail.get(spec.hostEmail);
    const existingRes = await client.query(
      `SELECT id FROM properties WHERE host_id = $1 AND title = $2 LIMIT 1`,
      [host.id, spec.title],
    );

    let propId = existingRes.rows[0]?.id;
    if (propId) {
      await client.query(
        `UPDATE properties
         SET description = $2,
             location = $3,
             city = $4,
             state = $5,
             property_type = $6,
             latitude = $7,
             longitude = $8,
             highlights = $9::text[],
             capacity = $10,
             pricing_minor = $11,
             currency = $12,
             supported_event_types = $13::text[],
             venue_experience = $14::jsonb,
             status = 'ACTIVE'
         WHERE id = $1`,
        [
          propId,
          spec.description,
          spec.location,
          spec.city,
          spec.state,
          spec.property_type,
          spec.latitude,
          spec.longitude,
          spec.highlights,
          spec.capacity,
          spec.pricing_minor,
          spec.currency,
          spec.supported_event_types,
          JSON.stringify(venueExperience),
        ],
      );
    } else {
      propId = deterministicUuid(spec.seedKey);
      const insRes = await client.query(
        `INSERT INTO properties (
           id, host_id, title, description, location, city, state, property_type,
           latitude, longitude, highlights, capacity, pricing_minor, currency,
           supported_event_types, venue_experience, status
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text[], $12, $13, $14, $15::text[], $16::jsonb, 'ACTIVE')
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          propId,
          host.id,
          spec.title,
          spec.description,
          spec.location,
          spec.city,
          spec.state,
          spec.property_type,
          spec.latitude,
          spec.longitude,
          spec.highlights,
          spec.capacity,
          spec.pricing_minor,
          spec.currency,
          spec.supported_event_types,
          JSON.stringify(venueExperience),
        ],
      );
      propId = insRes.rows[0]?.id || propId;
    }

    // Amenities (idempotent insert)
    for (const amenity of spec.amenities) {
      await client.query(
        `INSERT INTO amenities (property_id, name)
         SELECT $1, $2
         WHERE NOT EXISTS (
           SELECT 1 FROM amenities WHERE property_id = $1 AND lower(name) = lower($2)
         )`,
        [propId, amenity],
      );
    }

    // Property images (idempotent: seed only if zero READY images)
    const imgCountRes = await client.query(
      `SELECT count(*)::int AS cnt FROM property_images WHERE property_id = $1 AND status = 'READY'`,
      [propId],
    );
    let coverUrl = null;
    if ((imgCountRes.rows[0]?.cnt || 0) === 0) {
      for (let i = 0; i < spec.photos.length; i++) {
        const assetName = spec.photos[i];
        const imageId = deterministicUuid(`${spec.seedKey}:img:${i}`);
        const key = `properties/${propId}/${imageId}.jpg`;
        const url = `${env.MEDIA_PUBLIC_BASE_URL}/${key}`;
        const asset = assetBuffers.get(assetName) || {
          original: FALLBACK_JPEG_BYTES,
          width: 960,
          height: 640,
          buffers: {},
        };

        const [, variants] = await Promise.all([
          uploadImageToS3({ key, buffer: asset.original, s3 }),
          uploadWebpVariantsToS3({
            originalKey: key,
            buffers: asset.buffers,
            s3,
          }),
        ]);

        await client.query(
          `INSERT INTO property_images (
             id, property_id, key, url, width, height, variants, caption, sort_order, is_cover,
             status, content_type, size_bytes
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, 'READY', 'image/jpeg', $11)
           ON CONFLICT (id) DO NOTHING`,
          [
            imageId,
            propId,
            key,
            url,
            asset.width,
            asset.height,
            JSON.stringify(variants),
            `${spec.title} photo ${i + 1}`,
            i,
            i === 0,
            asset.original.length,
          ],
        );
        if (i === 0) coverUrl = url;
      }
    } else {
      const existingCover = await client.query(
        `SELECT url FROM property_images WHERE property_id = $1 AND status = 'READY' ORDER BY is_cover DESC, sort_order ASC LIMIT 1`,
        [propId],
      );
      coverUrl = existingCover.rows[0]?.url || null;
    }

    seededProperties.push({
      ...spec,
      id: propId,
      hostUserId: host.id,
      coverUrl,
    });
  }

  console.log(`[seed:demo] Upserted ${seededProperties.length} properties with amenities & images.`);

  // 4. Upsert 120 Services + Images + 30-day Capacity Slots
  const seededServices = [];
  const serviceByTitle = new Map();
  for (const spec of servicesSpec) {
    const providerProf = providerProfileByEmail.get(spec.providerEmail);
    const providerUser = providerUserByEmail.get(spec.providerEmail);
    const existingRes = await client.query(
      `SELECT id FROM services WHERE provider_id = $1 AND title = $2 LIMIT 1`,
      [providerProf.id, spec.title],
    );

    let svcId = existingRes.rows[0]?.id;
    if (svcId) {
      await client.query(
        `UPDATE services
         SET description = $2,
             category = $3,
             kind = $4,
             price_minor = $5,
             currency = $6,
             duration_minutes = $7,
             capacity = $8,
             tags = $9::text[],
             included_items = $10::text[],
             status = 'ACTIVE'
         WHERE id = $1`,
        [
          svcId,
          spec.description,
          spec.category,
          spec.kind,
          spec.price_minor,
          spec.currency,
          spec.duration_minutes,
          spec.capacity,
          spec.tags,
          spec.included_items,
        ],
      );
    } else {
      svcId = deterministicUuid(spec.seedKey);
      const insRes = await client.query(
        `INSERT INTO services (
           id, provider_id, title, description, category, kind, price_minor,
           currency, duration_minutes, capacity, tags, included_items, status
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text[], $12::text[], 'ACTIVE')
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          svcId,
          providerProf.id,
          spec.title,
          spec.description,
          spec.category,
          spec.kind,
          spec.price_minor,
          spec.currency,
          spec.duration_minutes,
          spec.capacity,
          spec.tags,
          spec.included_items,
        ],
      );
      svcId = insRes.rows[0]?.id || svcId;
    }

    // Service images (idempotent)
    const imgCountRes = await client.query(
      `SELECT count(*)::int AS cnt FROM service_images WHERE service_id = $1 AND status = 'READY'`,
      [svcId],
    );
    let coverUrl = null;
    if ((imgCountRes.rows[0]?.cnt || 0) === 0) {
      for (let i = 0; i < spec.photos.length; i++) {
        const assetName = spec.photos[i];
        const imageId = deterministicUuid(`${spec.seedKey}:img:${i}`);
        const key = `services/${svcId}/${imageId}.jpg`;
        const url = `${env.MEDIA_PUBLIC_BASE_URL}/${key}`;
        const asset = assetBuffers.get(assetName) || {
          original: FALLBACK_JPEG_BYTES,
          width: 960,
          height: 640,
          buffers: {},
        };

        const [, variants] = await Promise.all([
          uploadImageToS3({ key, buffer: asset.original, s3 }),
          uploadWebpVariantsToS3({
            originalKey: key,
            buffers: asset.buffers,
            s3,
          }),
        ]);

        await client.query(
          `INSERT INTO service_images (
             id, service_id, key, url, width, height, variants, caption, sort_order, is_cover,
             status, content_type, size_bytes
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, 'READY', 'image/jpeg', $11)
           ON CONFLICT (id) DO NOTHING`,
          [
            imageId,
            svcId,
            key,
            url,
            asset.width,
            asset.height,
            JSON.stringify(variants),
            `${spec.title} photo ${i + 1}`,
            i,
            i === 0,
            asset.original.length,
          ],
        );
        if (i === 0) coverUrl = url;
      }
    } else {
      const existingCover = await client.query(
        `SELECT url FROM service_images WHERE service_id = $1 AND status = 'READY' ORDER BY is_cover DESC, sort_order ASC LIMIT 1`,
        [svcId],
      );
      coverUrl = existingCover.rows[0]?.url || null;
    }

    // Pre-seed 30 upcoming days of capacity slots
    if (spec.kind === 'capacity' && spec.capacity) {
      for (let dayOffset = 0; dayOffset < 30; dayOffset++) {
        const d = new Date();
        d.setUTCDate(d.getUTCDate() + dayOffset);
        const slot = d.toISOString().slice(0, 10);
        await client.query(
          `INSERT INTO service_capacity (service_id, slot, capacity, reserved)
           VALUES ($1, $2, $3, 0)
           ON CONFLICT (service_id, slot) DO NOTHING`,
          [svcId, slot, spec.capacity],
        );
      }
    }

    const serviceRecord = {
      ...spec,
      id: svcId,
      providerId: providerProf.id,
      providerUserId: providerUser.id,
      coverUrl,
    };
    seededServices.push(serviceRecord);
    serviceByTitle.set(spec.title, serviceRecord);
  }

  console.log(`[seed:demo] Upserted ${seededServices.length} services with images & capacity slots.`);

  // 5. Upsert 5 Curated Packages
  for (const pkgSpec of DEMO_PACKAGES) {
    const pkgId = deterministicUuid(pkgSpec.seedKey);
    const coverImgId = deterministicUuid(`${pkgSpec.seedKey}:cover`);
    const coverKey = `properties/${seededProperties[0].id}/${coverImgId}.jpg`;
    const coverUrl = `${env.MEDIA_PUBLIC_BASE_URL}/${coverKey}`;
    await uploadImageToS3({
      key: coverKey,
      buffer: assetBuffers.get(pkgSpec.coverAsset) || FALLBACK_JPEG_BYTES,
      s3,
    });

    await client.query(
      `INSERT INTO packages (id, name, event_type, description, cover_image_url, status)
       VALUES ($1, $2, $3, $4, $5, 'ACTIVE')
       ON CONFLICT (id)
       DO UPDATE SET name = EXCLUDED.name,
                     event_type = EXCLUDED.event_type,
                     description = EXCLUDED.description,
                     cover_image_url = EXCLUDED.cover_image_url,
                     status = 'ACTIVE'`,
      [pkgId, pkgSpec.name, pkgSpec.event_type, pkgSpec.description, coverUrl],
    );

    for (const item of pkgSpec.serviceTitles) {
      const svc = serviceByTitle.get(item.title);
      if (!svc) continue;
      await client.query(
        `INSERT INTO package_services (package_id, service_id, quantity)
         VALUES ($1, $2, $3)
         ON CONFLICT (package_id, service_id)
         DO UPDATE SET quantity = EXCLUDED.quantity`,
        [pkgId, svc.id, item.quantity],
      );
    }
  }

  // 6. Historical Completed Orders + Reservations + Payments + Sagas + Verified Reviews
  // Deterministic non-overlapping historical windows per property and exclusive service
  const runBookingTx = async (fn) => {
    if (client === db) return withTx(fn);
    return fn(client);
  };

  let seededBookingsCount = 0;
  let seededReviewsCount = 0;

  for (let bIdx = 0; bIdx < 36; bIdx++) {
    const prop = seededProperties[bIdx % seededProperties.length];
    const svc = seededServices[bIdx % seededServices.length];
    const cust = customerUsers[bIdx % customerUsers.length];

    // Stagger windows strictly in the past (upper(during) <= now()) with unique offsets so exclusive resources never collide
    const daysAgoStart = 180 - bIdx * 4;
    const daysAgoEnd = daysAgoStart - 2; // 2-day duration
    const startIso = isoDateDaysFromNow(-daysAgoStart, 10);
    const endIso = isoDateDaysFromNow(-daysAgoEnd, 10);
    const duringRange = `[${startIso}, ${endIso})`;
    const capacitySlot = startIso.slice(0, 10);

    const orderSeedKey = `demo-order-hist-${bIdx}`;
    const orderId = deterministicUuid(orderSeedKey);

    await runBookingTx(async (tx) => {
      const existingOrder = await tx.query(`SELECT id FROM orders WHERE id = $1`, [orderId]);
      if (existingOrder.rows.length > 0) return;

      const propQty = 2;
      const svcQty = svc.kind === 'capacity' ? 25 : 1;
      const totalAmountMinor = prop.pricing_minor * propQty + svc.price_minor * svcQty;

      await tx.query(
        `INSERT INTO orders (
           id, user_id, status, total_amount_minor, currency, during, guest_count,
           created_at, updated_at
         )
         VALUES ($1, $2, 'CONFIRMED', $3, 'INR', $4::tstzrange, $5, $6, $6)`,
        [orderId, cust.id, totalAmountMinor, duringRange, Math.min(prop.capacity, 60), startIso],
      );

      const propItemId = deterministicUuid(`${orderSeedKey}:item:prop`);
      const svcItemId = deterministicUuid(`${orderSeedKey}:item:svc`);

      await tx.query(
        `INSERT INTO order_items (
           id, order_id, resource_type, resource_id, quantity, unit_price_minor, currency, title, slot, pricing_unit
         )
         VALUES
           ($1, $2, 'PROPERTY', $3, $4, $5, 'INR', $6, NULL, 'PER_DAY'),
           ($7, $2, 'SERVICE', $8, $9, $10, 'INR', $11, $12, 'PER_UNIT')`,
        [
          propItemId,
          orderId,
          prop.id,
          propQty,
          prop.pricing_minor,
          prop.title,
          svcItemId,
          svc.id,
          svcQty,
          svc.price_minor,
          svc.title,
          svc.kind === 'capacity' ? capacitySlot : null,
        ],
      );

      // If capacity service, upsert capacity slot & reserve accurately so capacity_consistency stays 100% intact
      if (svc.kind === 'capacity') {
        await tx.query(
          `INSERT INTO service_capacity (service_id, slot, capacity, reserved)
           VALUES ($1, $2, $3, 0)
           ON CONFLICT (service_id, slot) DO NOTHING`,
          [svc.id, capacitySlot, Math.max(svc.capacity || 100, svcQty)],
        );
        await tx.query(
          `UPDATE service_capacity
           SET reserved = reserved + $3, updated_at = now()
           WHERE service_id = $1 AND slot = $2`,
          [svc.id, capacitySlot, svcQty],
        );
      }

      await tx.query(
        `INSERT INTO reservations (
           id, order_item_id, resource_type, resource_id, during, status, is_exclusive, quantity, slot
         )
         VALUES
           ($1, $2, 'PROPERTY', $3, $4::tstzrange, 'CONFIRMED', true, $5, NULL),
           ($6, $7, 'SERVICE', $8, $4::tstzrange, 'CONFIRMED', $9, $10, $11)`,
        [
          deterministicUuid(`${orderSeedKey}:res:prop`),
          propItemId,
          prop.id,
          duringRange,
          propQty,
          deterministicUuid(`${orderSeedKey}:res:svc`),
          svcItemId,
          svc.id,
          svc.kind === 'exclusive',
          svcQty,
          svc.kind === 'capacity' ? capacitySlot : null,
        ],
      );

      await tx.query(
        `INSERT INTO payments (
           id, order_id, amount_minor, currency, status, provider_reference
         )
         VALUES ($1, $2, $3, 'INR', 'SUCCESS', $4)`,
        [
          deterministicUuid(`${orderSeedKey}:pay`),
          orderId,
          totalAmountMinor,
          `ch_demo_${orderId.slice(0, 12)}`,
        ],
      );

      await tx.query(
        `INSERT INTO saga_instances (id, order_id, state, step, context)
         VALUES ($1, $2, 'COMPLETED', 4, '{}'::jsonb)`,
        [deterministicUuid(`${orderSeedKey}:saga`), orderId],
      );

      await tx.query(
        `INSERT INTO provider_actions (
           id, order_id, order_item_id, provider_user_id, resource_type, resource_id, action, status, payload
         )
         VALUES
           ($1, $2, $3, $4, 'PROPERTY', $5, 'FULFIL_ITEM', 'COMPLETED', '{}'::jsonb),
           ($6, $2, $7, $8, 'SERVICE', $9, 'FULFIL_ITEM', 'COMPLETED', '{}'::jsonb)
         ON CONFLICT (order_item_id, action) DO NOTHING`,
        [
          deterministicUuid(`${orderSeedKey}:act:prop`),
          orderId,
          propItemId,
          prop.hostUserId,
          prop.id,
          deterministicUuid(`${orderSeedKey}:act:svc`),
          svcItemId,
          svc.providerUserId,
          svc.id,
        ],
      );

      // Verified reviews for both property and service + atomic aggregate increment
      const propRating = bIdx % 7 === 0 ? 4 : 5;
      const svcRating = bIdx % 5 === 0 ? 4 : 5;
      const propComment =
        propRating === 5
          ? REVIEW_SNIPPETS_POSITIVE[bIdx % REVIEW_SNIPPETS_POSITIVE.length]
          : REVIEW_SNIPPETS_GOOD[bIdx % REVIEW_SNIPPETS_GOOD.length];
      const svcComment = REVIEW_SNIPPETS_POSITIVE[(bIdx + 2) % REVIEW_SNIPPETS_POSITIVE.length];

      const propRevIns = await tx.query(
        `INSERT INTO reviews (
           id, user_id, order_id, order_item_id, resource_type, resource_id, rating, comment, status, created_at
         )
         VALUES ($1, $2, $3, $4, 'PROPERTY', $5, $6, $7, 'VISIBLE', $8)
         ON CONFLICT (order_item_id) DO NOTHING
         RETURNING id`,
        [
          deterministicUuid(`${orderSeedKey}:rev:prop`),
          cust.id,
          orderId,
          propItemId,
          prop.id,
          propRating,
          propComment,
          endIso,
        ],
      );
      if (propRevIns.rows.length > 0) {
        await tx.query(
          `UPDATE properties
           SET rating_sum = rating_sum + $1, rating_count = rating_count + 1
           WHERE id = $2`,
          [propRating, prop.id],
        );
        seededReviewsCount += 1;
      }

      const svcRevIns = await tx.query(
        `INSERT INTO reviews (
           id, user_id, order_id, order_item_id, resource_type, resource_id, rating, comment, status, created_at
         )
         VALUES ($1, $2, $3, $4, 'SERVICE', $5, $6, $7, 'VISIBLE', $8)
         ON CONFLICT (order_item_id) DO NOTHING
         RETURNING id`,
        [
          deterministicUuid(`${orderSeedKey}:rev:svc`),
          cust.id,
          orderId,
          svcItemId,
          svc.id,
          svcRating,
          svcComment,
          endIso,
        ],
      );
      if (svcRevIns.rows.length > 0) {
        await tx.query(
          `UPDATE services
           SET rating_sum = rating_sum + $1, rating_count = rating_count + 1
           WHERE id = $2`,
          [svcRating, svc.id],
        );
        seededReviewsCount += 1;
      }

      seededBookingsCount += 1;
    });
  }

  // 7. Seed 2 Upcoming CONFIRMED Orders & 1 Historical CANCELLED Refunded Order for primary demo customer
  const primaryCustomer = customerUsers[0];
  const primaryProp1 = seededProperties[0];
  const primaryProp2 = seededProperties[1];
  const primarySvc1 = seededServices[0];

  await runBookingTx(async (tx) => {
    const upOrderId = deterministicUuid('demo-order-upcoming-1');
    const ex = await tx.query(`SELECT id FROM orders WHERE id = $1`, [upOrderId]);
    if (ex.rows.length === 0) {
      const start = isoDateDaysFromNow(45, 10);
      const end = isoDateDaysFromNow(47, 10);
      const during = `[${start}, ${end})`;
      const propItemId = deterministicUuid('demo-order-upcoming-1:prop');
      const svcItemId = deterministicUuid('demo-order-upcoming-1:svc');
      const total = primaryProp1.pricing_minor * 2 + primarySvc1.price_minor;

      await tx.query(
        `INSERT INTO orders (id, user_id, status, total_amount_minor, currency, during, guest_count)
         VALUES ($1, $2, 'CONFIRMED', $3, 'INR', $4::tstzrange, 50)`,
        [upOrderId, primaryCustomer.id, total, during],
      );
      await tx.query(
        `INSERT INTO order_items (id, order_id, resource_type, resource_id, quantity, unit_price_minor, currency, title, pricing_unit)
         VALUES
           ($1, $2, 'PROPERTY', $3, 2, $4, 'INR', $5, 'PER_DAY'),
           ($6, $2, 'SERVICE', $7, 1, $8, 'INR', $9, 'PER_UNIT')`,
        [propItemId, upOrderId, primaryProp1.id, primaryProp1.pricing_minor, primaryProp1.title, svcItemId, primarySvc1.id, primarySvc1.price_minor, primarySvc1.title],
      );
      await tx.query(
        `INSERT INTO reservations (id, order_item_id, resource_type, resource_id, during, status, is_exclusive, quantity)
         VALUES
           ($1, $2, 'PROPERTY', $3, $4::tstzrange, 'CONFIRMED', true, 2),
           ($5, $6, 'SERVICE', $7, $4::tstzrange, 'CONFIRMED', true, 1)`,
        [
          deterministicUuid('demo-order-upcoming-1:res:prop'),
          propItemId,
          primaryProp1.id,
          during,
          deterministicUuid('demo-order-upcoming-1:res:svc'),
          svcItemId,
          primarySvc1.id,
        ],
      );
      await tx.query(
        `INSERT INTO payments (id, order_id, amount_minor, currency, status, provider_reference)
         VALUES ($1, $2, $3, 'INR', 'SUCCESS', $4)`,
        [deterministicUuid('demo-order-upcoming-1:pay'), upOrderId, total, `ch_demo_${upOrderId.slice(0, 12)}`],
      );
      await tx.query(
        `INSERT INTO saga_instances (id, order_id, state, step, context)
         VALUES ($1, $2, 'COMPLETED', 4, '{}'::jsonb)`,
        [deterministicUuid('demo-order-upcoming-1:saga'), upOrderId],
      );
      await tx.query(
        `INSERT INTO provider_actions (id, order_id, order_item_id, provider_user_id, resource_type, resource_id, action, status)
         VALUES
           ($1, $2, $3, $4, 'PROPERTY', $5, 'FULFIL_ITEM', 'PENDING'),
           ($6, $2, $7, $8, 'SERVICE', $9, 'FULFIL_ITEM', 'ACKNOWLEDGED')
         ON CONFLICT (order_item_id, action) DO NOTHING`,
        [
          deterministicUuid('demo-order-upcoming-1:act:prop'),
          upOrderId,
          propItemId,
          primaryProp1.hostUserId,
          primaryProp1.id,
          deterministicUuid('demo-order-upcoming-1:act:svc'),
          svcItemId,
          primarySvc1.providerUserId,
          primarySvc1.id,
        ],
      );
    }

    // Cancelled refunded order for Trips -> Cancelled tab
    const cancOrderId = deterministicUuid('demo-order-cancelled-1');
    const exCanc = await tx.query(`SELECT id FROM orders WHERE id = $1`, [cancOrderId]);
    if (exCanc.rows.length === 0) {
      const start = isoDateDaysFromNow(65, 10);
      const end = isoDateDaysFromNow(66, 10);
      const during = `[${start}, ${end})`;
      const propItemId = deterministicUuid('demo-order-cancelled-1:prop');
      const total = primaryProp2.pricing_minor;
      const payId = deterministicUuid('demo-order-cancelled-1:pay');

      await tx.query(
        `INSERT INTO orders (
           id, user_id, status, total_amount_minor, currency, during, guest_count,
           cancelled_at, cancellation_reason, cancellation_tier
         )
         VALUES ($1, $2, 'CANCELLED', $3, 'INR', $4::tstzrange, 40, now() - interval '2 days', 'CUSTOMER', 'FULL_7D')`,
        [cancOrderId, primaryCustomer.id, total, during],
      );
      await tx.query(
        `INSERT INTO order_items (id, order_id, resource_type, resource_id, quantity, unit_price_minor, currency, title, pricing_unit)
         VALUES ($1, $2, 'PROPERTY', $3, 1, $4, 'INR', $5, 'PER_DAY')`,
        [propItemId, cancOrderId, primaryProp2.id, total, primaryProp2.title],
      );
      await tx.query(
        `INSERT INTO reservations (id, order_item_id, resource_type, resource_id, during, status, is_exclusive, quantity)
         VALUES ($1, $2, 'PROPERTY', $3, $4::tstzrange, 'CANCELLED', true, 1)`,
        [deterministicUuid('demo-order-cancelled-1:res:prop'), propItemId, primaryProp2.id, during],
      );
      await tx.query(
        `INSERT INTO payments (id, order_id, amount_minor, currency, status, provider_reference)
         VALUES ($1, $2, $3, 'INR', 'REFUNDED', $4)`,
        [payId, cancOrderId, total, `ch_demo_${cancOrderId.slice(0, 12)}`],
      );
      await tx.query(
        `INSERT INTO refunds (id, payment_id, amount_minor, reason, status, provider_reference, idempotency_key, succeeded_at)
         VALUES ($1, $2, $3, 'CUSTOMER', 'SUCCEEDED', $4, $5, now() - interval '2 days')`,
        [deterministicUuid('demo-order-cancelled-1:refund'), payId, total, `rf_demo_${payId.slice(0, 12)}`, `seed_rf_${payId}`],
      );
      await tx.query(
        `INSERT INTO saga_instances (id, order_id, state, step, context)
         VALUES ($1, $2, 'CANCELLED', 0, '{}'::jsonb)`,
        [deterministicUuid('demo-order-cancelled-1:saga'), cancOrderId],
      );
    }
  });

  // 8. Saved Event Plan, Favorites & Inbox Notifications for primary demo users
  const demoEventId = deterministicUuid('demo-event-aarav-wedding');
  const evtStart = isoDateDaysFromNow(75, 10);
  const evtEnd = isoDateDaysFromNow(77, 10);
  await client.query(
    `INSERT INTO events (id, customer_id, name, event_type, during, guest_count, notes)
     VALUES ($1, $2, 'Udaipur Lakeside Reception', 'reception', $3::tstzrange, 120, 'Prefer marigold floral mandap and outdoor live chaat station.')
     ON CONFLICT (id) DO NOTHING`,
    [demoEventId, primaryCustomer.id, `[${evtStart}, ${evtEnd})`],
  );

  const favSeeds = [
    { type: 'PROPERTY', id: primaryProp1.id },
    { type: 'PROPERTY', id: seededProperties[8]?.id || primaryProp2.id },
    { type: 'SERVICE', id: primarySvc1.id },
    { type: 'SERVICE', id: seededServices[12]?.id || seededServices[1].id },
  ];
  for (const fav of favSeeds) {
    await client.query(
      `INSERT INTO favorites (id, user_id, resource_type, resource_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, resource_type, resource_id) DO NOTHING`,
      [deterministicUuid(`demo-fav:${primaryCustomer.id}:${fav.type}:${fav.id}`), primaryCustomer.id, fav.type, fav.id],
    );
  }

  const hostPrimary = hostByEmail.get('host@example.test');
  const providerPrimary = providerUserByEmail.get('provider@example.test');
  const notifSeeds = [
    {
      seedKey: 'demo-notif-cust-1',
      userId: primaryCustomer.id,
      eventType: 'order.confirmed',
      payload: { message: 'Your upcoming booking at Emerald Lakeside Villa is confirmed!' },
      read: false,
    },
    {
      seedKey: 'demo-notif-host-1',
      userId: hostPrimary.id,
      eventType: 'review.created',
      payload: { rating: 5, message: 'Aarav left a 5-star review for Emerald Lakeside Villa.' },
      read: false,
    },
    {
      seedKey: 'demo-notif-prov-1',
      userId: providerPrimary.id,
      eventType: 'order.confirmed',
      payload: { message: 'New confirmed booking for Sound & DJ Production.' },
      read: false,
    },
  ];
  for (const n of notifSeeds) {
    const evtId = deterministicUuid(n.seedKey);
    await client.query(
      `INSERT INTO notifications (id, user_id, event_id, event_type, payload, status, sent_at, read_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, 'SENT', now(), $6)
       ON CONFLICT (user_id, event_id, event_type) DO NOTHING`,
      [deterministicUuid(`${n.seedKey}:row`), n.userId, evtId, n.eventType, JSON.stringify(n.payload), n.read ? new Date() : null],
    );
  }

  // 8b. Seed venue-curated pre-selected service recommendations for all 60 venues (idempotent)
  const servicesByCategory = new Map();
  for (const svc of seededServices) {
    if (!servicesByCategory.has(svc.category)) {
      servicesByCategory.set(svc.category, []);
    }
    servicesByCategory.get(svc.category).push(svc);
  }

  for (let pIdx = 0; pIdx < seededProperties.length; pIdx++) {
    const prop = seededProperties[pIdx];
    const recLinks = buildRecommendedLinksForProperty(
      { ...prop, supportedEventTypes: prop.supported_event_types },
      servicesByCategory,
      pIdx,
    );
    for (const link of recLinks) {
      await client.query(
        `INSERT INTO property_recommended_services (
           id, property_id, service_id, event_type, is_preselected, host_note, sort_order
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (property_id, service_id, event_type) DO NOTHING`,
        [
          deterministicUuid(`prop-rec:${prop.id}:${link.event_type}:${link.service_id}`),
          prop.id,
          link.service_id,
          link.event_type,
          link.is_preselected,
          link.host_note,
          link.sort_order,
        ],
      );
    }
  }

  // 8c. Seed 3 realistic in-app messaging threads for primary demo accounts (idempotent)
  const primaryProp1ForMsg = seededProperties[0];
  const primaryProp2ForMsg = seededProperties[1] || seededProperties[0];
  const primarySvc1ForMsg = seededServices[0];
  const upOrderIdForMsg = deterministicUuid('demo-order-upcoming-1');

  const demoConversations = [
    {
      seedKey: 'demo-conv-venue-1',
      customerId: primaryCustomer.id,
      counterpartyId: primaryProp2ForMsg.hostUserId,
      contextType: 'PROPERTY',
      contextId: primaryProp2ForMsg.id,
      subject: primaryProp2ForMsg.title,
      customerReadBeforeLast: true,
      messages: [
        {
          senderId: primaryCustomer.id,
          minutesAgo: 185,
          body: `Hi! We are planning an intimate celebration for ~90 guests at ${primaryProp2ForMsg.title}. Could our decorator load in around noon?`,
        },
        {
          senderId: primaryProp2ForMsg.hostUserId,
          minutesAgo: 92,
          body: 'Hello Aarav! Early vendor load-in starts at 11:00 AM at no extra charge, and we have dedicated 3-phase power boxes right beside the main lawn.',
        },
        {
          senderId: primaryProp2ForMsg.hostUserId,
          minutesAgo: 40,
          body: 'Happy to arrange a 15-minute video or in-person walkthrough this weekend whenever convenient!',
        },
      ],
    },
    {
      seedKey: 'demo-conv-service-1',
      customerId: primaryCustomer.id,
      counterpartyId: primarySvc1ForMsg.providerUserId,
      contextType: 'SERVICE',
      contextId: primarySvc1ForMsg.id,
      subject: primarySvc1ForMsg.title,
      customerReadBeforeLast: false,
      messages: [
        {
          senderId: primaryCustomer.id,
          minutesAgo: 620,
          body: `Hi team! Can ${primarySvc1ForMsg.title} accommodate a dedicated Jain & gluten-free tasting counter alongside the main menu?`,
        },
        {
          senderId: primarySvc1ForMsg.providerUserId,
          minutesAgo: 540,
          body: 'Absolutely — we prepare separate allergen-safe cookware and dedicated serving stations at no additional setup fee.',
        },
      ],
    },
    {
      seedKey: 'demo-conv-order-1',
      customerId: primaryCustomer.id,
      counterpartyId: primaryProp1ForMsg.hostUserId,
      contextType: 'ORDER',
      contextId: upOrderIdForMsg,
      subject: `${primaryProp1ForMsg.title} · Order #${upOrderIdForMsg.slice(0, 8).toUpperCase()}`,
      customerReadBeforeLast: false,
      messages: [
        {
          senderId: primaryProp1ForMsg.hostUserId,
          minutesAgo: 1440,
          body: `Thank you for confirming your booking at ${primaryProp1ForMsg.title}! Your on-site coordinator will meet your catering team at Gate 2.`,
        },
        {
          senderId: primaryCustomer.id,
          minutesAgo: 1380,
          body: 'Awesome, thank you! We will share the final vehicle plate numbers for valet parking 48 hours before arrival.',
        },
      ],
    },
  ];

  for (const conv of demoConversations) {
    if (conv.customerId === conv.counterpartyId) continue;
    const convId = deterministicUuid(conv.seedKey);
    const lastMsg = conv.messages[conv.messages.length - 1];
    const lastPreview =
      lastMsg.body.length > 140 ? `${lastMsg.body.slice(0, 137)}...` : lastMsg.body;

    const existingConv = await client.query(
      `SELECT id FROM conversations
       WHERE customer_id = $1 AND counterparty_id = $2 AND context_type = $3 AND context_id = $4`,
      [conv.customerId, conv.counterpartyId, conv.contextType, conv.contextId],
    );
    if (existingConv.rows.length > 0) continue;

    await client.query(
      `INSERT INTO conversations (
         id, customer_id, counterparty_id, context_type, context_id, subject,
         last_message_at, last_message_preview, customer_last_read_at, counterparty_last_read_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6,
         now() - ($7::int * interval '1 minute'),
         $8,
         CASE WHEN $9::boolean THEN now() - (($7::int + 30) * interval '1 minute') ELSE now() END,
         now()
       )
       ON CONFLICT (customer_id, counterparty_id, context_type, context_id) DO NOTHING`,
      [
        convId,
        conv.customerId,
        conv.counterpartyId,
        conv.contextType,
        conv.contextId,
        conv.subject,
        lastMsg.minutesAgo,
        lastPreview,
        conv.customerReadBeforeLast,
      ],
    );

    for (let mIdx = 0; mIdx < conv.messages.length; mIdx++) {
      const m = conv.messages[mIdx];
      await client.query(
        `INSERT INTO messages (id, conversation_id, sender_id, body, created_at)
         VALUES ($1, $2, $3, $4, now() - ($5::int * interval '1 minute'))
         ON CONFLICT (id) DO NOTHING`,
        [
          deterministicUuid(`${conv.seedKey}:m:${mIdx}`),
          convId,
          m.senderId,
          m.body,
          m.minutesAgo,
        ],
      );
    }
  }

  // Reconcile rating_sum & rating_count on all seeded properties & services from VISIBLE reviews (self-healing if orders were previously truncated in tests)
  const seededPropIds = seededProperties.map((p) => p.id);
  const seededSvcIds = seededServices.map((s) => s.id);
  await client.query(
    `UPDATE properties p
     SET rating_sum = COALESCE(agg.sum_r, 0),
         rating_count = COALESCE(agg.cnt_r, 0)
     FROM (
       SELECT rp.id AS prop_id,
              COALESCE(SUM(r.rating), 0)::bigint AS sum_r,
              COUNT(r.id)::int AS cnt_r
       FROM properties rp
       LEFT JOIN reviews r
         ON r.resource_type = 'PROPERTY'
        AND r.resource_id = rp.id
        AND r.status = 'VISIBLE'
       WHERE rp.id = ANY($1::uuid[])
       GROUP BY rp.id
     ) agg
     WHERE p.id = agg.prop_id
       AND (p.rating_sum <> agg.sum_r OR p.rating_count <> agg.cnt_r)`,
    [seededPropIds],
  );
  await client.query(
    `UPDATE services s
     SET rating_sum = COALESCE(agg.sum_r, 0),
         rating_count = COALESCE(agg.cnt_r, 0)
     FROM (
       SELECT rs.id AS svc_id,
              COALESCE(SUM(r.rating), 0)::bigint AS sum_r,
              COUNT(r.id)::int AS cnt_r
       FROM services rs
       LEFT JOIN reviews r
         ON r.resource_type = 'SERVICE'
        AND r.resource_id = rs.id
        AND r.status = 'VISIBLE'
       WHERE rs.id = ANY($1::uuid[])
       GROUP BY rs.id
     ) agg
     WHERE s.id = agg.svc_id
       AND (s.rating_sum <> agg.sum_r OR s.rating_count <> agg.cnt_r)`,
    [seededSvcIds],
  );

  console.log(
    `[seed:demo] Complete: ${seededProperties.length} properties, ${seededServices.length} services, ${DEMO_PACKAGES.length} packages, ${seededBookingsCount} historical bookings, ${seededReviewsCount} reviews (S3 uploads ok=${s3UploadStats.ok}, failed=${s3UploadStats.failed}).`,
  );
  if (s3UploadStats.failed > 0 && s3UploadStats.firstError) {
    console.warn(`[seed:demo] Warning: ${s3UploadStats.failed} S3 image uploads failed (first error: ${s3UploadStats.firstError})`);
  }

  return {
    host: 'host@example.test',
    provider: 'provider@example.test',
    customer: 'customer@example.test',
    counts: {
      hosts: DEMO_HOSTS.length,
      providers: DEMO_PROVIDERS.length,
      customers: DEMO_CUSTOMERS.length,
      properties: seededProperties.length,
      services: seededServices.length,
      packages: DEMO_PACKAGES.length,
      newHistoricalBookings: seededBookingsCount,
      newReviews: seededReviewsCount,
    },
  };
}

if (process.argv[1]?.endsWith('seedDemo.js')) {
  runDemoSeed()
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      console.error('[seed:demo] Failed:', err);
      process.exit(1);
    });
}
