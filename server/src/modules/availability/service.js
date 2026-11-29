import { availabilityRepository } from './repository.js';
import { propertiesService } from '../properties/service.js';
import { reservationsService } from '../reservations/service.js';
import { withTx } from '../../infrastructure/postgres.js';
import { remember, generateSearchCacheKey } from '../../infrastructure/redis/cache.js';
import { AppError } from '../../errors/AppError.js';

function resolveCalendarWindow({ month, from, to }) {
  if (from && to) return { from, to };
  const target = month || new Date().toISOString().slice(0, 7);
  const [y, m] = target.split('-').map(Number);
  const startDate = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0));
  const endDate = new Date(Date.UTC(y, m, 1, 0, 0, 0));
  return {
    from: startDate.toISOString(),
    to: endDate.toISOString(),
  };
}

async function assertHostOwnsProperty(propertyId, user) {
  const property = await propertiesService.findPropertyInternal(propertyId);
  if (!property) {
    throw new AppError('PROPERTY_NOT_FOUND', 404, 'Property not found');
  }
  if (user.role !== 'ADMIN' && property.host_id !== user.id) {
    throw new AppError('FORBIDDEN', 403, 'You do not own this property');
  }
  return property;
}

export const availabilityService = {
  async getPropertyAvailability(propertyId, from, to) {
    await propertiesService.getPropertyById(propertyId, { bypassCache: true });

    const [reservations, blocked] = await Promise.all([
      reservationsService.listActivePropertyWindow(propertyId, from, to),
      availabilityRepository.getHostBlockedRanges(propertyId, from, to),
    ]);

    const unavailableRanges = [
      ...reservations.map((r) => ({
        start: r.start,
        end: r.end,
        reason: 'RESERVED',
        status: r.status,
      })),
      ...blocked.map((b) => ({
        start: b.start,
        end: b.end,
        reason: 'BLOCKED',
      })),
    ].sort((a, b) => new Date(a.start) - new Date(b.start));

    return {
      property_id: propertyId,
      indicative: true,
      window: {
        from,
        to,
      },
      unavailable_ranges: unavailableRanges,
    };
  },

  async getHostCalendar(propertyId, query = {}, user) {
    await assertHostOwnsProperty(propertyId, user);
    const { from, to } = resolveCalendarWindow(query);

    const [reservations, blockedDates] = await Promise.all([
      reservationsService.listActivePropertyWindow(propertyId, from, to),
      availabilityRepository.getHostBlockedRanges(propertyId, from, to),
    ]);

    return {
      property_id: propertyId,
      window: { from, to },
      reservations,
      blocked_dates: blockedDates,
    };
  },

  async createBlockedDate(propertyId, { slot_start: slotStart, slot_end: slotEnd, reason = null }, user) {
    await assertHostOwnsProperty(propertyId, user);

    return withTx(async (tx) => {
      const hasReservation = await reservationsService.hasOverlappingPropertyReservation(
        propertyId,
        slotStart,
        slotEnd,
        tx,
      );
      if (hasReservation) {
        throw new AppError(
          'RESOURCE_CONFLICT',
          409,
          'Cannot block dates that overlap an existing confirmed booking or active hold',
        );
      }

      const blockedDate = await availabilityRepository.insertBlockedRange(
        { propertyId, slotStart, slotEnd, reason },
        tx,
      );
      return { blocked_date: blockedDate };
    });
  },

  async deleteBlockedDate(propertyId, blockId, user) {
    await assertHostOwnsProperty(propertyId, user);
    const deleted = await availabilityRepository.deleteBlockedRange(blockId, propertyId);
    if (!deleted) {
      throw new AppError('BLOCKED_DATE_NOT_FOUND', 404, 'Blocked date range not found');
    }
    return { deleted: true, id: blockId };
  },

  async listBlockedServiceRanges(serviceIds, fromIso, toIso, client = undefined) {
    return availabilityRepository.getBlockedServiceRanges(serviceIds, fromIso, toIso, client);
  },

  async listOverlappingBlockedPropertyIds(propertyIds, fromIso, toIso, client = undefined) {
    return availabilityRepository.listOverlappingBlockedPropertyIds(propertyIds, fromIso, toIso, client);
  },

  /**
   * Indicative batch availability check for up to 50 properties (POST /api/v1/properties/availability-check).
   * Cached briefly (~15s); never used for authoritative booking decisions.
   */
  async checkPropertiesAvailability({ ids, from, to }, { bypassCache = false } = {}) {
    const uniqueIds = [...new Set(ids)];
    const sortedIds = [...uniqueIds].sort();
    const cacheKey = generateSearchCacheKey('properties:availability-check', {
      ids: sortedIds.join(','),
      from,
      to,
    });

    const computeDirect = async () => {
      const fromIso = `${from}T00:00:00.000Z`;
      const toIso = `${to}T23:59:59.999Z`;

      const [reservedIds, blockedIds] = await Promise.all([
        reservationsService.listOverlappingReservedPropertyIds(uniqueIds, fromIso, toIso),
        availabilityRepository.listOverlappingBlockedPropertyIds(uniqueIds, fromIso, toIso),
      ]);

      const reservedSet = new Set(reservedIds);
      const blockedSet = new Set(blockedIds);
      const availability = {};
      const unavailableIds = [];

      for (const id of uniqueIds) {
        if (reservedSet.has(id)) {
          availability[id] = { available: false, reason: 'RESERVED' };
          unavailableIds.push(id);
        } else if (blockedSet.has(id)) {
          availability[id] = { available: false, reason: 'BLOCKED' };
          unavailableIds.push(id);
        } else {
          availability[id] = { available: true };
        }
      }

      return {
        indicative: true,
        window: { from, to },
        availability,
        unavailable_ids: unavailableIds,
      };
    };

    if (bypassCache) {
      return computeDirect();
    }

    return remember(cacheKey, 15, computeDirect, { jitterSec: 3 });
  },
};
