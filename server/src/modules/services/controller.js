import { servicesService } from './service.js';
import { serviceImagesService } from './imagesService.js';
import { favoritesService } from '../favorites/service.js';

export const servicesController = {
  async createService(req, res, next) {
    try {
      const service = await servicesService.createService(req.body, req.user);
      res.status(201).json({ service });
    } catch (err) {
      next(err);
    }
  },

  async updateService(req, res, next) {
    try {
      const service = await servicesService.updateService(
        req.params.id,
        req.body,
        req.user,
      );
      res.status(200).json({ service });
    } catch (err) {
      next(err);
    }
  },

  async getServicesAvailability(req, res, next) {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const result = await servicesService.getServicesAvailability(req.query);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async getService(req, res, next) {
    try {
      const service = await servicesService.getServiceById(req.params.id);
      const withFav = await favoritesService.attachIsFavoriteOne(service, 'SERVICE', req.user);
      res.status(200).json({ service: withFav });
    } catch (err) {
      next(err);
    }
  },

  async listServices(req, res, next) {
    try {
      const result = await servicesService.listServices(req.query);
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

  async getSimilarServices(req, res, next) {
    try {
      const result = await servicesService.getSimilarServices(req.params.id, req.query);
      const services = await favoritesService.attachIsFavorite(
        result.services,
        'SERVICE',
        req.user,
      );
      res.status(200).json({ services });
    } catch (err) {
      next(err);
    }
  },

  async listMyServices(req, res, next) {
    try {
      const result = await servicesService.listMyServices(req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async requestImageUploadUrl(req, res, next) {
    try {
      const result = await serviceImagesService.requestUploadUrl(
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
      const result = await serviceImagesService.confirmImageUpload(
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
      const result = await serviceImagesService.reorderImages(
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
      const result = await serviceImagesService.setCoverImage(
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
      const result = await serviceImagesService.deleteImage(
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
