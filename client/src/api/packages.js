import { apiFetch } from './client.js';

export const packagesApi = {
  async listPackages({ event_type, page = 1, limit = 20 } = {}) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (event_type) params.set('event_type', event_type);
    return apiFetch(`/packages?${params.toString()}`);
  },

  async getPackageById(id) {
    const data = await apiFetch(`/packages/${id}`);
    return data.package;
  },
};
