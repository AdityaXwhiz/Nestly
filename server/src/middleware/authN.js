import jwt from 'jsonwebtoken';
import { authService } from '../modules/auth/service.js';
import { usersService } from '../modules/users/service.js';
import { getUserAuthState } from '../infrastructure/redis/userAuthCache.js';
import { authSuspendedRejectionsTotal } from '../infrastructure/metrics/index.js';
import { AppError } from '../errors/AppError.js';

async function resolveAuthenticatedUser(authHeader) {
  const token = authHeader.slice(7).trim();
  if (!token) {
    throw new AppError('INVALID_TOKEN', 401, 'Invalid authentication token');
  }

  let decoded;
  try {
    decoded = authService.verifyToken(token);
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError('TOKEN_EXPIRED', 401, 'Token has expired');
    }
    throw new AppError('INVALID_TOKEN', 401, 'Invalid authentication token');
  }

  const authState = await getUserAuthState(decoded.sub, (userId) =>
    usersService.getAuthStateById(userId),
  );

  if (!authState) {
    throw new AppError('INVALID_TOKEN', 401, 'Invalid authentication token');
  }

  if (authState.status === 'SUSPENDED') {
    authSuspendedRejectionsTotal.inc({ surface: 'token' });
    throw new AppError(
      'ACCOUNT_SUSPENDED',
      403,
      'Your account has been suspended. Please contact support.',
    );
  }

  const currentVersion = Number(authState.token_version ?? 0);
  const tokenVersion = decoded.tv !== undefined ? Number(decoded.tv) : 0;
  if (tokenVersion !== currentVersion) {
    throw new AppError(
      'TOKEN_REVOKED',
      401,
      'Your session is no longer valid. Please sign in again.',
    );
  }

  return {
    id: decoded.sub,
    role: authState.role || decoded.role,
    status: authState.status,
  };
}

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

  try {
    req.user = await resolveAuthenticatedUser(authHeader);
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Optional authentication middleware for public catalog/search endpoints.
 * Sets req.user = null when no Authorization header is sent; when a Bearer header
 * IS provided, enforces full JWT + suspension verification so bad tokens fail cleanly.
 */
export async function optionalAuthN(req, _res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    req.user = null;
    return next();
  }
  if (!authHeader.startsWith('Bearer ')) {
    return next(new AppError('INVALID_TOKEN', 401, 'Invalid authentication token'));
  }

  try {
    req.user = await resolveAuthenticatedUser(authHeader);
    return next();
  } catch (err) {
    return next(err);
  }
}
