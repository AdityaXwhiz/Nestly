import { apiFetch } from './client.js';

export const providerApi = {
  async getStats() {
    const data = await apiFetch('/provider/stats');
    return data.stats;
  },

  async listOrders(query = {}) {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.service_id) params.set('service_id', query.service_id);
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiFetch(`/provider/orders${qs ? `?${qs}` : ''}`);
  },
};
