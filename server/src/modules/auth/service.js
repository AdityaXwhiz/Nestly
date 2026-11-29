import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { usersService } from '../users/service.js';
import { refreshTokenRepository } from './refreshTokenRepository.js';
import { clearUserAuthCache } from '../../infrastructure/redis/userAuthCache.js';
import { withTx } from '../../infrastructure/postgres.js';
import { env } from '../../config/env.js';
import { AppError } from '../../errors/AppError.js';
import { authSuspendedRejectionsTotal } from '../../infrastructure/metrics/index.js';

const BCRYPT_SALT_ROUNDS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

// Precomputed bcrypt hash used for timing attack protection when email is not found
const DUMMY_HASH = '$2b$10$EpaqMiYIv5k10CgLli1XruVdMoocCe0akHa.Oo45U7AGzW58m6YR6';

let authClock = () => new Date();

export function setAuthClock(fn) {
  if (process.env.NODE_ENV === 'test' && typeof fn === 'function') {
    authClock = fn;
  }
}

export function resetAuthClock() {
  authClock = () => new Date();
}

export function generateOpaqueRefreshToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashRefreshToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function signAccessToken({ id, role, tokenVersion = 0 }) {
  const payload = {
    sub: id,
    role,
    tv: Number(tokenVersion || 0),
  };

  const accessToken = jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_TTL,
    audience: env.JWT_AUDIENCE,
  });

  return {
    accessToken,
    tokenType: 'Bearer',
    expiresIn: env.JWT_TTL,
  };
}

async function issueRefreshTokenRecord(
  { userId, familyId = crypto.randomUUID(), familyCreatedAt = null, userAgent = null, ip = null },
  client,
) {
  const now = authClock();
  const baseCreatedAt = familyCreatedAt ? new Date(familyCreatedAt) : now;
  const idleExpiresAt = new Date(now.getTime() + env.REFRESH_IDLE_DAYS * DAY_MS);
  const absExpiresAt = new Date(baseCreatedAt.getTime() + env.REFRESH_ABSOLUTE_DAYS * DAY_MS);
  const expiresAt = idleExpiresAt.getTime() < absExpiresAt.getTime() ? idleExpiresAt : absExpiresAt;

  const rawToken = generateOpaqueRefreshToken();
  const tokenHash = hashRefreshToken(rawToken);

  const row = await refreshTokenRepository.createToken(
    {
      userId,
      familyId,
      tokenHash,
      createdAt: now,
      expiresAt,
      userAgent,
      ip,
    },
    client,
  );

  const maxAgeSeconds = Math.max(1, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
  return { rawToken, row, maxAgeSeconds };
}

export const authService = {
  /**
   * Register a new user with CUSTOMER, HOST, or PROVIDER role,
   * issuing both a short-lived access token and an httpOnly refresh-token session.
   */
  async register({ email, password, role, full_name, first_name }, meta = {}) {
    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await usersService.getUserForAuth(normalizedEmail);
    if (existingUser) {
      throw new AppError('EMAIL_TAKEN', 409, 'Email is already registered');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
    const resolvedFullName = (full_name || first_name || '').trim();

    const { user, refreshCookie } = await withTx(async (tx) => {
      const created = await usersService.createUser(
        {
          email: normalizedEmail,
          role,
          passwordHash,
          fullName: resolvedFullName,
          firstName: first_name || resolvedFullName,
        },
        tx,
      );

      const issued = await issueRefreshTokenRecord(
        {
          userId: created.id,
          userAgent: meta.userAgent,
          ip: meta.ip,
        },
        tx,
      );

      return {
        user: created,
        refreshCookie: {
          rawToken: issued.rawToken,
          maxAgeSeconds: issued.maxAgeSeconds,
        },
      };
    });

    const access = signAccessToken({ id: user.id, role: user.role, tokenVersion: 0 });
    return {
      user,
      ...access,
      refreshCookie,
    };
  },

  /**
   * Authenticate credentials, issue a new refresh-token family (for httpOnly cookie),
   * and return a short-lived access JWT.
   * Constant-time response is preserved against non-existent emails.
   */
  async login({ email, password }, meta = {}) {
    const normalizedEmail = email.trim().toLowerCase();

    const user = await usersService.getUserForAuth(normalizedEmail);

    if (!user) {
      // Execute bcrypt compare against dummy hash to match execution time and prevent enumeration
      await bcrypt.compare(password, DUMMY_HASH);
      throw new AppError('INVALID_CREDENTIALS', 401, 'Invalid email or password');
    }

    const matches = await bcrypt.compare(password, user.password_hash);
    if (!matches) {
      throw new AppError('INVALID_CREDENTIALS', 401, 'Invalid email or password');
    }

    if (user.status === 'SUSPENDED') {
      authSuspendedRejectionsTotal.inc({ surface: 'login' });
      throw new AppError(
        'ACCOUNT_SUSPENDED',
        403,
        'Your account has been suspended. Please contact support.',
      );
    }

    const issued = await issueRefreshTokenRecord({
      userId: user.id,
      userAgent: meta.userAgent,
      ip: meta.ip,
    });

    return {
      ...signAccessToken({
        id: user.id,
        role: user.role,
        tokenVersion: user.token_version,
      }),
      refreshCookie: {
        rawToken: issued.rawToken,
        maxAgeSeconds: issued.maxAgeSeconds,
      },
    };
  },

  /**
   * Rotate a refresh token (httpOnly cookie) and return a fresh short-lived access token.
   * - Supports a configurable grace window (default 10s) for just-rotated tokens so two tabs
   *   refreshing concurrently do not trigger reuse detection.
   * - Reuse of any revoked token outside the grace window revokes the ENTIRE family (committed!).
   * - Enforces idle (7d) and absolute (30d) family lifetimes.
   */
  async refresh(rawToken, meta = {}) {
    if (!rawToken || typeof rawToken !== 'string') {
      throw new AppError('REFRESH_TOKEN_MISSING', 401, 'Refresh session missing. Please sign in again.');
    }

    const tokenHash = hashRefreshToken(rawToken);

    // Commit revocations inside withTx and throw errors AFTER commit so DB revocations are never rolled back.
    const outcome = await withTx(async (tx) => {
      const row = await refreshTokenRepository.findByHashForUpdate(tokenHash, tx);
      if (!row) {
        return {
          clearCookie: true,
          error: new AppError('INVALID_REFRESH_TOKEN', 401, 'Session is invalid. Please sign in again.'),
        };
      }

      const authState = await usersService.getAuthStateById(row.user_id, tx);
      const now = authClock();

      if (!authState) {
        await refreshTokenRepository.revokeFamily(row.family_id, now, tx);
        return {
          clearCookie: true,
          error: new AppError('INVALID_REFRESH_TOKEN', 401, 'Session is invalid. Please sign in again.'),
        };
      }

      if (authState.status === 'SUSPENDED') {
        await refreshTokenRepository.revokeAllForUser(row.user_id, now, tx);
        authSuspendedRejectionsTotal.inc({ surface: 'token' });
        return {
          clearCookie: true,
          error: new AppError(
            'ACCOUNT_SUSPENDED',
            403,
            'Your account has been suspended. Please contact support.',
          ),
        };
      }

      const familyCreatedAt = (await refreshTokenRepository.getFamilyCreatedAt(row.family_id, tx)) || row.created_at;
      const absExpiresAtMs = new Date(familyCreatedAt).getTime() + env.REFRESH_ABSOLUTE_DAYS * DAY_MS;

      // Case A: Token was already revoked
      if (row.revoked_at) {
        const elapsedSinceRevokeMs = now.getTime() - new Date(row.revoked_at).getTime();
        const withinGraceWindow =
          Boolean(row.replaced_by) &&
          elapsedSinceRevokeMs >= 0 &&
          elapsedSinceRevokeMs <= env.REFRESH_GRACE_SECONDS * 1000;

        if (withinGraceWindow) {
          const replacement = await refreshTokenRepository.findById(row.replaced_by, tx);
          if (
            replacement &&
            !replacement.revoked_at &&
            new Date(replacement.expires_at).getTime() > now.getTime() &&
            now.getTime() < absExpiresAtMs
          ) {
            // Concurrent tab hit within grace window: keep the replacement cookie untouched in the browser
            // and return a fresh short-lived access token without triggering reuse detection.
            return {
              ...signAccessToken({
                id: authState.id,
                role: authState.role,
                tokenVersion: authState.token_version,
              }),
              graceHit: true,
            };
          }
        }

        // Reuse detected outside grace window (or on logged-out / compromised family): revoke entire family!
        await refreshTokenRepository.revokeFamily(row.family_id, now, tx);
        return {
          clearCookie: true,
          error: new AppError(
            'REFRESH_TOKEN_REUSED',
            401,
            'Session revoked for security. Please sign in again.',
          ),
        };
      }

      // Case B: Active token — check idle & absolute expiry
      if (new Date(row.expires_at).getTime() <= now.getTime() || now.getTime() >= absExpiresAtMs) {
        await refreshTokenRepository.revokeById(row.id, now, tx);
        return {
          clearCookie: true,
          error: new AppError('REFRESH_TOKEN_EXPIRED', 401, 'Your session expired. Please sign in again.'),
        };
      }

      // Case C: Valid active token — rotate within the same family
      const issued = await issueRefreshTokenRecord(
        {
          userId: row.user_id,
          familyId: row.family_id,
          familyCreatedAt,
          userAgent: meta.userAgent,
          ip: meta.ip,
        },
        tx,
      );

      await refreshTokenRepository.markRotated(
        row.id,
        { replacedById: issued.row.id, revokedAt: now },
        tx,
      );

      return {
        ...signAccessToken({
          id: authState.id,
          role: authState.role,
          tokenVersion: authState.token_version,
        }),
        refreshCookie: {
          rawToken: issued.rawToken,
          maxAgeSeconds: issued.maxAgeSeconds,
        },
      };
    });

    if (outcome.error) {
      outcome.error.clearRefreshCookie = Boolean(outcome.clearCookie);
      throw outcome.error;
    }

    return outcome;
  },

  /**
   * Logout: revokes the current refresh token family (if cookie present).
   */
  async logout(rawToken) {
    if (rawToken && typeof rawToken === 'string') {
      const tokenHash = hashRefreshToken(rawToken);
      const row = await refreshTokenRepository.findByHash(tokenHash);
      if (row) {
        await refreshTokenRepository.revokeFamily(row.family_id, authClock());
      }
    }
    return { logged_out: true };
  },

  /**
   * Revoke all active refresh-token families for a user (e.g. on admin suspension).
   */
  async revokeAllUserSessions(userId, client = undefined) {
    const count = await refreshTokenRepository.revokeAllForUser(userId, authClock(), client);
    return count;
  },

  /**
   * Change password for the authenticated user.
   * Verifies current_password, updates hash, increments token_version to revoke older JWTs,
   * revokes ALL existing refresh-token families, clears auth cache immediately,
   * and issues a fresh access token + fresh refresh session for the active caller.
   */
  async changePassword(userId, { current_password, new_password }, meta = {}) {
    const user = await usersService.getUserWithSecretsById(userId);
    if (!user) {
      throw new AppError('USER_NOT_FOUND', 404, 'User not found');
    }

    const matches = await bcrypt.compare(current_password, user.password_hash);
    if (!matches) {
      throw new AppError('INVALID_CREDENTIALS', 401, 'Current password is incorrect');
    }

    if (current_password === new_password) {
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        'New password must be different from current password',
      );
    }

    const newHash = await bcrypt.hash(new_password, BCRYPT_SALT_ROUNDS);

    const { updated, refreshCookie } = await withTx(async (tx) => {
      const u = await usersService.updatePasswordAndBumpTokenVersion(userId, newHash, tx);
      await refreshTokenRepository.revokeAllForUser(userId, authClock(), tx);
      const issued = await issueRefreshTokenRecord(
        {
          userId,
          userAgent: meta.userAgent,
          ip: meta.ip,
        },
        tx,
      );
      return {
        updated: u,
        refreshCookie: {
          rawToken: issued.rawToken,
          maxAgeSeconds: issued.maxAgeSeconds,
        },
      };
    });

    await clearUserAuthCache(userId);

    const tokenResult = signAccessToken({
      id: updated.id,
      role: updated.role,
      tokenVersion: updated.token_version,
    });

    return {
      ...tokenResult,
      refreshCookie,
      message: 'Password updated. Earlier sessions have been signed out.',
    };
  },

  /**
   * Fetch current user profile without password_hash.
   */
  async getMe(userId) {
    return usersService.getUserById(userId);
  },

  /**
   * Verify and decode a JWT access token.
   */
  verifyToken(token) {
    return jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      audience: env.JWT_AUDIENCE,
    });
  },
};
