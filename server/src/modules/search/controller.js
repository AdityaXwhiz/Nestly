import { searchService } from './service.js';
import { favoritesService } from '../favorites/service.js';

export const searchController = {
  async searchProperties(req, res, next) {
    try {
      const result = await searchService.searchProperties(req.query);
      const properties = await favoritesService.attachIsFavorite(
        result.properties,
        'PROPERTY',
        req.user,
      );
      res.status(200).json({ ...result, properties });
    } catch (err) {
      next(err);
    }
  },

  async searchServices(req, res, next) {
    try {
      const result = await searchService.searchServices(req.query);
      const services = await favoritesService.attachIsFavorite(
        result.services,
        'SERVICE',
        req.user,
      );
      res.status(200).json({ ...result, services });
    } catch (err) {
      next(err);
    }
  },

  async suggest(req, res, next) {
    try {
      const result = await searchService.suggest(req.query);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
};
