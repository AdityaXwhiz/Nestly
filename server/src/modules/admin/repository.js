import { db } from '../../infrastructure/postgres.js';

function escapeLikePattern(str) {
  return String(str).replace(/[%_\\]/g, '\\$&');
}

function mapAuditRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    actor_id: row.actor_id,
    actor_role: row.actor_role,
    action: row.action,
    entity: row.entity,
    entity_id: row.entity_id,
    before: row.before_state ?? null,
    after: row.after_state ?? null,
    reason: row.reason ?? null,
    request_id: row.request_id ?? null,
    details: row.details ?? {},
    created_at: row.created_at,
  };
}

export const adminRepository = {
  /**
   * Append a single immutable audit record inside an existing transaction (or db).
   * Parameterized SQL only; no business rules.
   */
  async insertAuditLog(
    {
      actorId = null,
      actorRole = null,
      action,
      entity,
      entityId = null,
      beforeState = null,
      afterState = null,
      reason = null,
      requestId = null,
      details = {},
    },
    client = db,
  ) {
    const query = `
      INSERT INTO audit_logs (
        actor_id,
        actor_role,
        action,
        entity,
        entity_id,
        before_state,
        after_state,
        reason,
        request_id,
        details
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10::jsonb)
      RETURNING *;
    `;
    const res = await client.query(query, [
      actorId,
      actorRole,
      action,
      entity,
      entityId,
      beforeState !== null ? JSON.stringify(beforeState) : null,
      afterState !== null ? JSON.stringify(afterState) : null,
      reason,
      requestId,
      JSON.stringify(details || {}),
    ]);
    return mapAuditRow(res.rows[0]);
  },

  /**
   * Query audit logs with optional filters and pagination (newest first).
   */
  async listAuditLogs(
    {
      actorId = null,
      action = null,
      entity = null,
      entityId = null,
      requestId = null,
      from = null,
      to = null,
      search = null,
      limit = 20,
      offset = 0,
    } = {},
    client = db,
  ) {
    const whereClauses = [];
    const params = [];

    if (actorId) {
      params.push(actorId);
      whereClauses.push(`actor_id = $${params.length}`);
    }
    if (action) {
      params.push(action);
      whereClauses.push(`action = $${params.length}`);
    }
    if (entity) {
      params.push(entity);
      whereClauses.push(`entity = $${params.length}`);
    }
    if (entityId) {
      params.push(entityId);
      whereClauses.push(`entity_id = $${params.length}`);
    }
    if (requestId) {
      params.push(requestId);
      whereClauses.push(`request_id = $${params.length}`);
    }
    if (from) {
      params.push(from);
      whereClauses.push(`created_at >= $${params.length}`);
    }
    if (to) {
      params.push(to);
      whereClauses.push(`created_at <= $${params.length}`);
    }
    if (search) {
      params.push(`%${escapeLikePattern(search.trim())}%`);
      whereClauses.push(`reason ILIKE $${params.length} ESCAPE '\\'`);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    const countRes = await client.query(
      `SELECT count(*)::int AS total FROM audit_logs ${whereSql};`,
      params,
    );
    const total = countRes.rows[0]?.total || 0;

    params.push(limit);
    const limitParam = `$${params.length}`;
    params.push(offset);
    const offsetParam = `$${params.length}`;

    const rowsRes = await client.query(
      `
        SELECT *
        FROM audit_logs
        ${whereSql}
        ORDER BY created_at DESC, id DESC
        LIMIT ${limitParam} OFFSET ${offsetParam};
      `,
      params,
    );

    return {
      audit_logs: rowsRes.rows.map(mapAuditRow),
      total,
    };
  },
};
