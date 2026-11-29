import { apiFetch } from './client.js';

export const adminApi = {
  async listUsers(query = {}) {
    const params = new URLSearchParams();
    if (query.role) params.set('role', query.role);
    if (query.status) params.set('status', query.status);
    if (query.search) params.set('search', query.search);
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiFetch(`/admin/users${qs ? `?${qs}` : ''}`);
  },

  async suspendUser(id, reason) {
    return apiFetch(`/admin/users/${id}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async reactivateUser(id, reason) {
    return apiFetch(`/admin/users/${id}/reactivate`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async listProperties(query = {}) {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.q) params.set('q', query.q);
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiFetch(`/admin/properties${qs ? `?${qs}` : ''}`);
  },

  async moderateProperty(id, { status, reason }) {
    return apiFetch(`/admin/properties/${id}/moderate`, {
      method: 'POST',
      body: JSON.stringify({ status, reason }),
    });
  },

  async listServices(query = {}) {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.q) params.set('q', query.q);
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiFetch(`/admin/services${qs ? `?${qs}` : ''}`);
  },

  async moderateService(id, { status, reason }) {
    return apiFetch(`/admin/services/${id}/moderate`, {
      method: 'POST',
      body: JSON.stringify({ status, reason }),
    });
  },

  async listOrders(query = {}) {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.date) params.set('date', query.date);
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiFetch(`/admin/orders${qs ? `?${qs}` : ''}`);
  },

  async cancelOrder(id, { reason }) {
    return apiFetch(`/admin/orders/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async retryRefund(refundId, { reason }) {
    return apiFetch(`/admin/refunds/${refundId}/retry`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async listAuditLogs(query = {}) {
    const params = new URLSearchParams();
    if (query.action) params.set('action', query.action);
    if (query.entity) params.set('entity', query.entity);
    if (query.search) params.set('search', query.search);
    if (query.date) params.set('date', query.date);
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiFetch(`/admin/audit-logs${qs ? `?${qs}` : ''}`);
  },
};
