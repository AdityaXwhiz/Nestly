import { hostService } from './service.js';

export const hostController = {
  async getPublicHostProfile(req, res, next) {
    try {
      const result = await hostService.getPublicHostProfile(req.params.id);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listOrders(req, res, next) {
    try {
      const result = await hostService.listHostOrders(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async getStats(req, res, next) {
    try {
      const result = await hostService.getHostStats(req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listReviews(req, res, next) {
    try {
      const result = await hostService.listHostReviews(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async getPropertyCalendar(req, res, next) {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const result = await hostService.getPropertyCalendar(
        req.params.id,
        req.query,
        req.user,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async createBlockedDate(req, res, next) {
    try {
      const result = await hostService.createBlockedDate(
        req.params.id,
        req.body,
        req.user,
      );
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },

  async deleteBlockedDate(req, res, next) {
    try {
      const result = await hostService.deleteBlockedDate(
        req.params.id,
        req.params.blockId,
        req.user,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
};
