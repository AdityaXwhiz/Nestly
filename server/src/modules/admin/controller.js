import { adminService } from './service.js';

export const adminController = {
  async listUsers(req, res, next) {
    try {
      const result = await adminService.listUsers(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listProperties(req, res, next) {
    try {
      const result = await adminService.listProperties(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listServices(req, res, next) {
    try {
      const result = await adminService.listServices(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async suspendUser(req, res, next) {
    try {
      const result = await adminService.changeUserStatus(
        req.params.id,
        { targetStatus: 'SUSPENDED', reason: req.body.reason },
        req.user,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async reactivateUser(req, res, next) {
    try {
      const result = await adminService.changeUserStatus(
        req.params.id,
        { targetStatus: 'ACTIVE', reason: req.body.reason },
        req.user,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async moderateProperty(req, res, next) {
    try {
      const result = await adminService.moderateProperty(req.params.id, req.body, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async moderateService(req, res, next) {
    try {
      const result = await adminService.moderateService(req.params.id, req.body, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listOrders(req, res, next) {
    try {
      const result = await adminService.listOrders(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async cancelOrder(req, res, next) {
    try {
      const result = await adminService.cancelOrder(req.params.id, req.body || {}, req.user);
      res.status(result.httpStatus || 200).json(result.body);
    } catch (err) {
      next(err);
    }
  },

  async retryRefund(req, res, next) {
    try {
      const result = await adminService.retryFailedRefund(req.params.id, req.body, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async listAuditLogs(req, res, next) {
    try {
      const result = await adminService.listAuditLogs(req.query, req.user);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
};
