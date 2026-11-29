import { providersRepository } from './repository.js';
import { servicesService } from '../services/service.js';
import { ordersService } from '../orders/service.js';
import { usersService } from '../users/service.js';
import { computeRatingAvg } from '../../infrastructure/opensearch/mappings.js';
import { AppError } from '../../errors/AppError.js';

export const providersService = {
  async createProvider(data, user) {
    const existing = await providersRepository.findByUserId(user.id);
    if (existing) {
      throw new AppError(
        'PROVIDER_ALREADY_EXISTS',
        409,
        'A provider profile already exists for this account',
      );
    }

    return providersRepository.createProvider({
      userId: user.id,
      businessName: data.business_name,
      bio: data.bio,
    });
  },

  async updateMyProvider(data, user) {
    const existing = await providersRepository.findByUserId(user.id);
    if (!existing) {
      throw new AppError('PROVIDER_NOT_FOUND', 404, 'No provider profile found for this account');
    }
    return providersRepository.updateProviderByUserId(user.id, {
      businessName: data.business_name,
      bio: data.bio === undefined ? undefined : (data.bio || null),
      hasBio: data.bio !== undefined,
    });
  },

  async getProviderByUserId(userId, client = undefined) {
    return providersRepository.findByUserId(userId, client);
  },

  async getProvidersByIds(ids, client = undefined) {
    const uniqueIds = [...new Set((ids || []).filter(Boolean))];
    if (uniqueIds.length === 0) return new Map();
    const rows = await providersRepository.findByIds(uniqueIds, client);
    const userIds = rows.map((p) => p.user_id).filter(Boolean);
    const avatarMap = await usersService.getPublicAvatarsMap(userIds, client);
    return new Map(
      rows.map((p) => [
        p.id,
        {
          ...p,
          avatar_url: avatarMap.get(p.user_id) || null,
        },
      ]),
    );
  },

  async getActionStatsForUser(userId, client = undefined) {
    return providersRepository.getActionStatsByUserId(userId, client);
  },

  async getProviderById(id) {
    const provider = await providersRepository.findById(id);
    if (!provider) {
      throw new AppError('PROVIDER_NOT_FOUND', 404, 'Provider profile not found');
    }
    return provider;
  },

  async deleteProvider(id) {
    return providersRepository.deleteById(id);
  },

  async findProviderInternal(id, client = undefined) {
    return providersRepository.findById(id, client);
  },

  async createProviderAction(data, client = undefined) {
    return providersRepository.createProviderAction(data, client);
  },

  async listActionsByOrderId(orderId, client = undefined) {
    return providersRepository.findActionsByOrderId(orderId, client);
  },

  async cancelActionsByOrderId(orderId, client = undefined) {
    return providersRepository.cancelActionsByOrderId(orderId, client);
  },

  async listProviderOrders(query = {}, user) {
    const provider = await providersRepository.findByUserId(user.id);
    if (!provider) {
      return {
        orders: [],
        pagination: {
          page: Number(query.page || 1),
          limit: Math.min(Number(query.limit || 20), 50),
          total: 0,
          has_more: false,
        },
      };
    }

    const { services } = await servicesService.listMyServices(user);
    let targetIds = services.map((s) => s.id);

    if (query.service_id) {
      const targetSvc = await servicesService.findServiceInternal(query.service_id);
      if (!targetSvc) {
        throw new AppError('SERVICE_NOT_FOUND', 404, 'Service not found');
      }
      if (targetSvc.provider_id !== provider.id) {
        throw new AppError('FORBIDDEN', 403, 'You do not own this service');
      }
      targetIds = [targetSvc.id];
    }

    return ordersService.listOrdersForResourceOwner({
      resourceType: 'SERVICE',
      resourceIds: targetIds,
      status: query.status || null,
      page: query.page,
      limit: query.limit,
    });
  },

  async getProviderStats(user) {
    const provider = await providersRepository.findByUserId(user.id);
    if (!provider) {
      return {
        stats: {
          confirmed_bookings: 0,
          upcoming_bookings: 0,
          pending_bookings: 0,
          cancelled_bookings: 0,
          revenue_minor: 0,
          currency: 'INR',
          total_services: 0,
          active_services: 0,
          suspended_services: 0,
          rating_count: 0,
          average_rating: 0,
          pending_actions: 0,
          acknowledged_actions: 0,
          completed_actions: 0,
          cancelled_actions: 0,
        },
      };
    }

    const { services } = await servicesService.listMyServices(user);
    const serviceIds = services.map((s) => s.id);
    const [orderStats, actionStats] = await Promise.all([
      ordersService.getOwnerOrderStats({
        resourceType: 'SERVICE',
        resourceIds: serviceIds,
      }),
      providersRepository.getActionStatsByUserId(user.id),
    ]);

    const totalRatingSum = services.reduce((acc, s) => acc + Number(s.rating_sum || 0), 0);
    const totalRatingCount = services.reduce((acc, s) => acc + Number(s.rating_count || 0), 0);

    return {
      stats: {
        ...orderStats,
        ...actionStats,
        total_services: services.length,
        active_services: services.filter((s) => s.status === 'ACTIVE').length,
        suspended_services: services.filter((s) => s.status === 'SUSPENDED').length,
        rating_count: totalRatingCount,
        average_rating: computeRatingAvg(totalRatingSum, totalRatingCount),
      },
    };
  },
};
