import { apiFetch } from './client.js';

export const favoritesApi = {
  async listFavorites({ resource_type, page = 1, limit = 50 } = {}) {
    const params = new URLSearchParams();
    if (resource_type) params.set('resource_type', resource_type);
    if (page) params.set('page', String(page));
    if (limit) params.set('limit', String(limit));
    const qs = params.toString();
    return apiFetch(`/favorites${qs ? `?${qs}` : ''}`);
  },

  async addFavorite({ resource_type, resource_id }) {
    return apiFetch('/favorites', {
      method: 'POST',
      body: JSON.stringify({ resource_type, resource_id }),
    });
  },

  async removeFavorite({ resource_type, resource_id }) {
    return apiFetch(`/favorites/${encodeURIComponent(resource_type)}/${encodeURIComponent(resource_id)}`, {
      method: 'DELETE',
    });
  },
};
