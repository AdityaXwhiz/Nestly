import { openSearchClient } from './client.js';
import {
  getPropertiesIndexAlias,
  getServicesIndexAlias,
  propertiesIndexSettings,
  servicesIndexSettings,
  buildPropertySearchDoc,
  buildServiceSearchDoc,
} from './mappings.js';
import { pool } from '../postgres.js';
import { propertiesRepository } from '../../modules/properties/repository.js';
import { propertyImagesRepository } from '../../modules/properties/imagesRepository.js';
import { formatImage } from '../../modules/properties/imagesService.js';
import { serviceImagesRepository } from '../../modules/services/imagesRepository.js';
import { formatServiceImage } from '../../modules/services/imagesService.js';
import { providersService } from '../../modules/providers/service.js';
import { env } from '../../config/env.js';

const PROPERTY_REINDEX_COLS = `
  id, host_id, title, description, location, city, state, property_type,
  latitude, longitude, highlights, capacity, pricing_minor, currency, status,
  supported_event_types, rating_sum, rating_count, version, created_at, updated_at
`;

const SERVICE_REINDEX_COLS = `
  id, provider_id, title, description, category, kind, price_minor, currency,
  duration_minutes, capacity, tags, included_items, status, rating_sum,
  rating_count, version, created_at, updated_at
`;

async function swapAliasAndDeleteOld(client, alias, newIndex, prefixLabel) {
  await client.indices.refresh({ index: newIndex });

  const aliasInfo = await client.indices.getAlias({ name: alias }).catch(() => null);
  const oldIndices = aliasInfo?.body ? Object.keys(aliasInfo.body) : [];

  const actions = [
    ...oldIndices.map((oldIdx) => ({ remove: { index: oldIdx, alias } })),
    { add: { index: newIndex, alias } },
  ];

  console.log(`[${prefixLabel}] Swapping alias ${alias} to ${newIndex}...`);
  await client.indices.updateAliases({ body: { actions } });
  return oldIndices;
}

export async function reindexProperties({
  client = openSearchClient,
  indexPrefix = env.OPENSEARCH_INDEX_PREFIX,
  batchSize = 100,
} = {}) {
  const startTime = new Date();
  const alias = getPropertiesIndexAlias(indexPrefix);
  const newIndex = `${alias}_${Date.now()}`;

  console.log(`[reindex:properties] Starting reindex. New index: ${newIndex}, Alias: ${alias}`);

  await client.indices.create({
    index: newIndex,
    body: propertiesIndexSettings,
  });

  let offset = 0;
  let totalIndexed = 0;

  while (true) {
    const res = await pool.query(
      `SELECT ${PROPERTY_REINDEX_COLS}
       FROM properties
       WHERE status NOT IN ('SUSPENDED', 'DELETED')
       ORDER BY created_at ASC, id ASC
       LIMIT $1 OFFSET $2`,
      [batchSize, offset],
    );

    if (res.rows.length === 0) break;

    const propertyIds = res.rows.map((r) => r.id);
    const [amenityMap, imageMap] = await Promise.all([
      propertiesRepository.getAmenitiesByPropertyIds(propertyIds),
      propertyImagesRepository.getReadyImagesByPropertyIds(propertyIds),
    ]);

    const operations = [];
    for (const prop of res.rows) {
      const amenities = amenityMap.get(prop.id) || [];
      const images = imageMap.get(prop.id) || [];
      const formattedImages = images.map(formatImage);
      const cover = formattedImages.find((img) => img.is_cover) || formattedImages[0] || null;
      const coverImageUrl = cover ? cover.url : null;
      const coverImageSrcset = cover ? cover.srcset || null : null;
      const imageUrls = formattedImages.map((img) => img.url);
      const imageMeta = formattedImages.map((img) => ({
        url: img.url,
        srcset: img.srcset || null,
        width: img.width || 960,
        height: img.height || 640,
        is_cover: Boolean(img.is_cover),
      }));

      operations.push({ index: { _index: newIndex, _id: prop.id } });
      operations.push(
        buildPropertySearchDoc(prop, {
          amenities,
          coverImageUrl,
          coverImageSrcset,
          imageUrls,
          imageMeta,
        }),
      );
    }

    if (operations.length > 0) {
      await client.bulk({ body: operations });
      totalIndexed += res.rows.length;
    }

    offset += batchSize;
  }

  const oldIndices = await swapAliasAndDeleteOld(client, alias, newIndex, 'reindex:properties');

  const catchUpRes = await pool.query(
    `SELECT ${PROPERTY_REINDEX_COLS} FROM properties WHERE updated_at >= $1`,
    [startTime],
  );

  if (catchUpRes.rows.length > 0) {
    console.log(`[reindex:properties] Catch-up pass indexing ${catchUpRes.rows.length} records...`);
    const propertyIds = catchUpRes.rows.map((r) => r.id);
    const [amenityMap, imageMap] = await Promise.all([
      propertiesRepository.getAmenitiesByPropertyIds(propertyIds),
      propertyImagesRepository.getReadyImagesByPropertyIds(propertyIds),
    ]);

    for (const prop of catchUpRes.rows) {
      if (prop.status === 'SUSPENDED' || prop.status === 'DELETED') {
        await client.delete({ index: alias, id: prop.id }).catch(() => {});
        continue;
      }

      const amenities = amenityMap.get(prop.id) || [];
      const images = imageMap.get(prop.id) || [];
      const formattedImages = images.map(formatImage);
      const cover = formattedImages.find((img) => img.is_cover) || formattedImages[0] || null;
      const coverImageUrl = cover ? cover.url : null;
      const imageUrls = formattedImages.map((img) => img.url);
      const doc = buildPropertySearchDoc(prop, { amenities, coverImageUrl, imageUrls });

      await client.index({
        index: alias,
        id: prop.id,
        body: doc,
        version: doc.version,
        version_type: 'external_gte',
      });
    }
    await client.indices.refresh({ index: alias });
  }

  for (const oldIdx of oldIndices) {
    if (oldIdx !== newIndex) {
      console.log(`[reindex:properties] Deleting old index ${oldIdx}...`);
      await client.indices.delete({ index: oldIdx }).catch(() => {});
    }
  }

  console.log(`[reindex:properties] Reindex complete. Total indexed: ${totalIndexed}`);
  return { newIndex, totalIndexed };
}

export async function reindexServices({
  client = openSearchClient,
  indexPrefix = env.OPENSEARCH_INDEX_PREFIX,
  batchSize = 100,
} = {}) {
  const startTime = new Date();
  const alias = getServicesIndexAlias(indexPrefix);
  const newIndex = `${alias}_${Date.now()}`;

  console.log(`[reindex:services] Starting reindex. New index: ${newIndex}, Alias: ${alias}`);

  await client.indices.create({
    index: newIndex,
    body: servicesIndexSettings,
  });

  let offset = 0;
  let totalIndexed = 0;

  while (true) {
    const res = await pool.query(
      `SELECT ${SERVICE_REINDEX_COLS}
       FROM services
       WHERE status NOT IN ('SUSPENDED', 'DELETED')
       ORDER BY created_at ASC, id ASC
       LIMIT $1 OFFSET $2`,
      [batchSize, offset],
    );

    if (res.rows.length === 0) break;

    const serviceIds = res.rows.map((r) => r.id);
    const providerIds = res.rows.map((r) => r.provider_id);
    const [imageMap, providerMap] = await Promise.all([
      serviceImagesRepository.getReadyImagesByServiceIds(serviceIds),
      providersService.getProvidersByIds(providerIds),
    ]);

    const operations = [];
    for (const svc of res.rows) {
      const images = imageMap.get(svc.id) || [];
      const formattedImages = images.map(formatServiceImage);
      const cover = formattedImages.find((img) => img.is_cover) || formattedImages[0] || null;
      const coverImageUrl = cover ? cover.url : null;
      const coverImageSrcset = cover ? cover.srcset || null : null;
      const imageUrls = formattedImages.map((img) => img.url);
      const imageMeta = formattedImages.map((img) => ({
        url: img.url,
        srcset: img.srcset || null,
        width: img.width || 960,
        height: img.height || 640,
        is_cover: Boolean(img.is_cover),
      }));
      const provider = providerMap.get(svc.provider_id);
      const providerBusinessName = provider?.business_name || null;
      const providerAvatarUrl = provider?.avatar_url || null;

      operations.push({ index: { _index: newIndex, _id: svc.id } });
      operations.push(
        buildServiceSearchDoc(svc, {
          coverImageUrl,
          coverImageSrcset,
          imageUrls,
          imageMeta,
          providerBusinessName,
          providerAvatarUrl,
        }),
      );
    }

    if (operations.length > 0) {
      await client.bulk({ body: operations });
      totalIndexed += res.rows.length;
    }

    offset += batchSize;
  }

  const oldIndices = await swapAliasAndDeleteOld(client, alias, newIndex, 'reindex:services');

  const catchUpRes = await pool.query(
    `SELECT ${SERVICE_REINDEX_COLS} FROM services WHERE updated_at >= $1`,
    [startTime],
  );

  if (catchUpRes.rows.length > 0) {
    console.log(`[reindex:services] Catch-up pass indexing ${catchUpRes.rows.length} records...`);
    const serviceIds = catchUpRes.rows.map((r) => r.id);
    const providerIds = catchUpRes.rows.map((r) => r.provider_id);
    const [imageMap, providerMap] = await Promise.all([
      serviceImagesRepository.getReadyImagesByServiceIds(serviceIds),
      providersService.getProvidersByIds(providerIds),
    ]);

    for (const svc of catchUpRes.rows) {
      if (svc.status === 'SUSPENDED' || svc.status === 'DELETED') {
        await client.delete({ index: alias, id: svc.id }).catch(() => {});
        continue;
      }

      const images = imageMap.get(svc.id) || [];
      const formattedImages = images.map(formatServiceImage);
      const cover = formattedImages.find((img) => img.is_cover) || formattedImages[0] || null;
      const coverImageUrl = cover ? cover.url : null;
      const imageUrls = formattedImages.map((img) => img.url);
      const providerBusinessName = providerMap.get(svc.provider_id)?.business_name || null;
      const doc = buildServiceSearchDoc(svc, { coverImageUrl, imageUrls, providerBusinessName });

      await client.index({
        index: alias,
        id: svc.id,
        body: doc,
        version: doc.version,
        version_type: 'external_gte',
      });
    }
    await client.indices.refresh({ index: alias });
  }

  for (const oldIdx of oldIndices) {
    if (oldIdx !== newIndex) {
      console.log(`[reindex:services] Deleting old index ${oldIdx}...`);
      await client.indices.delete({ index: oldIdx }).catch(() => {});
    }
  }

  console.log(`[reindex:services] Reindex complete. Total indexed: ${totalIndexed}`);
  return { newIndex, totalIndexed };
}

if (process.argv[1]?.endsWith('reindex.js')) {
  const target = process.argv[2] || 'all';
  (async () => {
    if (target === 'properties' || target === 'all') {
      await reindexProperties();
    }
    if (target === 'services' || target === 'all') {
      await reindexServices();
    }
    process.exit(0);
  })().catch((err) => {
    console.error('Reindexing failed:', err);
    process.exit(1);
  });
}
