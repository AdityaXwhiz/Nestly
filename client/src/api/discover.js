import { apiFetch } from './client.js';

export const discoverApi = {
  async getHome() {
    return apiFetch('/discover/home');
  },

  async suggest(q = '', limit = 8) {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (limit) params.set('limit', String(limit));
    const qs = params.toString();
    return apiFetch(`/search/suggest${qs ? `?${qs}` : ''}`);
  },
};
