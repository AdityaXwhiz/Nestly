import { propertiesRepository } from './repository.js';
import { propertyImagesRepository } from './imagesRepository.js';
import { formatImage } from './imagesService.js';
import { buildSrcSet } from '../../infrastructure/s3/imageVariants.js';
import { outboxRepository } from '../outbox/repository.js';
import { usersService } from '../users/service.js';
import { servicesService } from '../services/service.js';
import { packagesService } from '../packages/service.js';
import { withTx } from '../../infrastructure/postgres.js';
import { remember, del, delByPrefix, generateSearchCacheKey } from '../../infrastructure/redis/cache.js';
import { computeRatingAvg } from '../../infrastructure/opensearch/mappings.js';
import { AppError } from '../../errors/AppError.js';

function withPropertyRatings(property) {
  if (!property) return null;
  const ratingSum = Number(property.rating_sum || 0);
  const ratingCount = Number(property.rating_count || 0);
  const images = Array.isArray(property.images) ? property.images : [];
  const coverImage = images.find((img) => img.is_cover) || images[0] || null;
  return {
    ...property,
    latitude: property.latitude !== null && property.latitude !== undefined ? Number(property.latitude) : null,
    longitude: property.longitude !== null && property.longitude !== undefined ? Number(property.longitude) : null,
    highlights: Array.isArray(property.highlights) ? property.highlights : [],
    supported_event_types: Array.isArray(property.supported_event_types) ? property.supported_event_types : [],
    venue_experience:
      property.venue_experience && typeof property.venue_experience === 'object'
        ? property.venue_experience
        : {},
    cover_image_url: property.cover_image_url !== undefined ? property.cover_image_url : (coverImage ? coverImage.url : null),
    cover_image_srcset:
      property.cover_image_srcset !== undefined
        ? property.cover_image_srcset
        : (coverImage ? coverImage.srcset || null : null),
    rating_sum: ratingSum,
    rating_count: ratingCount,
    rating_avg: computeRatingAvg(ratingSum, ratingCount),
  };
}

function resolveLocationAndCity(data, existing = null) {
  const city = data.city ?? existing?.city ?? data.location ?? existing?.location ?? '';
  const state = data.state ?? existing?.state ?? '';
  const location =
    data.location ??
    existing?.location ??
    (state ? `${city}, ${state}` : city);
  return { city, state, location };
}

export const propertiesService = {
  async createProperty(data, user) {
    const { city, state, location } = resolveLocationAndCity(data);

    return withTx(async (tx) => {
      const property = await propertiesRepository.createProperty(
        {
          hostId: user.id,
          title: data.title,
          description: data.description,
          location,
          city,
          state,
          propertyType: data.property_type || 'villa',
          latitude: data.latitude ?? null,
          longitude: data.longitude ?? null,
          highlights: data.highlights || [],
          capacity: data.capacity,
          pricingMinor: data.pricing_minor,
          currency: data.currency,
          status: data.status,
          supportedEventTypes: data.supported_event_types || [],
          venueExperience: data.venue_experience || {},
        },
        tx,
      );

      const amenities = await propertiesRepository.setAmenities(
        property.id,
        data.amenities || [],
        tx,
      );

      await outboxRepository.createEvent(
        {
          aggregateId: property.id,
          eventType: 'property.created',
          payload: {
            id: property.id,
            hostId: property.host_id,
            version: Number(property.version || 1),
          },
        },
        tx,
      );

      return withPropertyRatings({
        ...property,
        amenities,
        images: [],
      });
    });
  },

  async updateProperty(id, data, user) {
    const existing = await propertiesRepository.findById(id);
    if (!existing) {
      throw new AppError('PROPERTY_NOT_FOUND', 404, 'Property not found');
    }

    const isAdmin = user.role === 'ADMIN';
    if (!isAdmin && existing.host_id !== user.id) {
      throw new AppError('FORBIDDEN', 403, 'You do not own this property');
    }

    if (data.status && !isAdmin) {
      if (existing.status === 'SUSPENDED') {
        throw new AppError(
          'FORBIDDEN',
          403,
          'Suspended properties can only be reactivated by an administrator',
        );
      }
      if (data.status !== 'ACTIVE' && data.status !== 'INACTIVE') {
        throw new AppError(
          'FORBIDDEN',
          403,
          'Hosts may only set status to ACTIVE or INACTIVE',
        );
      }
    }

    const updatePayload = { ...data };
    if (data.location !== undefined && data.city === undefined) {
      updatePayload.city = data.location;
    } else if (data.city !== undefined && data.location === undefined) {
      const stateVal = data.state !== undefined ? data.state : existing.state;
      updatePayload.location = stateVal ? `${data.city}, ${stateVal}` : data.city;
    }

    const result = await withTx(async (tx) => {
      let updated = await propertiesRepository.updateProperty(id, updatePayload, tx);

      let amenities;
      if (data.amenities !== undefined) {
        amenities = await propertiesRepository.setAmenities(id, data.amenities, tx);
        const directFields = [
          'title',
          'description',
          'location',
          'city',
          'state',
          'property_type',
          'latitude',
          'longitude',
          'highlights',
          'capacity',
          'pricing_minor',
          'currency',
          'status',
          'supported_event_types',
          'venue_experience',
        ];
        const hasDirectUpdates = directFields.some((f) => updatePayload[f] !== undefined);
        if (!hasDirectUpdates) {
          updated = await propertiesRepository.bumpPropertyVersion(id, tx);
        }
      } else {
        const amenityMap = await propertiesRepository.getAmenitiesByPropertyIds([id], tx);
        amenities = amenityMap.get(id) || [];
      }

      const imageRows = await propertyImagesRepository.listReadyByPropertyId(id, tx);
      const images = imageRows.map(formatImage);

      const eventType =
        data.status && data.status !== existing.status
          ? 'property.status_changed'
          : 'property.updated';

      await outboxRepository.createEvent(
        {
          aggregateId: id,
          eventType,
          payload: {
            id,
            hostId: updated.host_id,
            status: updated.status,
            version: Number(updated.version || 1),
          },
        },
        tx,
      );

      return withPropertyRatings({
        ...updated,
        amenities,
        images,
      });
    });

    await this.invalidatePropertyCaches(id);
    return result;
  },

  async hydrateProperties(rows, { includeHostName = false } = {}) {
    if (!rows || rows.length === 0) return [];
    const propertyIds = rows.map((p) => p.id);
    const [amenityMap, imageMap] = await Promise.all([
      propertiesRepository.getAmenitiesByPropertyIds(propertyIds),
      propertyImagesRepository.getReadyImagesByPropertyIds(propertyIds),
    ]);

    let hostNameMap = null;
    if (includeHostName) {
      hostNameMap = new Map();
      const hostIds = [...new Set(rows.map((r) => r.host_id))];
      const hostUsers = await Promise.all(
        hostIds.map((hid) => usersService.findUserInternal(hid).catch(() => null)),
      );
      for (const u of hostUsers) {
        if (u) hostNameMap.set(u.id, u.first_name || 'Host');
      }
    }

    return rows.map((p) => {
      const images = (imageMap.get(p.id) || []).map(formatImage);
      return withPropertyRatings({
        ...p,
        amenities: amenityMap.get(p.id) || [],
        images,
        ...(hostNameMap ? { host_name: hostNameMap.get(p.host_id) || 'Host' } : {}),
      });
    });
  },

  async getPropertyById(id, { bypassCache = false } = {}) {
    const fetchDirect = async () => {
      const property = await propertiesRepository.findActiveById(id);
      if (!property) {
        throw new AppError('PROPERTY_NOT_FOUND', 404, 'Property not found');
      }
      const hydrated = await this.hydrateProperties([property], { includeHostName: true });
      return hydrated[0];
    };

    if (bypassCache) {
      return fetchDirect();
    }

    return remember(`cache:property:${id}`, 300, fetchDirect);
  },

  async getPropertiesMapByIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return new Map();
    const rows = await propertiesRepository.findByIds(ids);
    const hydrated = await this.hydrateProperties(rows);
    return new Map(hydrated.map((p) => [p.id, p]));
  },

  async listProperties(query = {}, { bypassCache = false, includeFacets = false } = {}) {
    const fetchDirect = async () => {
      const limit = Math.min(query.limit || 20, 50);
      const page = query.page || 1;
      const offset = (page - 1) * limit;

      const filters = {
        q: query.q,
        location: query.location,
        city: query.city,
        property_type: query.property_type,
        min_capacity: query.min_capacity,
        min_price: query.min_price,
        max_price: query.max_price,
        min_rating: query.min_rating,
        event_type: query.event_type,
        sort: query.sort,
        amenities: query.amenities,
        north: query.north,
        south: query.south,
        east: query.east,
        west: query.west,
      };

      const promises = [
        propertiesRepository.listActive(filters, { limit, offset }),
        propertiesRepository.countActive(filters),
      ];
      if (includeFacets) {
        promises.push(propertiesRepository.getActiveFacets(filters));
      }

      const [properties, total, facets] = await Promise.all(promises);
      const hydrated = await this.hydrateProperties(properties);

      return {
        properties: hydrated,
        ...(includeFacets ? { facets } : {}),
        pagination: {
          page,
          limit,
          total,
          has_more: offset + properties.length < total,
        },
      };
    };

    if (bypassCache) {
      return fetchDirect();
    }

    const cacheKey = generateSearchCacheKey('properties', { ...query, includeFacets });
    return remember(cacheKey, 30, fetchDirect, { jitterSec: 10 });
  },

  async getSimilarProperties(id, { limit = 6 } = {}) {
    const property = await propertiesRepository.findActiveById(id);
    if (!property) {
      throw new AppError('PROPERTY_NOT_FOUND', 404, 'Property not found');
    }

    return remember(`cache:property:${id}:similar:${limit}`, 60, async () => {
      const rows = await propertiesRepository.findSimilarActive(property, limit);
      const hydrated = await this.hydrateProperties(rows);
      return { properties: hydrated };
    }, { jitterSec: 15 });
  },

  /**
   * Returns venue-curated pre-selected event setups (grouped by event type) + matched packages.
   * Uses server-computed integer minor units strictly from DB service prices (zero client math).
   * Strictly calls servicesService & packagesService to preserve module table boundaries.
   */
  async getPropertyRecommendations(id, { event_type = null } = {}) {
    const property = await propertiesRepository.findActiveById(id);
    if (!property) {
      throw new AppError('PROPERTY_NOT_FOUND', 404, 'Property not found');
    }

    const cacheKey = `cache:property:${id}:recommendations:${event_type || 'all'}`;
    return remember(
      cacheKey,
      60,
      async () => {
        const supportedTypes =
          Array.isArray(property.supported_event_types) && property.supported_event_types.length > 0
            ? property.supported_event_types
            : ['wedding', 'birthday', 'corporate'];

        const [links, packagesRes] = await Promise.all([
          propertiesRepository.listRecommendedServiceLinks(id),
          packagesService.listPublicPackages({ limit: 10 }).catch(() => ({ packages: [] })),
        ]);

        const venuePerDayMinor = Number(property.pricing_minor || 0);
        const currency = property.currency || 'INR';

        // Hydrate curated service links via servicesService (strictly ACTIVE services)
        const linkedServiceIds = [...new Set(links.map((l) => l.service_id))];
        const serviceMap =
          linkedServiceIds.length > 0
            ? await servicesService.getServicesMapByIds(linkedServiceIds)
            : new Map();

        const grouped = new Map();
        for (const link of links) {
          const svc = serviceMap.get(link.service_id);
          if (!svc || svc.status !== 'ACTIVE') continue;
          if (!grouped.has(link.event_type)) {
            grouped.set(link.event_type, []);
          }
          grouped.get(link.event_type).push({
            ...svc,
            is_preselected: Boolean(link.is_preselected),
            host_note: link.host_note || '',
            sort_order: Number(link.sort_order || 0),
          });
        }

        // Fallback for freshly created host listings without custom links yet
        if (grouped.size === 0) {
          const fallbackRes = await servicesService
            .listServices({ sort: 'rating_desc', limit: 6 }, { bypassCache: false })
            .catch(() => ({ services: [] }));
          const activeFallbacks = (fallbackRes.services || []).filter((s) => s.status === 'ACTIVE');
          const primaryEvent = supportedTypes[0] || 'wedding';
          if (activeFallbacks.length > 0) {
            const seenCats = new Set();
            let preselectedCount = 0;
            const defaultItems = activeFallbacks.slice(0, 5).map((svc, idx) => {
              const shouldPreselect = !seenCats.has(svc.category) && preselectedCount < 3;
              if (shouldPreselect) {
                seenCats.add(svc.category);
                preselectedCount += 1;
              }
              return {
                ...svc,
                is_preselected: shouldPreselect,
                host_note: shouldPreselect
                  ? `Top-rated ${svc.category.replace(/_/g, ' ')} partner suited for ${property.title}`
                  : '',
                sort_order: idx,
              };
            });
            grouped.set(primaryEvent, defaultItems);
          }
        }

        const buildSetupDto = (evType, items) => {
          const preselected = items.filter((s) => s.is_preselected);
          const preselectedServicesMinor = preselected.reduce(
            (sum, s) => sum + Number(s.price_minor || 0),
            0,
          );
          return {
            event_type: evType,
            services: items,
            preselected_service_ids: preselected.map((s) => s.id),
            venue_per_day_minor: venuePerDayMinor,
            preselected_services_minor: preselectedServicesMinor,
            estimated_one_day_total_minor: venuePerDayMinor + preselectedServicesMinor,
            currency,
          };
        };

        const setups = {};
        const availableEventTypes = [];
        for (const [evType, items] of grouped.entries()) {
          availableEventTypes.push(evType);
          setups[evType] = buildSetupDto(evType, items);
        }

        const defaultEventType = availableEventTypes[0] || supportedTypes[0] || 'wedding';
        const selectedEventType =
          event_type && setups[event_type] ? event_type : defaultEventType;

        const allPackages = packagesRes.packages || [];
        const matchedPackages = allPackages
          .filter(
            (p) =>
              !selectedEventType ||
              p.event_type === selectedEventType ||
              supportedTypes.includes(p.event_type),
          )
          .slice(0, 4);

        return {
          property_id: id,
          default_event_type: defaultEventType,
          selected_event_type: selectedEventType,
          available_event_types: availableEventTypes,
          active_setup: setups[selectedEventType] || null,
          setups,
          packages: matchedPackages.length > 0 ? matchedPackages : allPackages.slice(0, 3),
        };
      },
      { jitterSec: 15 },
    );
  },

  async suggestActive(q, { limit = 8 } = {}) {
    return propertiesRepository.suggestActive(q, limit);
  },

  async deleteProperty(id) {
    await del(`cache:property:${id}`);
    return propertiesRepository.deleteById(id);
  },

  async listMyProperties(hostId) {
    const properties = await propertiesRepository.findByHostId(hostId);
    if (!properties || properties.length === 0) {
      return { properties: [] };
    }

    const enriched = await this.hydrateProperties(properties);
    return { properties: enriched };
  },

  async findPropertyInternal(id, client = undefined) {
    return propertiesRepository.findById(id, client);
  },

  async moderatePropertyStatus(id, { status, reason }, client) {
    const existing = await propertiesRepository.findByIdForUpdate(id, client);
    if (!existing) {
      throw new AppError('PROPERTY_NOT_FOUND', 404, 'Property not found');
    }

    if (status === 'SUSPENDED' && existing.status === 'SUSPENDED') {
      throw new AppError('INVALID_STATUS_TRANSITION', 409, 'Property is already SUSPENDED');
    }

    if (status === 'ACTIVE' && existing.status !== 'SUSPENDED') {
      throw new AppError(
        'INVALID_STATUS_TRANSITION',
        409,
        `Only SUSPENDED properties can be reactivated via moderation (current: ${existing.status})`,
      );
    }

    const updated = await propertiesRepository.moderateStatus(
      id,
      {
        status,
        suspensionReason: status === 'SUSPENDED' ? reason : null,
      },
      client,
    );

    await outboxRepository.createEvent(
      {
        aggregateId: id,
        eventType: 'property.status_changed',
        payload: {
          id,
          hostId: updated.host_id,
          status: updated.status,
          version: Number(updated.version || 1),
          reason: updated.suspension_reason,
        },
      },
      client,
    );

    return {
      property: updated,
      beforeState: {
        status: existing.status,
        suspension_reason: existing.suspension_reason,
      },
      afterState: {
        status: updated.status,
        suspension_reason: updated.suspension_reason,
      },
    };
  },

  async invalidatePropertyCaches(id) {
    await Promise.all([
      del(`cache:property:${id}`),
      delByPrefix(`cache:property:${id}:similar:`),
      delByPrefix('cache:properties:'),
      delByPrefix('cache:search:properties:'),
      delByPrefix('cache:search:search:properties:'),
      delByPrefix('cache:search:suggest:'),
      del('cache:discover:home'),
    ]);
  },

  async listPublicHostListings(hostId, { limit = 12 } = {}) {
    const rows = await propertiesRepository.findActiveByHostId(hostId, limit);
    const hydrated = await this.hydrateProperties(rows);
    return hydrated.map((p) => ({
      id: p.id,
      title: p.title,
      city: p.city || p.location || '',
      state: p.state || '',
      location: p.location || '',
      property_type: p.property_type || 'villa',
      capacity: Number(p.capacity),
      pricing_minor: Number(p.pricing_minor),
      currency: p.currency,
      cover_image_url: p.cover_image_url || null,
      cover_image_srcset: p.cover_image_srcset || null,
      images: (p.images || []).slice(0, 5),
      highlights: p.highlights || [],
      supported_event_types: p.supported_event_types || [],
      rating_avg: Number(p.rating_avg || 0),
      rating_count: Number(p.rating_count || 0),
    }));
  },

  async getPublicHostListingStats(hostId) {
    const row = await propertiesRepository.getActiveStatsByHostId(hostId);
    const ratingSum = Number(row.rating_sum || 0);
    const ratingCount = Number(row.rating_count || 0);
    return {
      listing_count: Number(row.listing_count || 0),
      rating_sum: ratingSum,
      rating_count: ratingCount,
      rating_avg: computeRatingAvg(ratingSum, ratingCount),
    };
  },

  async getActiveCitiesSummary({ limit = 12 } = {}) {
    const rows = await propertiesRepository.getActiveCitiesSummary(limit);
    return rows.map((r) => ({
      name: r.name,
      state: r.state || '',
      count: Number(r.count || 0),
      min_price_minor: r.min_price_minor !== null && r.min_price_minor !== undefined ? Number(r.min_price_minor) : null,
      currency: r.currency || 'INR',
      cover_image_url: r.cover_image_url || (r.cover_image_key ? formatImage({ key: r.cover_image_key }).url : null),
      cover_image_srcset: buildSrcSet(r.cover_image_variants),
    }));
  },

  async applyRatingDelta(id, { sumDelta = 0, countDelta = 0 }, client) {
    const updated = await propertiesRepository.adjustRatingAggregate(
      id,
      { sumDelta, countDelta },
      client,
    );
    if (!updated) {
      throw new AppError('PROPERTY_NOT_FOUND', 404, 'Property not found');
    }

    const enriched = withPropertyRatings(updated);
    await outboxRepository.createEvent(
      {
        aggregateId: id,
        eventType: 'property.updated',
        payload: {
          id,
          hostId: updated.host_id,
          rating_sum: enriched.rating_sum,
          rating_count: enriched.rating_count,
          rating_avg: enriched.rating_avg,
          version: Number(updated.version || 1),
        },
      },
      client,
    );

    return enriched;
  },

  /**
   * Admin moderation listing query (includes ACTIVE, INACTIVE, SUSPENDED, DRAFT, DELETED + suspension_reason).
   */
  async listPropertiesForAdmin({ status = null, q = null, page = 1, limit = 20 } = {}) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const offset = (safePage - 1) * safeLimit;

    const { rows, total } = await propertiesRepository.listForAdmin(
      { status: status || null, q: q || null },
      { limit: safeLimit, offset },
    );

    const propIds = rows.map((p) => p.id);
    const imageMap = await propertyImagesRepository.getReadyImagesByPropertyIds(propIds);

    const properties = rows.map((p) => {
      const images = (imageMap.get(p.id) || []).map(formatImage);
      return withPropertyRatings({
        ...p,
        images,
      });
    });

    return {
      properties,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        has_more: offset + properties.length < total,
      },
    };
  },

  /**
   * Non-pricing visual display metadata for orders/trips (BR-04 safe: never touches order prices/titles).
   */
  async getDisplayMetadataMap(propertyIds = []) {
    const uniqueIds = [...new Set((propertyIds || []).filter(Boolean))];
    if (uniqueIds.length === 0) return new Map();

    const [rows, imageMap] = await Promise.all([
      propertiesRepository.findByIdsInternal(uniqueIds),
      propertyImagesRepository.getReadyImagesByPropertyIds(uniqueIds),
    ]);

    const map = new Map();
    for (const p of rows) {
      const images = (imageMap.get(p.id) || []).map(formatImage);
      const cover = images.find((img) => img.is_cover) || images[0] || null;
      map.set(p.id, {
        cover_image_url: cover?.url || null,
        cover_image_srcset: cover?.srcset || null,
        city: p.city || null,
        location: p.location || null,
      });
    }
    return map;
  },
};
