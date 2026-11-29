import { createConsumer } from '../consumer.js';
import { openSearchClient } from '../../infrastructure/opensearch/client.js';
import {
  getPropertiesIndexAlias,
  getServicesIndexAlias,
  buildPropertySearchDoc,
  buildServiceSearchDoc,
} from '../../infrastructure/opensearch/mappings.js';
import { propertiesService } from '../../modules/properties/service.js';
import { propertiesRepository } from '../../modules/properties/repository.js';
import { propertyImagesRepository } from '../../modules/properties/imagesRepository.js';
import { formatImage } from '../../modules/properties/imagesService.js';
import { servicesRepository } from '../../modules/services/repository.js';
import { serviceImagesRepository } from '../../modules/services/imagesRepository.js';
import { formatServiceImage } from '../../modules/services/imagesService.js';
import { providersService } from '../../modules/providers/service.js';
import { logger } from '../../middleware/requestLogger.js';
import { env } from '../../config/env.js';

function isIgnoredVersionOrNotFound(err, allowNotFound = false) {
  const status = err.meta?.statusCode || err.statusCode;
  if (allowNotFound && status === 404) return true;
  return status === 409 || Boolean(err.message?.includes('version_conflict_engine_exception'));
}

export function createSearchIndexConsumer({
  queueUrl = env.SQS_QUEUE_URL_SEARCH_INDEX,
  client = openSearchClient,
  indexPrefix = env.OPENSEARCH_INDEX_PREFIX,
} = {}) {
  const propertiesAlias = getPropertiesIndexAlias(indexPrefix);
  const servicesAlias = getServicesIndexAlias(indexPrefix);

  return createConsumer({
    name: 'search-index',
    queueUrl,
    useProcessedEvents: false,
    handler: async (envelope) => {
      const { eventType, aggregateId } = envelope;

      if (!client) {
        logger.debug({ eventType, aggregateId }, 'OpenSearch disabled; skipping search-index event and acking');
        return;
      }

      if (eventType.startsWith('property.')) {
        const property = await propertiesService.findPropertyInternal(aggregateId);

        if (!property || property.status === 'SUSPENDED' || property.status === 'DELETED') {
          logger.info(
            { propertyId: aggregateId, status: property?.status || 'MISSING' },
            'Property absent/suspended/deleted; removing from search index',
          );
          try {
            await client.delete({
              index: propertiesAlias,
              id: aggregateId,
              ...(property?.version ? { version: Number(property.version), version_type: 'external_gte' } : {}),
            });
          } catch (err) {
            if (isIgnoredVersionOrNotFound(err, true)) return;
            throw err;
          }
          return;
        }

        const [amenityMap, imageRows] = await Promise.all([
          propertiesRepository.getAmenitiesByPropertyIds([property.id]),
          propertyImagesRepository.listReadyByPropertyId(property.id),
        ]);

        const amenities = amenityMap.get(property.id) || [];
        const formattedImages = imageRows.map(formatImage);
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
        const doc = buildPropertySearchDoc(property, {
          amenities,
          coverImageUrl,
          coverImageSrcset,
          imageUrls,
          imageMeta,
        });

        try {
          await client.index({
            index: propertiesAlias,
            id: property.id,
            body: doc,
            version: doc.version,
            version_type: 'external_gte',
          });
          logger.debug({ propertyId: property.id, version: doc.version }, 'Property indexed in OpenSearch');
        } catch (err) {
          if (isIgnoredVersionOrNotFound(err, false)) {
            logger.info(
              { propertyId: property.id, version: doc.version },
              'Stale index write ignored due to existing higher/equal document version (409)',
            );
            return;
          }
          throw err;
        }
        return;
      }

      if (eventType.startsWith('service.')) {
        const service = await servicesRepository.findById(aggregateId);

        if (!service || service.status === 'SUSPENDED' || service.status === 'DELETED') {
          logger.info(
            { serviceId: aggregateId, status: service?.status || 'MISSING' },
            'Service absent/suspended/deleted; removing from search index',
          );
          try {
            await client.delete({
              index: servicesAlias,
              id: aggregateId,
              ...(service?.version ? { version: Number(service.version), version_type: 'external_gte' } : {}),
            });
          } catch (err) {
            if (isIgnoredVersionOrNotFound(err, true)) return;
            throw err;
          }
          return;
        }

        const [imageRows, providerMap] = await Promise.all([
          serviceImagesRepository.listReadyByServiceId(service.id),
          providersService.getProvidersByIds([service.provider_id]).catch(() => new Map()),
        ]);
        const provider = providerMap.get(service.provider_id) || null;
        const formattedImages = imageRows.map(formatServiceImage);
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
        const doc = buildServiceSearchDoc(service, {
          coverImageUrl,
          coverImageSrcset,
          imageUrls,
          imageMeta,
          providerBusinessName: provider?.business_name || null,
          providerAvatarUrl: provider?.avatar_url || null,
        });

        try {
          await client.index({
            index: servicesAlias,
            id: service.id,
            body: doc,
            version: doc.version,
            version_type: 'external_gte',
          });
          logger.debug({ serviceId: service.id, version: doc.version }, 'Service indexed in OpenSearch');
        } catch (err) {
          if (isIgnoredVersionOrNotFound(err, false)) {
            logger.info(
              { serviceId: service.id, version: doc.version },
              'Stale index write ignored due to existing higher/equal document version (409)',
            );
            return;
          }
          throw err;
        }
        return;
      }

      logger.warn({ eventType, aggregateId }, 'Search index consumer: unknown event type; skipping and acking');
    },
  });
}
