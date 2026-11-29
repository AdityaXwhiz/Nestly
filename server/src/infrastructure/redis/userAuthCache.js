import { redis, isRedisAvailable } from '../redis.js';
import { env } from '../../config/env.js';

/**
 * Auth-status cache-aside with short TTL (<= 60s).
 *
 * Trade-off (Step 14B Requirement 1):
 * - Stateless JWTs cannot be revoked on their own and carry a point-in-time role claim.
 * - Checking { status, role } via Redis (default 30s TTL, max 60s) with PostgreSQL fallback
 *   avoids a DB query on every authenticated request and remains available if Redis goes down
 *   (degrading to direct PostgreSQL reads), at the deliberate cost of up to USER_AUTH_CACHE_TTL_SECONDS
 *   propagation delay before a suspension or role change affects an already-issued token.
 *   Note: fresh logins ALWAYS read PostgreSQL directly so suspended users are blocked immediately.
 */

let authCacheClock = () => Date.now();

export function setUserAuthCacheClock(fn) {
  if (process.env.NODE_ENV === 'test' && typeof fn === 'function') {
    authCacheClock = fn;
  }
}

export function resetUserAuthCacheClock() {
  authCacheClock = () => Date.now();
}

export function getUserAuthCacheKey(userId) {
  return `cache:auth:user:${userId}`;
}

export async function clearUserAuthCache(userId) {
  if (!isRedisAvailable()) return;
  try {
    await redis.del(getUserAuthCacheKey(userId));
  } catch {
    // Fail-open on cache invalidation errors
  }
}

/**
 * Fetch authoritative auth state { status, role } from short-TTL Redis cache or fallback to DB.
 * Returns null if user does not exist in PostgreSQL.
 */
export async function getUserAuthState(
  userId,
  fetchFromDbFn,
  { ttlSeconds = env.USER_AUTH_CACHE_TTL_SECONDS } = {},
) {
  const effectiveTtl = Math.max(1, Math.min(60, Number(ttlSeconds) || 30));
  const key = getUserAuthCacheKey(userId);
  const nowMs = authCacheClock();

  if (isRedisAvailable()) {
    try {
      const raw = await redis.get(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.expiresAtMs === 'number' && nowMs < parsed.expiresAtMs) {
          return {
            status: parsed.status,
            role: parsed.role,
            token_version: Number(parsed.token_version ?? 0),
            fromCache: true,
          };
        }
      }
    } catch {
      // Fall through to PostgreSQL on Redis error or corrupt cache entry
    }
  }

  const dbUser = await fetchFromDbFn(userId);
  if (!dbUser) {
    return null;
  }

  const state = {
    status: dbUser.status || 'ACTIVE',
    role: dbUser.role,
    token_version: Number(dbUser.token_version ?? 0),
  };

  if (isRedisAvailable()) {
    try {
      const payload = JSON.stringify({
        status: state.status,
        role: state.role,
        token_version: state.token_version,
        expiresAtMs: nowMs + effectiveTtl * 1000,
      });
      await redis.set(key, payload, 'EX', effectiveTtl);
    } catch {
      // Fail-open: never block requests if cache write fails
    }
  }

  return {
    ...state,
    fromCache: false,
  };
}
