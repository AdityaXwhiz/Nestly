import { propertiesService } from '../properties/service.js';
import { ordersService } from '../orders/service.js';
import { availabilityService } from '../availability/service.js';
import { reviewsService } from '../reviews/service.js';
import { usersService } from '../users/service.js';
import { computeRatingAvg } from '../../infrastructure/opensearch/mappings.js';
import { AppError } from '../../errors/AppError.js';

export const hostService = {
  /**
   * Public host profile (GET /api/v1/hosts/:id).
   * Strict public fields only (never exposes email, phone, or internal status).
   */
  async getPublicHostProfile(hostId) {
    const identity = await usersService.getPublicHostIdentity(hostId);
    const [stats, listings] = await Promise.all([
      propertiesService.getPublicHostListingStats(hostId),
      propertiesService.listPublicHostListings(hostId, { limit: 12 }),
    ]);

    return {
      host: {
        id: identity.id,
        first_name: identity.first_name,
        avatar_url: identity.avatar_url,
        member_since: identity.member_since,
        listing_count: stats.listing_count,
        rating_avg: stats.rating_avg,
        rating_count: stats.rating_count,
      },
      listings,
    };
  },
  async listHostOrders(query = {}, user) {
    const { properties } = await propertiesService.listMyProperties(user.id);
    let targetIds = properties.map((p) => p.id);

    if (query.property_id) {
      const prop = await propertiesService.findPropertyInternal(query.property_id);
      if (!prop) {
        throw new AppError('PROPERTY_NOT_FOUND', 404, 'Property not found');
      }
      if (prop.host_id !== user.id) {
        throw new AppError('FORBIDDEN', 403, 'You do not own this property');
      }
      targetIds = [prop.id];
    }

    return ordersService.listOrdersForResourceOwner({
      resourceType: 'PROPERTY',
      resourceIds: targetIds,
      status: query.status || null,
      page: query.page,
      limit: query.limit,
    });
  },

  async getHostStats(user) {
    const { properties } = await propertiesService.listMyProperties(user.id);
    const propertyIds = properties.map((p) => p.id);
    const orderStats = await ordersService.getOwnerOrderStats({
      resourceType: 'PROPERTY',
      resourceIds: propertyIds,
    });

    const totalRatingSum = properties.reduce((acc, p) => acc + Number(p.rating_sum || 0), 0);
    const totalRatingCount = properties.reduce((acc, p) => acc + Number(p.rating_count || 0), 0);

    return {
      stats: {
        ...orderStats,
        total_listings: properties.length,
        active_listings: properties.filter((p) => p.status === 'ACTIVE').length,
        suspended_listings: properties.filter((p) => p.status === 'SUSPENDED').length,
        rating_count: totalRatingCount,
        average_rating: computeRatingAvg(totalRatingSum, totalRatingCount),
      },
    };
  },

  async getPropertyCalendar(propertyId, query, user) {
    return availabilityService.getHostCalendar(propertyId, query, user);
  },

  async createBlockedDate(propertyId, body, user) {
    return availabilityService.createBlockedDate(propertyId, body, user);
  },

  async deleteBlockedDate(propertyId, blockId, user) {
    return availabilityService.deleteBlockedDate(propertyId, blockId, user);
  },

  async listHostReviews(query = {}, user) {
    const { properties } = await propertiesService.listMyProperties(user.id);
    const titleMap = new Map(properties.map((p) => [p.id, p.title]));
    let targetIds = properties.map((p) => p.id);

    if (query.property_id) {
      if (!titleMap.has(query.property_id)) {
        const prop = await propertiesService.findPropertyInternal(query.property_id);
        if (!prop) {
          throw new AppError('PROPERTY_NOT_FOUND', 404, 'Property not found');
        }
        if (prop.host_id !== user.id) {
          throw new AppError('FORBIDDEN', 403, 'You do not own this property');
        }
      }
      targetIds = [query.property_id];
    }

    return reviewsService.listVisibleReviewsForResources({
      resourceType: 'PROPERTY',
      resourceIds: targetIds,
      titleMap,
      page: query.page,
      limit: query.limit,
    });
  },
};
