import crypto from 'node:crypto';
import { usersRepository } from './repository.js';
import { s3Service } from '../../infrastructure/s3/s3Service.js';
import { getImageExtension } from '../../infrastructure/s3/listingImagesService.js';
import { withTx } from '../../infrastructure/postgres.js';
import { env } from '../../config/env.js';
import { AppError } from '../../errors/AppError.js';
import { logger } from '../../middleware/requestLogger.js';

export function deriveFirstName(fullName) {
  if (!fullName || typeof fullName !== 'string') return null;
  const trimmed = fullName.trim();
  if (!trimmed) return null;
  const token = trimmed.split(/\s+/)[0];
  return token ? token.slice(0, 80) : null;
}

function toSafeFirstName(name, fallback = 'Verified Guest') {
  const first = deriveFirstName(name);
  return first || fallback;
}

export const usersService = {
  async createUser(
    { email, role, passwordHash, status = 'ACTIVE', fullName = null, firstName = null },
    client = undefined,
  ) {
    const normalizedFullName = fullName ? fullName.trim() : (firstName ? firstName.trim() : null);
    const derivedFirstName = deriveFirstName(firstName || normalizedFullName);
    return usersRepository.createUser(
      {
        email,
        role,
        passwordHash,
        status,
        fullName: normalizedFullName,
        firstName: derivedFirstName,
      },
      client,
    );
  },

  async getReviewerFirstNamesMap(userIds, client = undefined) {
    const uniqueIds = [...new Set((userIds || []).filter(Boolean))];
    if (uniqueIds.length === 0) return new Map();

    const rows = await usersRepository.findFirstNamesByIds(uniqueIds, client);
    const map = new Map();
    for (const id of uniqueIds) {
      map.set(id, 'Verified Guest');
    }
    for (const row of rows) {
      map.set(row.id, toSafeFirstName(row.first_name || row.full_name, 'Verified Guest'));
    }
    return map;
  },

  async getPublicAvatarsMap(userIds, client = undefined) {
    const uniqueIds = [...new Set((userIds || []).filter(Boolean))];
    if (uniqueIds.length === 0) return new Map();
    const rows = await usersRepository.findFirstNamesByIds(uniqueIds, client);
    const map = new Map();
    for (const row of rows) {
      map.set(row.id, row.avatar_url || null);
    }
    return map;
  },

  async getPublicParticipantsMap(userIds, client = undefined) {
    const uniqueIds = [...new Set((userIds || []).filter(Boolean))];
    if (uniqueIds.length === 0) return new Map();
    const rows = await usersRepository.findPublicParticipantsByIds(uniqueIds, client);
    const map = new Map();
    for (const row of rows) {
      const displayName =
        (row.full_name && row.full_name.trim()) ||
        (row.first_name && row.first_name.trim()) ||
        (row.role === 'HOST'
          ? 'Venue Host'
          : row.role === 'PROVIDER'
            ? 'Service Provider'
            : 'Nestly Guest');
      map.set(row.id, {
        id: row.id,
        display_name: displayName,
        first_name: toSafeFirstName(row.first_name || row.full_name, displayName),
        avatar_url: row.avatar_url || null,
        role: row.role,
      });
    }
    return map;
  },

  async getAuthStateById(id, client = undefined) {
    return usersRepository.findAuthStateById(id, client);
  },

  async getMe(userId) {
    return this.getUserById(userId);
  },

  async updateMe(userId, { full_name, phone }) {
    const updateFullName = full_name !== undefined;
    const updatePhone = phone !== undefined;
    const normalizedFullName = updateFullName ? full_name.trim() : null;
    const derivedFirstName = updateFullName ? deriveFirstName(normalizedFullName) : null;
    const normalizedPhone = updatePhone ? (phone ? phone.trim() : null) : null;

    const updated = await usersRepository.updateProfile(userId, {
      updateFullName,
      fullName: normalizedFullName,
      firstName: derivedFirstName,
      updatePhone,
      phone: normalizedPhone,
    });

    if (!updated) {
      throw new AppError('USER_NOT_FOUND', 404, 'User not found');
    }

    return updated;
  },

  /**
   * Two-prefix presigned upload flow for user avatars:
   * Step 1: Issue presigned PUT URL under private uploads/pending/avatars/{userId}/...
   */
  async requestAvatarUploadUrl(userId, { content_type, size_bytes }) {
    const user = await usersRepository.findById(userId);
    if (!user) {
      throw new AppError('USER_NOT_FOUND', 404, 'User not found');
    }

    const ext = getImageExtension(content_type);
    const uploadToken = crypto.randomUUID();
    const pendingKey = `uploads/pending/avatars/${userId}/${uploadToken}.${ext}`;

    const pendingRow = await usersRepository.createPendingAvatarUpload({
      userId,
      key: pendingKey,
      contentType: content_type,
      sizeBytes: size_bytes,
    });

    const uploadUrl = await s3Service.createPresignedUploadUrl({
      key: pendingKey,
      contentType: content_type,
      sizeBytes: size_bytes,
      expiresInSeconds: 300,
    });

    return {
      upload_id: pendingRow.id,
      key: pendingKey,
      upload_url: uploadUrl,
      expires_in_seconds: 300,
    };
  },

  /**
   * Two-prefix presigned upload flow for user avatars:
   * Step 2: Verify size, content-type, and magic bytes, then promote to public avatars/{userId}/...
   */
  async confirmAvatarUpload(userId, { upload_id, key }) {
    const expectedPrefix = `uploads/pending/avatars/${userId}/`;
    if (key !== undefined) {
      if (!key.startsWith(expectedPrefix) || key.includes('..')) {
        throw new AppError(
          'INVALID_AVATAR_KEY',
          400,
          'Avatar key must be inside your pending uploads prefix',
        );
      }
    }

    const pending = upload_id
      ? await usersRepository.findAvatarUploadById(upload_id, userId)
      : await usersRepository.findAvatarUploadByKey(key, userId);

    if (!pending) {
      throw new AppError('AVATAR_UPLOAD_NOT_FOUND', 404, 'Pending avatar upload not found');
    }

    if (key && pending.key !== key) {
      throw new AppError('INVALID_AVATAR_KEY', 400, 'Avatar key does not match upload record');
    }

    if (pending.status === 'READY') {
      const current = await this.getUserById(userId);
      return { user: current, avatar_url: current.avatar_url };
    }

    if (!pending.key.startsWith(expectedPrefix)) {
      throw new AppError('INVALID_AVATAR_KEY', 400, 'Avatar key prefix is invalid');
    }

    try {
      await s3Service.verifyUploadedObject({
        key: pending.key,
        expectedContentType: pending.content_type,
        expectedSizeBytes: pending.size_bytes,
      });
    } catch (err) {
      await s3Service.deleteObject({ key: pending.key }).catch((delErr) => {
        logger.warn({ delErr, key: pending.key }, 'Failed to delete invalid pending avatar');
      });
      await usersRepository.deleteAvatarUpload(pending.id);
      throw err;
    }

    const ext = getImageExtension(pending.content_type);
    const publicKey = `avatars/${userId}/${pending.id}.${ext}`;
    const publicUrl = `${env.MEDIA_PUBLIC_BASE_URL}/${publicKey}`;

    const existingAvatar = await usersRepository.findAvatarKeyById(userId);
    const oldAvatarKey = existingAvatar?.avatar_key || null;

    await s3Service.promotePendingToPublic({
      pendingKey: pending.key,
      publicKey,
      contentType: pending.content_type,
    });

    const updatedUser = await withTx(async (tx) => {
      await usersRepository.markAvatarUploadReady(pending.id, tx);
      return usersRepository.updateAvatar(
        userId,
        { avatarKey: publicKey, avatarUrl: publicUrl },
        tx,
      );
    });

    if (oldAvatarKey && oldAvatarKey !== publicKey && oldAvatarKey.startsWith(`avatars/${userId}/`)) {
      await s3Service.deleteObject({ key: oldAvatarKey }).catch((delErr) => {
        logger.warn({ delErr, oldAvatarKey }, 'Failed to delete replaced avatar object');
      });
    }

    return { user: updatedUser, avatar_url: publicUrl };
  },

  async deleteAvatar(userId) {
    const existingAvatar = await usersRepository.findAvatarKeyById(userId);
    if (!existingAvatar) {
      throw new AppError('USER_NOT_FOUND', 404, 'User not found');
    }

    const updatedUser = await usersRepository.updateAvatar(userId, {
      avatarKey: null,
      avatarUrl: null,
    });

    if (existingAvatar.avatar_key && existingAvatar.avatar_key.startsWith(`avatars/${userId}/`)) {
      await s3Service.deleteObject({ key: existingAvatar.avatar_key }).catch((delErr) => {
        logger.warn({ delErr, key: existingAvatar.avatar_key }, 'Failed to delete avatar object from S3');
      });
    }

    return { user: updatedUser };
  },

  async getPublicHostIdentity(hostId) {
    const user = await usersRepository.findPublicHostUserById(hostId);
    if (!user || user.role !== 'HOST' || user.status !== 'ACTIVE') {
      throw new AppError('HOST_NOT_FOUND', 404, 'Host not found');
    }
    return {
      id: user.id,
      first_name: toSafeFirstName(user.first_name || user.full_name, 'Host'),
      avatar_url: user.avatar_url || null,
      member_since: user.created_at,
    };
  },

  async getUserWithSecretsById(id) {
    return usersRepository.findByIdWithSecrets(id);
  },

  async updatePasswordAndBumpTokenVersion(id, passwordHash, client = undefined) {
    return usersRepository.updatePasswordAndBumpTokenVersion(id, passwordHash, client);
  },

  async listUsers({ role, status, search, page = 1, limit = 20 } = {}) {
    const safeLimit = Math.min(Number(limit) || 20, 50);
    const safePage = Math.max(Number(page) || 1, 1);
    const offset = (safePage - 1) * safeLimit;
    const { users, total } = await usersRepository.listUsers({
      role,
      status,
      search,
      limit: safeLimit,
      offset,
    });
    return {
      users,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        has_more: offset + users.length < total,
      },
    };
  },

  async moderateUserStatus(id, { targetStatus, reason, actorId }, client) {
    const existing = await usersRepository.findByIdForUpdate(id, client);
    if (!existing) {
      throw new AppError('USER_NOT_FOUND', 404, 'User not found');
    }

    if (actorId && actorId === existing.id && targetStatus === 'SUSPENDED') {
      throw new AppError('CANNOT_SUSPEND_SELF', 409, 'Admins cannot suspend their own account');
    }

    if (existing.status === targetStatus) {
      throw new AppError(
        'INVALID_STATUS_TRANSITION',
        409,
        `User is already ${targetStatus}`,
      );
    }

    const updated = await usersRepository.updateUserStatus(
      id,
      {
        status: targetStatus,
        suspensionReason: targetStatus === 'SUSPENDED' ? reason : null,
        suspendedAt: targetStatus === 'SUSPENDED' ? new Date() : null,
      },
      client,
    );

    return {
      user: updated,
      beforeState: {
        status: existing.status,
        suspension_reason: existing.suspension_reason,
      },
      afterState: {
        status: updated.status,
        suspension_reason: updated.suspension_reason,
      },
    };
  },

  /**
   * Find a user by ID (safe for external consumption, excludes password_hash).
   */
  async getUserById(id) {
    const user = await usersRepository.findById(id);
    if (!user) {
      throw new AppError('USER_NOT_FOUND', 404, 'User not found');
    }
    return user;
  },

  /**
   * Find a user by email for authentication (internal use only, includes password_hash).
   */
  async getUserForAuth(email) {
    const normalizedEmail = email.trim().toLowerCase();
    return usersRepository.findByEmail(normalizedEmail);
  },

  /**
   * Get the role of a given user ID (LLD section 2 contract).
   */
  async roleOf(id) {
    const user = await this.getUserById(id);
    return user.role;
  },

  /**
   * Delete a user by ID (for cleanup).
   */
  async deleteUser(id) {
    return usersRepository.deleteById(id);
  },

  /**
   * Non-throwing internal lookup by user ID.
   */
  async findUserInternal(id) {
    return usersRepository.findById(id);
  },
};
