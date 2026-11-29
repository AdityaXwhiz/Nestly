import { propertiesService } from './service.js';
import { propertyImagesService } from './imagesService.js';
import { favoritesService } from '../favorites/service.js';
import { availabilityService } from '../availability/service.js';

export const propertiesController = {
  async checkAvailability(req, res, next) {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const result = await availabilityService.checkPropertiesAvailability(req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async createProperty(req, res, next) {
    try {
      const property = await propertiesService.createProperty(req.body, req.user);
      res.status(201).json({ property });
    } catch (err) {
      next(err);
    }
  },

  async updateProperty(req, res, next) {
    try {
      const property = await propertiesService.updateProperty(
        req.params.id,
        req.body,
        req.user,
      );
      res.status(200).json({ property });
    } catch (err) {
      next(err);
    }
  },

  async getProperty(req, res, next) {
    try {
      const property = await propertiesService.getPropertyById(req.params.id);
      const withFav = await favoritesService.attachIsFavoriteOne(property, 'PROPERTY', req.user);
      res.status(200).json({ property: withFav });
    } catch (err) {
      next(err);
    }
  },

  async listProperties(req, res, next) {
    try {
      const result = await propertiesService.listProperties(req.query);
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

  async getSimilarProperties(req, res, next) {
    try {
      const result = await propertiesService.getSimilarProperties(req.params.id, req.query);
      const properties = await favoritesService.attachIsFavorite(
        result.properties,
        'PROPERTY',
        req.user,
      );
      res.status(200).json({ properties });
    } catch (err) {
      next(err);
    }
  },

  async getRecommendations(req, res, next) {
    try {
      const result = await propertiesService.getPropertyRecommendations(req.params.id, req.query);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listMyProperties(req, res, next) {
    try {
      const result = await propertiesService.listMyProperties(req.user.id);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async requestImageUploadUrl(req, res, next) {
    try {
      const result = await propertyImagesService.requestUploadUrl(
        req.params.id,
        req.body,
        req.user,
      );
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },

  async confirmImage(req, res, next) {
    try {
      const result = await propertyImagesService.confirmImageUpload(
        req.params.id,
        req.params.imageId,
        req.user,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async reorderImages(req, res, next) {
    try {
      const result = await propertyImagesService.reorderImages(
        req.params.id,
        req.body.image_ids,
        req.user,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async setCoverImage(req, res, next) {
    try {
      const result = await propertyImagesService.setCoverImage(
        req.params.id,
        req.params.imageId,
        req.user,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async deleteImage(req, res, next) {
    try {
      const result = await propertyImagesService.deleteImage(
        req.params.id,
        req.params.imageId,
        req.user,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
};
