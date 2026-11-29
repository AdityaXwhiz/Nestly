import { servicesRepository } from './repository.js';
import { serviceImagesRepository } from './imagesRepository.js';
import { formatServiceImage } from './imagesService.js';
import { buildSrcSet } from '../../infrastructure/s3/imageVariants.js';
import { providersService } from '../providers/service.js';
import { reservationsService } from '../reservations/service.js';
import { availabilityService } from '../availability/service.js';
import { outboxRepository } from '../outbox/repository.js';
import { withTx } from '../../infrastructure/postgres.js';
import { remember, del, delByPrefix, generateSearchCacheKey } from '../../infrastructure/redis/cache.js';
import { computeRatingAvg } from '../../infrastructure/opensearch/mappings.js';
import { AppError } from '../../errors/AppError.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function enumerateCalendarDates(from, to) {
  const dates = [];
  const startMs = Date.parse(`${from}T00:00:00.000Z`);
  const endMs = Date.parse(`${to}T00:00:00.000Z`);
  for (let ms = startMs; ms <= endMs; ms += DAY_MS) {
    dates.push({
      date: new Date(ms).toISOString().slice(0, 10),
      dayStartMs: ms,
      dayEndMs: ms + DAY_MS,
    });
  }
  return dates;
}

function withServiceRatings(service) {
  if (!service) return null;
  const ratingSum = Number(service.rating_sum || 0);
  const ratingCount = Number(service.rating_count || 0);
  const images = Array.isArray(service.images) ? service.images : [];
  const coverImage = images.find((img) => img.is_cover) || images[0] || null;
  return {
    ...service,
    tags: Array.isArray(service.tags) ? service.tags : [],
    included_items: Array.isArray(service.included_items) ? service.included_items : [],
    images,
    cover_image_url: service.cover_image_url !== undefined ? service.cover_image_url : (coverImage ? coverImage.url : null),
    cover_image_srcset:
      service.cover_image_srcset !== undefined
        ? service.cover_image_srcset
        : (coverImage ? coverImage.srcset || null : null),
    rating_sum: ratingSum,
    rating_count: ratingCount,
    rating_avg: computeRatingAvg(ratingSum, ratingCount),
  };
}

export const servicesService = {
  async hydrateServices(rows, { includeProviderDetails = false } = {}) {
    if (!rows || rows.length === 0) return [];
    const serviceIds = rows.map((s) => s.id);
    const providerIds = rows.map((s) => s.provider_id);

    const [imageMap, providerMap] = await Promise.all([
      serviceImagesRepository.getReadyImagesByServiceIds(serviceIds),
      providersService.getProvidersByIds(providerIds),
    ]);

    return rows.map((s) => {
      const images = (imageMap.get(s.id) || []).map(formatServiceImage);
      const provider = providerMap.get(s.provider_id) || null;
      return withServiceRatings({
        ...s,
        images,
        provider_business_name: provider?.business_name || null,
        provider_avatar_url: provider?.avatar_url || null,
        ...(includeProviderDetails && provider ? { provider_bio: provider.bio || null } : {}),
      });
    });
  },

  async createService(data, user) {
    const provider = await providersService.getProviderByUserId(user.id);
    if (!provider) {
      throw new AppError(
        'PROVIDER_PROFILE_REQUIRED',
        400,
        'Provider profile required before creating services',
      );
    }

    const title = data.title || data.name;

    if (data.kind === 'capacity' && (!data.capacity || data.capacity <= 0)) {
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        'Capacity is required and must be greater than 0 for capacity-based services',
      );
    }

    return withTx(async (tx) => {
      const service = await servicesRepository.createService(
        {
          providerId: provider.id,
          title,
          description: data.description,
          category: data.category,
          kind: data.kind,
          priceMinor: data.price_minor,
          currency: data.currency,
          durationMinutes: data.duration_minutes,
          capacity: data.capacity,
          tags: data.tags || [],
          includedItems: data.included_items || [],
          status: data.status,
        },
        tx,
      );

      await outboxRepository.createEvent(
        {
          aggregateId: service.id,
          eventType: 'service.created',
          payload: {
            id: service.id,
            providerId: service.provider_id,
            version: Number(service.version || 1),
          },
        },
        tx,
      );

      return withServiceRatings({
        ...service,
        images: [],
        provider_business_name: provider.business_name,
      });
    });
  },

  async updateService(id, data, user) {
    const existing = await servicesRepository.findById(id);
    if (!existing) {
      throw new AppError('SERVICE_NOT_FOUND', 404, 'Service not found');
    }

    const isAdmin = user.role === 'ADMIN';
    if (!isAdmin) {
      const provider = await providersService.getProviderByUserId(user.id);
      if (!provider || existing.provider_id !== provider.id) {
        throw new AppError('FORBIDDEN', 403, 'You do not own this service');
      }

      if (data.status && existing.status === 'SUSPENDED') {
        throw new AppError(
          'FORBIDDEN',
          403,
          'Suspended services can only be reactivated by an administrator',
        );
      }

      if (data.status && data.status !== 'ACTIVE' && data.status !== 'INACTIVE') {
        throw new AppError(
          'FORBIDDEN',
          403,
          'Providers may only set status to ACTIVE or INACTIVE',
        );
      }
    }

    const updatePayload = { ...data };
    if (updatePayload.name && !updatePayload.title) {
      updatePayload.title = updatePayload.name;
      delete updatePayload.name;
    }

    const merged = { ...existing, ...updatePayload };
    if (merged.kind === 'capacity' && (!merged.capacity || Number(merged.capacity) <= 0)) {
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        'Capacity is required and must be greater than 0 for capacity-based services',
      );
    }

    const updatedService = await withTx(async (tx) => {
      const updated = await servicesRepository.updateService(id, updatePayload, tx);

      const eventType =
        data.status && data.status !== existing.status
          ? 'service.status_changed'
          : 'service.updated';

      await outboxRepository.createEvent(
        {
          aggregateId: id,
          eventType,
          payload: {
            id,
            providerId: updated.provider_id,
            status: updated.status,
            version: Number(updated.version || 1),
          },
        },
        tx,
      );

      return updated;
    });

    await this.invalidateServiceCaches(id);
    const hydrated = await this.hydrateServices([updatedService]);
    return hydrated[0];
  },

  async getServiceById(id, { bypassCache = false } = {}) {
    const fetchDirect = async () => {
      const service = await servicesRepository.findActiveById(id);
      if (!service) {
        throw new AppError('SERVICE_NOT_FOUND', 404, 'Service not found');
      }
      const hydrated = await this.hydrateServices([service], { includeProviderDetails: true });
      return hydrated[0];
    };

    if (bypassCache) {
      return fetchDirect();
    }

    return remember(`cache:service:${id}`, 300, fetchDirect);
  },

  async getServicesByIds(ids, client = undefined) {
    const rows = await servicesRepository.findByIds(ids, client);
    return this.hydrateServices(rows);
  },

  async getServicesMapByIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return new Map();
    const hydrated = await this.getServicesByIds(ids);
    return new Map(hydrated.map((s) => [s.id, s]));
  },

  async listServices(query = {}, { bypassCache = false, includeFacets = false } = {}) {
    const fetchDirect = async () => {
      const limit = Math.min(query.limit || 20, 50);
      const page = query.page || 1;
      const offset = (page - 1) * limit;

      const filters = {
        q: query.q,
        category: query.category,
        kind: query.kind,
        tag: query.tag,
        min_price: query.min_price,
        max_price: query.max_price,
        min_rating: query.min_rating,
        sort: query.sort,
      };

      const promises = [
        servicesRepository.listActive(filters, { limit, offset }),
        servicesRepository.countActive(filters),
      ];
      if (includeFacets) {
        promises.push(servicesRepository.getActiveFacets(filters));
      }

      const [services, total, facets] = await Promise.all(promises);
      const hydrated = await this.hydrateServices(services);

      return {
        services: hydrated,
        ...(includeFacets ? { facets } : {}),
        pagination: {
          page,
          limit,
          total,
          has_more: offset + services.length < total,
        },
      };
    };

    if (bypassCache) {
      return fetchDirect();
    }

    const cacheKey = generateSearchCacheKey('services', { ...query, includeFacets });
    return remember(cacheKey, 30, fetchDirect, { jitterSec: 10 });
  },

  async getSimilarServices(id, { limit = 6 } = {}) {
    const service = await servicesRepository.findActiveById(id);
    if (!service) {
      throw new AppError('SERVICE_NOT_FOUND', 404, 'Service not found');
    }

    return remember(`cache:service:${id}:similar:${limit}`, 60, async () => {
      const rows = await servicesRepository.findSimilarActive(service, limit);
      const hydrated = await this.hydrateServices(rows);
      return { services: hydrated };
    }, { jitterSec: 15 });
  },

  async suggestActive(q, { limit = 6 } = {}) {
    return servicesRepository.suggestActive(q, limit);
  },

  async deleteService(id) {
    await del(`cache:service:${id}`);
    return servicesRepository.deleteById(id);
  },

  async listMyServices(user) {
    const provider = await providersService.getProviderByUserId(user.id);
    if (!provider) {
      return { services: [] };
    }
    const services = await servicesRepository.findByProviderId(provider.id);
    const hydrated = await this.hydrateServices(services);
    return { services: hydrated };
  },

  async findServiceInternal(id, client = undefined) {
    return servicesRepository.findById(id, client);
  },

  async resolveServiceOwnerUserId(serviceId, client = undefined) {
    const service = await servicesRepository.findById(serviceId, client);
    if (!service) return null;
    const provider = await providersService.findProviderInternal(service.provider_id, client);
    return provider ? provider.user_id : null;
  },

  async moderateServiceStatus(id, { status, reason }, client) {
    const existing = await servicesRepository.findByIdForUpdate(id, client);
    if (!existing) {
      throw new AppError('SERVICE_NOT_FOUND', 404, 'Service not found');
    }

    if (status === 'SUSPENDED' && existing.status === 'SUSPENDED') {
      throw new AppError('INVALID_STATUS_TRANSITION', 409, 'Service is already SUSPENDED');
    }

    if (status === 'ACTIVE' && existing.status !== 'SUSPENDED') {
      throw new AppError(
        'INVALID_STATUS_TRANSITION',
        409,
        `Only SUSPENDED services can be reactivated via moderation (current: ${existing.status})`,
      );
    }

    const updated = await servicesRepository.moderateStatus(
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
        eventType: 'service.status_changed',
        payload: {
          id,
          providerId: updated.provider_id,
          status: updated.status,
          version: Number(updated.version || 1),
          reason: updated.suspension_reason,
        },
      },
      client,
    );

    return {
      service: updated,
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

  async invalidateServiceCaches(id) {
    await Promise.all([
      del(`cache:service:${id}`),
      delByPrefix(`cache:service:${id}:similar:`),
      delByPrefix('cache:services:'),
      delByPrefix('cache:search:services:'),
      delByPrefix('cache:search:search:services:'),
      delByPrefix('cache:search:suggest:'),
      del('cache:discover:home'),
    ]);
  },

  async getActiveCategoriesSummary() {
    const rows = await servicesRepository.getActiveCategoriesSummary();
    return rows.map((r) => ({
      category: r.category,
      count: Number(r.count || 0),
      cover_image_url:
        r.cover_image_url ||
        (r.cover_image_key ? formatServiceImage({ key: r.cover_image_key }).url : null),
      cover_image_srcset: buildSrcSet(r.cover_image_variants),
    }));
  },

  /**
   * Indicative batch availability for 1..50 services over [from, to] (YYYY-MM-DD, <= 60 days).
   * Respects module boundaries by querying reservationsService and availabilityService.
   * Checkout and holds remain authoritative.
   */
  async getServicesAvailability({ ids, from, to }, { bypassCache = false } = {}) {
    const sortedIds = [...ids].sort();
    const cacheKey = generateSearchCacheKey('services:availability', {
      ids: sortedIds.join(','),
      from,
      to,
    });

    const computeDirect = async () => {
      const allRows = await servicesRepository.findByIds(ids);
      const activeServices = allRows.filter((s) => s.status === 'ACTIVE');
      const activeById = new Map(activeServices.map((s) => [s.id, s]));

      const exclusiveIds = activeServices
        .filter((s) => s.kind === 'exclusive')
        .map((s) => s.id);
      const capacityIds = activeServices
        .filter((s) => s.kind === 'capacity')
        .map((s) => s.id);
      const activeIds = activeServices.map((s) => s.id);

      const calendarDays = enumerateCalendarDates(from, to);
      const fromIso = `${from}T00:00:00.000Z`;
      const toExclusiveIso = new Date(Date.parse(`${to}T00:00:00.000Z`) + DAY_MS).toISOString();

      const [exclusiveReservations, capacityUsage, capacityOverrides, blockedRanges] =
        await Promise.all([
          reservationsService.listActiveExclusiveServiceReservationsWindow(
            exclusiveIds,
            fromIso,
            toExclusiveIso,
          ),
          reservationsService.listActiveCapacityUsageByServiceAndSlots(capacityIds, from, to),
          reservationsService.listServiceCapacityRowsInRange(capacityIds, from, to),
          availabilityService.listBlockedServiceRanges(activeIds, fromIso, toExclusiveIso),
        ]);

      const exclusiveBySvc = new Map();
      for (const r of exclusiveReservations) {
        if (!exclusiveBySvc.has(r.service_id)) exclusiveBySvc.set(r.service_id, []);
        exclusiveBySvc.get(r.service_id).push({
          startMs: new Date(r.start).getTime(),
          endMs: new Date(r.end).getTime(),
        });
      }

      const blockedBySvc = new Map();
      for (const b of blockedRanges) {
        if (!blockedBySvc.has(b.service_id)) blockedBySvc.set(b.service_id, []);
        blockedBySvc.get(b.service_id).push({
          startMs: new Date(b.start).getTime(),
          endMs: new Date(b.end).getTime(),
        });
      }

      const activeUsageMap = new Map();
      for (const row of capacityUsage) {
        activeUsageMap.set(`${row.service_id}:${row.slot}`, Number(row.active_reserved || 0));
      }

      const overrideCapMap = new Map();
      for (const row of capacityOverrides) {
        overrideCapMap.set(`${row.service_id}:${row.slot}`, Number(row.capacity));
      }

      const results = [];
      for (const id of ids) {
        const svc = activeById.get(id);
        if (!svc) continue;

        const blocks = blockedBySvc.get(svc.id) || [];
        const restrictedDays = [];

        if (svc.kind === 'exclusive') {
          const ranges = [...(exclusiveBySvc.get(svc.id) || []), ...blocks];
          for (const d of calendarDays) {
            const isTaken = ranges.some(
              (rng) => rng.startMs < d.dayEndMs && rng.endMs > d.dayStartMs,
            );
            if (isTaken) {
              restrictedDays.push({
                date: d.date,
                status: 'unavailable',
                remaining: 0,
              });
            }
          }
        } else {
          const baseCapacity = Number(svc.capacity || 0);
          for (const d of calendarDays) {
            const isBlocked = blocks.some(
              (rng) => rng.startMs < d.dayEndMs && rng.endMs > d.dayStartMs,
            );
            if (isBlocked) {
              restrictedDays.push({
                date: d.date,
                status: 'unavailable',
                remaining: 0,
              });
              continue;
            }

            const key = `${svc.id}:${d.date}`;
            const slotCapacity = overrideCapMap.has(key) ? overrideCapMap.get(key) : baseCapacity;
            const activeReserved = activeUsageMap.get(key) || 0;
            const remaining = Math.max(0, slotCapacity - activeReserved);

            if (remaining <= 0) {
              restrictedDays.push({
                date: d.date,
                status: 'full',
                remaining: 0,
              });
            } else if (activeReserved > 0) {
              restrictedDays.push({
                date: d.date,
                status: 'limited',
                remaining,
              });
            }
          }
        }

        results.push({
          service_id: svc.id,
          kind: svc.kind,
          capacity: svc.kind === 'capacity' ? Number(svc.capacity || 0) : 1,
          days: restrictedDays,
        });
      }

      return {
        indicative: true,
        window: { from, to },
        services: results,
      };
    };

    if (bypassCache) {
      return computeDirect();
    }

    return remember(cacheKey, 15, computeDirect, { jitterSec: 3 });
  },

  async applyRatingDelta(id, { sumDelta = 0, countDelta = 0 }, client) {
    const updated = await servicesRepository.adjustRatingAggregate(
      id,
      { sumDelta, countDelta },
      client,
    );
    if (!updated) {
      throw new AppError('SERVICE_NOT_FOUND', 404, 'Service not found');
    }

    const enriched = withServiceRatings(updated);
    await outboxRepository.createEvent(
      {
        aggregateId: id,
        eventType: 'service.updated',
        payload: {
          id,
          providerId: updated.provider_id,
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
  async listServicesForAdmin({ status = null, q = null, page = 1, limit = 20 } = {}) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const offset = (safePage - 1) * safeLimit;

    const { rows, total } = await servicesRepository.listForAdmin(
      { status: status || null, q: q || null },
      { limit: safeLimit, offset },
    );

    const services = await this.hydrateServices(rows);

    return {
      services,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        has_more: offset + services.length < total,
      },
    };
  },

  /**
   * Non-pricing visual display metadata for orders/trips (BR-04 safe: never touches order prices/titles).
   */
  async getDisplayMetadataMap(serviceIds = []) {
    const uniqueIds = [...new Set((serviceIds || []).filter(Boolean))];
    if (uniqueIds.length === 0) return new Map();

    const rows = await servicesRepository.findByIds(uniqueIds);
    const hydrated = await this.hydrateServices(rows);
    const map = new Map();
    for (const svc of hydrated) {
      map.set(svc.id, {
        cover_image_url: svc.cover_image_url || null,
        cover_image_srcset: svc.cover_image_srcset || null,
        category: svc.category || null,
        kind: svc.kind || null,
        provider_business_name: svc.provider_business_name || null,
      });
    }
    return map;
  },
};
