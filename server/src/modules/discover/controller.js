import { discoverService } from './service.js';
import { favoritesService } from '../favorites/service.js';

export const discoverController = {
  async getHome(req, res, next) {
    try {
      const data = await discoverService.getHome();
      if (req.user) {
        const [featuredVenues, topRatedVenues, popularByCity] = await Promise.all([
          favoritesService.attachIsFavorite(data.featured_venues, 'PROPERTY', req.user),
          favoritesService.attachIsFavorite(data.top_rated_venues, 'PROPERTY', req.user),
          Promise.all(
            (data.popular_by_city || []).map(async (section) => ({
              ...section,
              venues: await favoritesService.attachIsFavorite(
                section.venues,
                'PROPERTY',
                req.user,
              ),
            })),
          ),
        ]);
        res.status(200).json({
          ...data,
          featured_venues: featuredVenues,
          top_rated_venues: topRatedVenues,
          popular_by_city: popularByCity,
        });
        return;
      }
      res.status(200).json(data);
    } catch (err) {
      next(err);
    }
  },
};
