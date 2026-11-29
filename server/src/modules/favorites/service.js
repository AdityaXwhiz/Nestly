import { favoritesRepository } from './repository.js';
import { propertiesService } from '../properties/service.js';
import { servicesService } from '../services/service.js';
import { AppError } from '../../errors/AppError.js';

export const favoritesService = {
  async addFavorite({ resource_type: resourceType, resource_id: resourceId }, user) {
    if (resourceType === 'PROPERTY') {
      await propertiesService.getPropertyById(resourceId);
    } else {
      await servicesService.getServiceById(resourceId);
    }

    const favorite = await favoritesRepository.upsertFavorite({
      userId: user.id,
      resourceType,
      resourceId,
    });

    return { favorite, is_favorite: true };
  },

  async removeFavorite({ resource_type: resourceType, resource_id: resourceId }, user) {
    if (!resourceType || !resourceId) {
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        'resource_type and resource_id are required to remove a favorite',
      );
    }
    const deleted = await favoritesRepository.deleteFavorite({
      userId: user.id,
      resourceType,
      resourceId,
    });

    return {
      removed: Boolean(deleted),
      resource_type: resourceType,
      resource_id: resourceId,
      is_favorite: false,
    };
  },

  async listFavorites(query = {}, user) {
    const page = Number(query.page || 1);
    const limit = Math.min(Number(query.limit || 20), 50);
    const offset = (page - 1) * limit;

    const { favorites, total } = await favoritesRepository.listByUser({
      userId: user.id,
      resourceType: query.resource_type || null,
      limit,
      offset,
    });

    const propertyIds = favorites
      .filter((f) => f.resource_type === 'PROPERTY')
      .map((f) => f.resource_id);
    const serviceIds = favorites
      .filter((f) => f.resource_type === 'SERVICE')
      .map((f) => f.resource_id);

    const [propertyMap, serviceMap] = await Promise.all([
      propertyIds.length > 0 ? propertiesService.getPropertiesMapByIds(propertyIds) : new Map(),
      serviceIds.length > 0 ? servicesService.getServicesMapByIds(serviceIds) : new Map(),
    ]);

    const items = favorites.map((fav) => {
      const listing =
        fav.resource_type === 'PROPERTY'
          ? propertyMap.get(fav.resource_id) || null
          : serviceMap.get(fav.resource_id) || null;

      return {
        id: fav.id,
        resource_type: fav.resource_type,
        resource_id: fav.resource_id,
        created_at: fav.created_at,
        item: listing ? { ...listing, is_favorite: true } : null,
      };
    });

    return {
      favorites: items,
      pagination: {
        page,
        limit,
        total,
        has_more: offset + items.length < total,
      },
    };
  },

  async getFavoriteSet(user, resourceType, ids) {
    if (!user?.id || !Array.isArray(ids) || ids.length === 0) {
      return new Set();
    }
    const matchedIds = await favoritesRepository.findFavoriteIds({
      userId: user.id,
      resourceType,
      resourceIds: ids,
    });
    return new Set(matchedIds);
  },

  async attachIsFavorite(items, resourceType, user) {
    if (!Array.isArray(items) || items.length === 0) return items;
    if (!user?.id) {
      return items.map((item) => ({ ...item, is_favorite: false }));
    }
    const favSet = await this.getFavoriteSet(
      user,
      resourceType,
      items.map((i) => i.id),
    );
    return items.map((item) => ({
      ...item,
      is_favorite: favSet.has(item.id),
    }));
  },

  async attachIsFavoriteOne(item, resourceType, user) {
    if (!item) return item;
    if (!user?.id) {
      return { ...item, is_favorite: false };
    }
    const favSet = await this.getFavoriteSet(user, resourceType, [item.id]);
    return { ...item, is_favorite: favSet.has(item.id) };
  },
};
