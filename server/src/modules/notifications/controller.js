import { notificationsService } from './service.js';

export const notificationsController = {
  async listNotifications(req, res, next) {
    try {
      const result = await notificationsService.listMyNotifications(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async markAsRead(req, res, next) {
    try {
      const result = await notificationsService.markAsRead(req.params.id, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async markAllAsRead(req, res, next) {
    try {
      const result = await notificationsService.markAllAsRead(req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
};
