import { adminRepository } from './repository.js';
import { auditService } from './auditService.js';
import { usersService } from '../users/service.js';
import { authService } from '../auth/service.js';
import { propertiesService } from '../properties/service.js';
import { servicesService } from '../services/service.js';
import { ordersService } from '../orders/service.js';
import { paymentsService } from '../payments/service.js';
import { withTx } from '../../infrastructure/postgres.js';
import { AppError } from '../../errors/AppError.js';
import { getRequestId } from '../../middleware/requestLogger.js';
import { adminModerationActionsTotal } from '../../infrastructure/metrics/index.js';

function assertAdmin(actor) {
  if (!actor || actor.role !== 'ADMIN') {
    throw new AppError('FORBIDDEN', 403, 'Administrator privileges required');
  }
}

function resolveDateRange({ date, from, to }) {
  return {
    from: from || (date ? `${date}T00:00:00.000Z` : null),
    to: to || (date ? `${date}T23:59:59.999Z` : null),
  };
}

export const adminService = {
  async listUsers(query, actor) {
    assertAdmin(actor);
    return usersService.listUsers(query);
  },

  async listProperties(query, actor) {
    assertAdmin(actor);
    return propertiesService.listPropertiesForAdmin(query);
  },

  async listServices(query, actor) {
    assertAdmin(actor);
    return servicesService.listServicesForAdmin(query);
  },

  async changeUserStatus(targetUserId, { targetStatus, reason }, actor) {
    assertAdmin(actor);
    const metricAction = targetStatus === 'SUSPENDED' ? 'USER_SUSPEND' : 'USER_REACTIVATE';
    const requestId = getRequestId();

    try {
      const result = await withTx(async (tx) => {
        const modRes = await usersService.moderateUserStatus(
          targetUserId,
          {
            targetStatus,
            reason,
            actorId: actor.id,
          },
          tx,
        );

        if (targetStatus === 'SUSPENDED') {
          await authService.revokeAllUserSessions(targetUserId, tx);
        }

        const auditLog = await auditService.recordAction(
          {
            actor,
            action: metricAction,
            entity: 'USER',
            entityId: modRes.user.id,
            beforeState: modRes.beforeState,
            afterState: modRes.afterState,
            reason,
            requestId,
          },
          tx,
        );

        return {
          user: modRes.user,
          audit_log_id: auditLog.id,
        };
      });

      adminModerationActionsTotal.inc({ action: metricAction, outcome: 'success' });
      return result;
    } catch (err) {
      adminModerationActionsTotal.inc({ action: metricAction, outcome: 'failed' });
      throw err;
    }
  },

  async moderateProperty(propertyId, { status, reason }, actor) {
    assertAdmin(actor);
    const metricAction = status === 'SUSPENDED' ? 'PROPERTY_SUSPEND' : 'PROPERTY_REACTIVATE';
    const requestId = getRequestId();

    try {
      const result = await withTx(async (tx) => {
        const modRes = await propertiesService.moderatePropertyStatus(
          propertyId,
          { status, reason },
          tx,
        );

        const auditLog = await auditService.recordAction(
          {
            actor,
            action: metricAction,
            entity: 'PROPERTY',
            entityId: modRes.property.id,
            beforeState: modRes.beforeState,
            afterState: modRes.afterState,
            reason,
            requestId,
            details: { version: Number(modRes.property.version || 1) },
          },
          tx,
        );

        return {
          property: modRes.property,
          audit_log_id: auditLog.id,
        };
      });

      await propertiesService.invalidatePropertyCaches(propertyId);
      adminModerationActionsTotal.inc({ action: metricAction, outcome: 'success' });
      return result;
    } catch (err) {
      adminModerationActionsTotal.inc({ action: metricAction, outcome: 'failed' });
      throw err;
    }
  },

  async moderateService(serviceId, { status, reason }, actor) {
    assertAdmin(actor);
    const metricAction = status === 'SUSPENDED' ? 'SERVICE_SUSPEND' : 'SERVICE_REACTIVATE';
    const requestId = getRequestId();

    try {
      const result = await withTx(async (tx) => {
        const modRes = await servicesService.moderateServiceStatus(
          serviceId,
          { status, reason },
          tx,
        );

        const auditLog = await auditService.recordAction(
          {
            actor,
            action: metricAction,
            entity: 'SERVICE',
            entityId: modRes.service.id,
            beforeState: modRes.beforeState,
            afterState: modRes.afterState,
            reason,
            requestId,
            details: { version: Number(modRes.service.version || 1) },
          },
          tx,
        );

        return {
          service: modRes.service,
          audit_log_id: auditLog.id,
        };
      });

      await servicesService.invalidateServiceCaches(serviceId);
      adminModerationActionsTotal.inc({ action: metricAction, outcome: 'success' });
      return result;
    } catch (err) {
      adminModerationActionsTotal.inc({ action: metricAction, outcome: 'failed' });
      throw err;
    }
  },

  async listOrders(query, actor) {
    assertAdmin(actor);
    const { from, to } = resolveDateRange(query);
    return ordersService.listOrders(
      {
        status: query.status,
        from,
        to,
        page: query.page,
        limit: query.limit,
      },
      actor,
    );
  },

  async cancelOrder(orderId, body = {}, actor) {
    assertAdmin(actor);
    try {
      return await ordersService.cancelOrder(orderId, actor, {
        reason: body.reason || 'ADMIN_CANCELLED',
        expected_refund_amount_minor: body.expected_refund_amount_minor,
      });
    } catch (err) {
      adminModerationActionsTotal.inc({ action: 'ORDER_CANCEL', outcome: 'failed' });
      throw err;
    }
  },

  async retryFailedRefund(refundId, { reason }, actor) {
    assertAdmin(actor);
    const requestId = getRequestId();

    try {
      const res = await paymentsService.adminRetryFailedRefund(refundId, {
        actor,
        reason,
        requestId,
        auditWriter: (entry, tx) => auditService.recordAction(entry, tx),
      });
      adminModerationActionsTotal.inc({ action: 'REFUND_RETRY', outcome: 'success' });
      return res;
    } catch (err) {
      adminModerationActionsTotal.inc({ action: 'REFUND_RETRY', outcome: 'failed' });
      throw err;
    }
  },

  async listAuditLogs(query, actor) {
    assertAdmin(actor);
    const page = Number(query.page || 1);
    const limit = Math.min(Number(query.limit || 20), 50);
    const offset = (page - 1) * limit;
    const { from, to } = resolveDateRange(query);

    const { audit_logs, total } = await adminRepository.listAuditLogs({
      actorId: query.actor || query.actor_id || null,
      action: query.action ? query.action.toUpperCase() : null,
      entity: query.entity ? query.entity.toUpperCase() : null,
      entityId: query.entity_id || null,
      requestId: query.request_id || null,
      from,
      to,
      search: query.search || null,
      limit,
      offset,
    });

    return {
      audit_logs,
      pagination: {
        page,
        limit,
        total,
        has_more: offset + audit_logs.length < total,
      },
    };
  },
};
