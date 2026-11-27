import { servicesRepository } from './repository.js';
import { providersService } from '../providers/service.js';
import { outboxRepository } from '../outbox/repository.js';
import { withTx } from '../../infrastructure/postgres.js';
import { remember, del, delByPrefix, generateSearchCacheKey } from '../../infrastructure/redis/cache.js';
import { computeRatingAvg } from '../../infrastructure/opensearch/mappings.js';
import { AppError } from '../../errors/AppError.js';

function withServiceRatings(service) {
  if (!service) return null;
  const ratingSum = Number(service.rating_sum || 0);
  const ratingCount = Number(service.rating_count || 0);
  return {
    ...service,
    rating_sum: ratingSum,
    rating_count: ratingCount,
    rating_avg: computeRatingAvg(ratingSum, ratingCount),
  };
}

export const servicesService = {
  async createService(data, user) {
    // Cross-module service call: services module never queries providers table directly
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

      return withServiceRatings(service);
    });
  },

  async updateService(id, data, user) {
    const existing = await servicesRepository.findById(id);
    if (!existing) {
      throw new AppError('SERVICE_NOT_FOUND', 404, 'Service not found');
    }

    // Service-layer ownership verification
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

    // Validate kind and capacity against merged (existing + changed) values
    const merged = { ...existing, ...updatePayload };
    if (merged.kind === 'capacity' && (!merged.capacity || Number(merged.capacity) <= 0)) {
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        'Capacity is required and must be greater than 0 for capacity-based services',
      );
    }

    return withTx(async (tx) => {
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

      await del(`cache:service:${id}`);
      return withServiceRatings(updated);
    });
  },

  async getServiceById(id, { bypassCache = false } = {}) {
    const fetchDirect = async () => {
      const service = await servicesRepository.findActiveById(id);
      if (!service) {
        throw new AppError('SERVICE_NOT_FOUND', 404, 'Service not found');
      }
      return withServiceRatings(service);
    };

    if (bypassCache) {
      return fetchDirect();
    }

    return remember(`cache:service:${id}`, 300, fetchDirect);
  },

  async getServicesByIds(ids, client = undefined) {
    const rows = await servicesRepository.findByIds(ids, client);
    return rows.map(withServiceRatings);
  },

  async listServices(query = {}, { bypassCache = false } = {}) {
    const fetchDirect = async () => {
      const limit = Math.min(query.limit || 20, 50);
      const page = query.page || 1;
      const offset = (page - 1) * limit;

      const filters = {
        q: query.q,
        category: query.category,
        max_price: query.max_price,
        min_rating: query.min_rating,
        sort: query.sort,
      };

      const [services, total] = await Promise.all([
        servicesRepository.listActive(filters, { limit, offset }),
        servicesRepository.countActive(filters),
      ]);

      return {
        services: services.map(withServiceRatings),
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

    const cacheKey = generateSearchCacheKey('services', query);
    return remember(cacheKey, 30, fetchDirect, { jitterSec: 10 });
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
    return { services: services.map(withServiceRatings) };
  },

  /**
   * Internal cross-module lookup (does not filter out INACTIVE services).
   */
  async findServiceInternal(id, client = undefined) {
    return servicesRepository.findById(id, client);
  },

  /**
   * Resolve the provider's user_id for a given service ID using service calls.
   */
  async resolveServiceOwnerUserId(serviceId, client = undefined) {
    const service = await servicesRepository.findById(serviceId, client);
    if (!service) return null;
    const provider = await providersService.findProviderInternal(service.provider_id, client);
    return provider ? provider.user_id : null;
  },

  /**
   * Admin moderation transition inside an existing transaction (Step 14B).
   * Bumps version (via DB trigger) and emits service.status_changed outbox event.
   */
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
      delByPrefix('cache:search:services:'),
      delByPrefix('cache:search:search:services:'),
    ]);
  },

  /**
   * Atomically apply review rating deltas in SQL inside an existing transaction,
   * bumping version (via DB trigger) and emitting service.updated outbox event.
   */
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
};
