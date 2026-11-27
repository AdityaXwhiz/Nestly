import jwt from 'jsonwebtoken';
import { authService } from '../modules/auth/service.js';
import { usersService } from '../modules/users/service.js';
import { getUserAuthState } from '../infrastructure/redis/userAuthCache.js';
import { authSuspendedRejectionsTotal } from '../infrastructure/metrics/index.js';
import { AppError } from '../errors/AppError.js';

/**
 * Authentication middleware (AuthN).
 * Verifies JWT signature, expiry, audience, and algorithm, then checks
 * current user status & role via short-TTL Redis cache with PostgreSQL fallback.
 * Attaches { id, role, status } to req.user.
 */
export async function authN(req, _res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(
      new AppError('UNAUTHORIZED', 401, 'Authentication token required'),
    );
  }

  const token = authHeader.slice(7).trim();

  let decoded;
  try {
    decoded = authService.verifyToken(token);
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      return next(new AppError('TOKEN_EXPIRED', 401, 'Token has expired'));
    }
    return next(new AppError('INVALID_TOKEN', 401, 'Invalid authentication token'));
  }

  try {
    const authState = await getUserAuthState(decoded.sub, (userId) =>
      usersService.getAuthStateById(userId),
    );

    if (!authState) {
      return next(new AppError('INVALID_TOKEN', 401, 'Invalid authentication token'));
    }

    if (authState.status === 'SUSPENDED') {
      authSuspendedRejectionsTotal.inc({ surface: 'token' });
      return next(
        new AppError(
          'ACCOUNT_SUSPENDED',
          403,
          'Your account has been suspended. Please contact support.',
        ),
      );
    }

    req.user = {
      id: decoded.sub,
      role: authState.role || decoded.role,
      status: authState.status,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}
