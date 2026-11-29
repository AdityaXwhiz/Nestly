import { env } from '../config/env.js';
import { AppError } from '../errors/AppError.js';

const allowedOrigins = new Set(env.CORS_ORIGINS);

/**
 * CSRF defence middleware for cookie-authenticated endpoints (/auth/refresh, /auth/logout).
 * Enforces three independent checks:
 *   1. Content-Type must be application/json (prevents simple form POSTs)
 *   2. Custom X-Requested-With header must be present (blocks cross-origin simple requests)
 *   3. Origin header must match either the request's own host origin or CORS_ORIGINS allow-list
 */
export function csrfProtect(req, _res, next) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.startsWith('application/json')) {
    return next(
      new AppError('CSRF_REJECTED', 403, 'Content-Type application/json is required'),
    );
  }

  const requestedWith = String(req.headers['x-requested-with'] || '').trim();
  if (!requestedWith) {
    return next(
      new AppError('CSRF_REJECTED', 403, 'Missing required X-Requested-With header'),
    );
  }

  const origin = String(req.headers.origin || '').trim();
  if (!origin) {
    return next(
      new AppError('CSRF_REJECTED', 403, 'Missing required Origin header'),
    );
  }

  const host = req.get('host');
  const sameOriginHttp = host ? `http://${host}` : null;
  const sameOriginHttps = host ? `https://${host}` : null;

  const isAllowedOrigin =
    allowedOrigins.has(origin) ||
    origin === sameOriginHttp ||
    origin === sameOriginHttps;

  if (!isAllowedOrigin) {
    return next(
      new AppError('CSRF_REJECTED', 403, 'Request origin is not permitted'),
    );
  }

  return next();
}
