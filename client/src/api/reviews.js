import { apiFetch } from './client.js';

export const reviewsApi = {
  /**
   * Fetch paginated visible reviews for an active property.
   */
  async getPropertyReviews(propertyId, { page = 1, limit = 10 } = {}) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    return apiFetch(`/properties/${propertyId}/reviews?${params.toString()}`);
  },

  /**
   * Fetch paginated visible reviews for an active service.
   */
  async getServiceReviews(serviceId, { page = 1, limit = 10 } = {}) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    return apiFetch(`/services/${serviceId}/reviews?${params.toString()}`);
  },

  /**
   * Submit a review for a completed confirmed order item (CUSTOMER).
   */
  async createReview({ order_item_id, rating, comment }) {
    return apiFetch('/reviews', {
      method: 'POST',
      body: JSON.stringify({
        order_item_id,
        rating: Number(rating),
        ...(comment !== undefined ? { comment } : {}),
      }),
    });
  },

  /**
   * Edit own review within the 14-day edit window (CUSTOMER).
   */
  async updateReview(id, { rating, comment }) {
    return apiFetch(`/reviews/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        ...(rating !== undefined ? { rating: Number(rating) } : {}),
        ...(comment !== undefined ? { comment } : {}),
      }),
    });
  },

  /**
   * Delete own review (CUSTOMER) or hide review (ADMIN).
   */
  async deleteReview(id, reason = undefined) {
    return apiFetch(`/reviews/${id}`, {
      method: 'DELETE',
      body: JSON.stringify(reason ? { reason } : {}),
    });
  },
};
