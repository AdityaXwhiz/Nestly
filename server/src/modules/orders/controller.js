import { ordersService } from './service.js';

export const ordersController = {
  async previewOrder(req, res, next) {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const preview = await ordersService.previewOrder(req.body, req.user);
      res.status(200).json(preview);
    } catch (err) {
      next(err);
    }
  },

  async createOrder(req, res, next) {
    try {
      const order = await ordersService.createOrder(req.body, req.user);
      res.status(201).json(order);
    } catch (err) {
      next(err);
    }
  },

  async getOrderById(req, res, next) {
    try {
      const order = await ordersService.getOrderById(req.params.id, req.user);
      res.status(200).json(order);
    } catch (err) {
      next(err);
    }
  },

  async listOrders(req, res, next) {
    try {
      const result = await ordersService.listOrders(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async holdOrder(req, res, next) {
    try {
      const result = await ordersService.holdOrder(req.params.id, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async getCancellationPreview(req, res, next) {
    try {
      const preview = await ordersService.getCancellationPreview(req.params.id, req.user);
      res.status(200).json(preview);
    } catch (err) {
      next(err);
    }
  },

  async cancelOrder(req, res, next) {
    try {
      const result = await ordersService.cancelOrder(req.params.id, req.user, req.body || {});
      res.status(result.httpStatus || 200).json(result.body);
    } catch (err) {
      next(err);
    }
  },
};
