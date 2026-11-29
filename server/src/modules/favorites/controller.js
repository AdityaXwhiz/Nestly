import { favoritesService } from './service.js';

export const favoritesController = {
  async addFavorite(req, res, next) {
    try {
      const result = await favoritesService.addFavorite(req.body, req.user);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },

  async removeFavorite(req, res, next) {
    try {
      const input = {
        resource_type: req.query.resource_type || req.body?.resource_type,
        resource_id: req.query.resource_id || req.body?.resource_id,
      };
      const result = await favoritesService.removeFavorite(input, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async removeFavoriteByPath(req, res, next) {
    try {
      const result = await favoritesService.removeFavorite(
        {
          resource_type: req.params.resourceType,
          resource_id: req.params.resourceId,
        },
        req.user,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listFavorites(req, res, next) {
    try {
      const result = await favoritesService.listFavorites(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
};
