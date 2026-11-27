import { packagesService } from './service.js';

export const packagesController = {
  async createPackage(req, res, next) {
    try {
      const pkg = await packagesService.createPackage(req.body, req.user);
      res.status(201).json({ package: pkg });
    } catch (err) {
      next(err);
    }
  },

  async updatePackage(req, res, next) {
    try {
      const pkg = await packagesService.updatePackage(req.params.id, req.body, req.user);
      res.status(200).json({ package: pkg });
    } catch (err) {
      next(err);
    }
  },

  async listPackages(req, res, next) {
    try {
      const result = await packagesService.listPublicPackages(req.query);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async getPackage(req, res, next) {
    try {
      const pkg = await packagesService.getPublicPackageById(req.params.id);
      res.status(200).json({ package: pkg });
    } catch (err) {
      next(err);
    }
  },
};
