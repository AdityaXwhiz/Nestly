import { authService } from './service.js';
import { readRefreshCookie, setRefreshCookie, clearRefreshCookie } from './cookies.js';

function extractClientMeta(req) {
  return {
    userAgent: req.headers['user-agent'] || null,
    ip: req.ip || req.socket?.remoteAddress || null,
  };
}

export const authController = {
  async register(req, res, next) {
    try {
      const { refreshCookie, ...payload } = await authService.register(
        req.body,
        extractClientMeta(req),
      );
      if (refreshCookie) {
        setRefreshCookie(res, refreshCookie.rawToken, refreshCookie);
      }
      res.status(201).json(payload);
    } catch (err) {
      next(err);
    }
  },

  async login(req, res, next) {
    try {
      const { refreshCookie, ...payload } = await authService.login(
        req.body,
        extractClientMeta(req),
      );
      if (refreshCookie) {
        setRefreshCookie(res, refreshCookie.rawToken, refreshCookie);
      }
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  },

  async refresh(req, res, next) {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const rawToken = readRefreshCookie(req);
      const { refreshCookie, ...payload } = await authService.refresh(
        rawToken,
        extractClientMeta(req),
      );
      if (refreshCookie) {
        setRefreshCookie(res, refreshCookie.rawToken, refreshCookie);
      }
      res.status(200).json(payload);
    } catch (err) {
      if (err?.clearRefreshCookie || err?.code === 'REFRESH_TOKEN_MISSING') {
        clearRefreshCookie(res);
      }
      next(err);
    }
  },

  async logout(req, res, next) {
    try {
      const rawToken = readRefreshCookie(req);
      const result = await authService.logout(rawToken);
      clearRefreshCookie(res);
      res.status(200).json(result);
    } catch (err) {
      clearRefreshCookie(res);
      next(err);
    }
  },

  async changePassword(req, res, next) {
    try {
      const { refreshCookie, ...payload } = await authService.changePassword(
        req.user.id,
        req.body,
        extractClientMeta(req),
      );
      if (refreshCookie) {
        setRefreshCookie(res, refreshCookie.rawToken, refreshCookie);
      }
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  },

  async getMe(req, res, next) {
    try {
      const user = await authService.getMe(req.user.id);
      res.status(200).json({ user });
    } catch (err) {
      next(err);
    }
  },
};
