import { usersRepository } from './repository.js';
import { AppError } from '../../errors/AppError.js';

function toSafeFirstName(rawFirstName) {
  if (!rawFirstName || typeof rawFirstName !== 'string') {
    return 'Verified Guest';
  }
  // Strip control characters and keep only the first word token (no last names/emails)
  const cleaned = rawFirstName.replace(/[\x00-\x1F\x7F]/g, ' ').trim();
  if (!cleaned) return 'Verified Guest';
  const token = cleaned.split(/\s+/)[0];
  return token || 'Verified Guest';
}

export const usersService = {
  /**
   * Create a new user record in the database.
   */
  async createUser({ email, role, passwordHash, status = 'ACTIVE', firstName = null }, client = undefined) {
    const normalizedEmail = email.trim().toLowerCase();
    const cleanedFirstName =
      typeof firstName === 'string' && firstName.trim()
        ? firstName.replace(/[\x00-\x1F\x7F]/g, ' ').trim()
        : null;
    return usersRepository.createUser(
      {
        email: normalizedEmail,
        role,
        passwordHash,
        status,
        firstName: cleanedFirstName,
      },
      client,
    );
  },

  /**
   * Public display-safe first name map (no emails or private user metadata).
   */
  async getReviewerFirstNamesMap(userIds, client = undefined) {
    const uniqueIds = [...new Set((userIds || []).filter(Boolean))];
    const rows = await usersRepository.findFirstNamesByIds(uniqueIds, client);
    const map = new Map();
    for (const id of uniqueIds) {
      map.set(id, 'Verified Guest');
    }
    for (const row of rows) {
      map.set(row.id, toSafeFirstName(row.first_name));
    }
    return map;
  },

  async getAuthStateById(id, client = undefined) {
    return usersRepository.findAuthStateById(id, client);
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
