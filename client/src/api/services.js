import { apiFetch } from './client.js';

export const servicesApi = {
  /**
   * Search active event services with category and price filtering.
   * @param {Object} query - { q, category, max_price, limit, page }
   */
  async searchServices(query = {}) {
    const params = new URLSearchParams();
    if (query.q) params.set('q', query.q);
    if (query.category) params.set('category', query.category);
    if (query.kind) params.set('kind', query.kind);
    if (query.min_price !== undefined && query.min_price !== '') params.set('min_price', String(query.min_price));
    if (query.max_price !== undefined && query.max_price !== '') params.set('max_price', String(query.max_price));
    if (query.min_rating) params.set('min_rating', String(query.min_rating));
    if (query.sort) params.set('sort', String(query.sort));
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));

    const qs = params.toString();
    return apiFetch(`/search/services${qs ? `?${qs}` : ''}`);
  },

  async getServiceById(id) {
    const data = await apiFetch(`/services/${id}`);
    return data.service;
  },

  async getSimilarServices(id, limit = 6) {
    const data = await apiFetch(`/services/${id}/similar?limit=${limit}`);
    return data.services || [];
  },

  /**
   * Indicative batch day-by-day availability for 1..50 services over [from, to] (YYYY-MM-DD).
   */
  async getServicesAvailability({ ids, from, to }) {
    if (!Array.isArray(ids) || ids.length === 0 || !from || !to) {
      return { indicative: true, services: [] };
    }
    const params = new URLSearchParams({
      ids: ids.slice(0, 50).join(','),
      from,
      to,
    });
    return apiFetch(`/services/availability?${params.toString()}`);
  },

  /**
   * Fetch provider's own services (PROVIDER only).
   */
  async getMyServices() {
    const data = await apiFetch('/services/mine');
    return data.services || [];
  },

  /**
   * Create a new service (PROVIDER only).
   */
  async createService(data) {
    const res = await apiFetch('/services', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.service;
  },

  async updateService(id, data) {
    const res = await apiFetch(`/services/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
    return res.service;
  },

  async requestImageUploadUrl(serviceId, { content_type, size_bytes }) {
    return apiFetch(`/services/${serviceId}/images/upload-url`, {
      method: 'POST',
      body: JSON.stringify({ content_type, size_bytes }),
    });
  },

  async confirmServiceImage(serviceId, imageId) {
    const res = await apiFetch(`/services/${serviceId}/images/${imageId}/confirm`, {
      method: 'POST',
    });
    return res.image;
  },

  async reorderServiceImages(serviceId, imageIds) {
    return apiFetch(`/services/${serviceId}/images/reorder`, {
      method: 'PATCH',
      body: JSON.stringify({ image_ids: imageIds }),
    });
  },

  async setServiceCoverImage(serviceId, imageId) {
    return apiFetch(`/services/${serviceId}/images/${imageId}/cover`, {
      method: 'PATCH',
    });
  },

  async deleteServiceImage(serviceId, imageId) {
    return apiFetch(`/services/${serviceId}/images/${imageId}`, {
      method: 'DELETE',
    });
  },

  /**
   * Fetch current user's provider profile (Change #5).
   * Returns null if 404 (no profile yet).
   */
  async getMyProviderProfile() {
    try {
      const data = await apiFetch('/providers/me');
      return data.provider;
    } catch (err) {
      if (err.status === 404 || err.code === 'PROVIDER_NOT_FOUND') {
        return null;
      }
      throw err;
    }
  },

  /**
   * Create a provider profile for the authenticated user (PROVIDER only).
   */
  async createProviderProfile(data) {
    const res = await apiFetch('/providers', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.provider;
  },

  async updateProviderProfile(data) {
    const res = await apiFetch('/providers/me', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    return res.provider;
  },
};
