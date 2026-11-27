import { adminRepository } from './repository.js';
import { getRequestId } from '../../middleware/requestLogger.js';

const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|authorization|cookie|signature|card|cvv|cvc|pan|private_key)/i;

/**
 * Recursively strips sensitive keys so passwords, tokens, secrets, or card data
 * can never leak into immutable audit_logs before/after snapshots.
 */
export function sanitizeAuditSnapshot(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditSnapshot(item));
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        continue;
      }
      out[key] = sanitizeAuditSnapshot(val);
    }
    return out;
  }
  return value;
}

export const auditService = {
  /**
   * Records an audit log row strictly inside the caller's DB transaction (`client`).
   * Rolling back the caller transaction automatically rolls back this audit row.
   */
  async recordAction(
    {
      actor,
      action,
      entity,
      entityId = null,
      beforeState = null,
      afterState = null,
      reason = null,
      requestId = null,
      details = {},
    },
    client,
  ) {
    if (!client) {
      throw new Error('auditService.recordAction requires an active database transaction client');
    }

    return adminRepository.insertAuditLog(
      {
        actorId: actor?.id || null,
        actorRole: actor?.role || null,
        action,
        entity,
        entityId,
        beforeState: sanitizeAuditSnapshot(beforeState),
        afterState: sanitizeAuditSnapshot(afterState),
        reason: reason ?? null,
        requestId: requestId || getRequestId() || null,
        details: sanitizeAuditSnapshot(details) || {},
      },
      client,
    );
  },
};
