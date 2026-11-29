import { Router } from 'express';
import { authController } from './controller.js';
import { validate } from '../../middleware/validate.js';
import { registerSchema, loginSchema, changePasswordSchema } from './validation.js';
import { authN } from '../../middleware/authN.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { csrfProtect } from '../../middleware/csrf.js';
import { env } from '../../config/env.js';

const router = Router();

const authRateLimiter = rateLimit({ scope: 'auth' });
const refreshRateLimiter = rateLimit({
  scope: 'refresh',
  max: env.NODE_ENV === 'test' ? 1000 : env.RATE_LIMIT_REFRESH_MAX,
  windowSec: 60,
});

router.post(
  '/register',
  authRateLimiter,
  validate({ body: registerSchema }),
  authController.register,
);

router.post(
  '/login',
  authRateLimiter,
  validate({ body: loginSchema }),
  authController.login,
);

router.post(
  '/refresh',
  refreshRateLimiter,
  csrfProtect,
  authController.refresh,
);

router.post(
  '/logout',
  csrfProtect,
  authController.logout,
);

router.post(
  '/change-password',
  authRateLimiter,
  authN,
  validate({ body: changePasswordSchema }),
  authController.changePassword,
);

router.get(
  '/me',
  authN,
  authController.getMe,
);

export default router;
