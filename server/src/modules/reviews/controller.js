import { reviewsService } from './service.js';

export const reviewsController = {
  async createReview(req, res, next) {
    try {
      const result = await reviewsService.createReview(req.body, req.user);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listPropertyReviews(req, res, next) {
    try {
      const result = await reviewsService.listResourceReviews('PROPERTY', req.params.id, req.query);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listServiceReviews(req, res, next) {
    try {
      const result = await reviewsService.listResourceReviews('SERVICE', req.params.id, req.query);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async updateReview(req, res, next) {
    try {
      const result = await reviewsService.updateReview(req.params.id, req.body, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async deleteReview(req, res, next) {
    try {
      const result = await reviewsService.deleteOrHideReview(req.params.id, req.body, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
};
