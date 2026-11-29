import { usersService } from './service.js';
import { AppError } from '../../errors/AppError.js';

export const usersController = {
  async getMe(req, res, next) {
    try {
      const user = await usersService.getMe(req.user.id);
      res.json({ user });
    } catch (err) {
      next(err);
    }
  },

  async updateMe(req, res, next) {
    try {
      const user = await usersService.updateMe(req.user.id, req.body);
      res.json({ user });
    } catch (err) {
      next(err);
    }
  },

  async requestAvatarUploadUrl(req, res, next) {
    try {
      const result = await usersService.requestAvatarUploadUrl(req.user.id, req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },

  async confirmAvatarUpload(req, res, next) {
    try {
      const result = await usersService.confirmAvatarUpload(req.user.id, req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },

  async deleteAvatar(req, res, next) {
    try {
      const result = await usersService.deleteAvatar(req.user.id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },

  async getUser(req, res, next) {
    try {
      if (req.user.role !== 'ADMIN' && req.user.id !== req.params.id) {
        throw new AppError('FORBIDDEN', 403, 'You can only view your own user record');
      }
      const user = await usersService.getUserById(req.params.id);
      res.json({ user });
    } catch (err) {
      next(err);
    }
  },
};
