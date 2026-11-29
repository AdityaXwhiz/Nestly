import { apiFetch } from './client.js';

export const hostApi = {
  async getStats() {
    const data = await apiFetch('/host/stats');
    return data.stats;
  },

  async listOrders(query = {}) {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.property_id) params.set('property_id', query.property_id);
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiFetch(`/host/orders${qs ? `?${qs}` : ''}`);
  },

  async listReviews(query = {}) {
    const params = new URLSearchParams();
    if (query.property_id) params.set('property_id', query.property_id);
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiFetch(`/host/reviews${qs ? `?${qs}` : ''}`);
  },

  async getPropertyCalendar(propertyId, { month, from, to } = {}) {
    const params = new URLSearchParams();
    if (month) params.set('month', month);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const qs = params.toString();
    return apiFetch(`/host/properties/${propertyId}/calendar${qs ? `?${qs}` : ''}`);
  },

  async createBlockedDate(propertyId, { slot_start, slot_end, reason }) {
    const data = await apiFetch(`/host/properties/${propertyId}/blocked-dates`, {
      method: 'POST',
      body: JSON.stringify({
        slot_start,
        slot_end,
        ...(reason ? { reason } : {}),
      }),
    });
    return data.blocked_date;
  },

  async deleteBlockedDate(propertyId, blockId) {
    return apiFetch(`/host/properties/${propertyId}/blocked-dates/${blockId}`, {
      method: 'DELETE',
    });
  },
};
