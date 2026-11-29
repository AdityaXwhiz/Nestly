import { apiFetch } from './client.js';

export const notificationsApi = {
  async list({ page = 1, limit = 20, unread_only } = {}) {
    const params = new URLSearchParams();
    if (page) params.set('page', String(page));
    if (limit) params.set('limit', String(limit));
    if (unread_only) params.set('unread_only', 'true');
    const qs = params.toString();
    return apiFetch(`/notifications${qs ? `?${qs}` : ''}`);
  },

  async markRead(id) {
    return apiFetch(`/notifications/${id}/read`, {
      method: 'PATCH',
      body: '{}',
    });
  },

  async markAllRead() {
    return apiFetch('/notifications/read-all', {
      method: 'PATCH',
      body: '{}',
    });
  },
};
