import { apiFetch } from './client.js';

export const propertiesApi = {
  /**
   * Search active properties with faceted filtering.
   * @param {Object} query - { q, location, min_capacity, max_price, amenities, limit, page }
   */
  async searchProperties(query = {}) {
    const params = new URLSearchParams();
    if (query.q) params.set('q', query.q);
    if (query.city) params.set('city', query.city);
    if (query.location) params.set('location', query.location);
    if (query.property_type) {
      params.set(
        'property_type',
        Array.isArray(query.property_type) ? query.property_type.join(',') : query.property_type,
      );
    }
    if (query.min_capacity) params.set('min_capacity', String(query.min_capacity));
    if (query.min_price !== undefined && query.min_price !== '') params.set('min_price', String(query.min_price));
    if (query.max_price !== undefined && query.max_price !== '') params.set('max_price', String(query.max_price));
    if (query.min_rating) params.set('min_rating', String(query.min_rating));
    if (query.event_type) params.set('event_type', String(query.event_type));
    if (query.sort) params.set('sort', String(query.sort));
    if (query.amenities && query.amenities.length > 0) {
      params.set('amenities', Array.isArray(query.amenities) ? query.amenities.join(',') : query.amenities);
    }
    if (query.north !== undefined && query.south !== undefined && query.east !== undefined && query.west !== undefined) {
      params.set('north', String(query.north));
      params.set('south', String(query.south));
      params.set('east', String(query.east));
      params.set('west', String(query.west));
    }
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));

    const qs = params.toString();
    return apiFetch(`/search/properties${qs ? `?${qs}` : ''}`);
  },

  /**
   * Indicative batch availability check for up to 50 properties (Change #2).
   * Never used for authoritative booking decisions.
   */
  async checkAvailability({ ids, from, to }) {
    return apiFetch('/properties/availability-check', {
      method: 'POST',
      body: JSON.stringify({ ids, from, to }),
    });
  },

  /**
   * Fetch active property details by ID (including confirmed images and amenities).
   */
  async getPropertyById(id) {
    const data = await apiFetch(`/properties/${id}`);
    return data.property;
  },

  async getSimilarProperties(id, limit = 6) {
    const data = await apiFetch(`/properties/${id}/similar?limit=${limit}`);
    return data.properties || [];
  },

  /**
   * Fetch venue-curated pre-selected event setups & matched packages.
   * Totals are strictly computed server-side in integer minor units.
   */
  async getPropertyRecommendations(id, eventType = null) {
    const qs = eventType ? `?event_type=${encodeURIComponent(eventType)}` : '';
    return apiFetch(`/properties/${id}/recommendations${qs}`);
  },

  /**
   * Fetch indicative availability window for a property.
   * Window cannot exceed 90 days.
   */
  async getPropertyAvailability(id, from, to) {
    const params = new URLSearchParams({ from, to });
    return apiFetch(`/properties/${id}/availability?${params.toString()}`);
  },

  /**
   * Fetch host's own properties (including non-active ones).
   */
  async getMyProperties() {
    const data = await apiFetch('/properties/mine');
    return data.properties || [];
  },

  /**
   * Create a new property listing (HOST).
   */
  async createProperty(data) {
    const res = await apiFetch('/properties', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.property;
  },

  /**
   * Update an existing property (HOST). Status can only be ACTIVE or INACTIVE.
   */
  async updateProperty(id, data) {
    const res = await apiFetch(`/properties/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
    return res.property;
  },

  /**
   * Step 1 of presigned image upload flow: request presigned upload URL.
   */
  async requestImageUploadUrl(propertyId, { content_type, size_bytes }) {
    return apiFetch(`/properties/${propertyId}/images/upload-url`, {
      method: 'POST',
      body: JSON.stringify({ content_type, size_bytes }),
    });
  },

  /**
   * Step 3 of presigned image upload flow: confirm upload after PUT.
   */
  async confirmPropertyImage(propertyId, imageId) {
    const res = await apiFetch(`/properties/${propertyId}/images/${imageId}/confirm`, {
      method: 'POST',
    });
    return res.image;
  },

  /**
   * Delete an image from a property.
   */
  async deletePropertyImage(propertyId, imageId) {
    return apiFetch(`/properties/${propertyId}/images/${imageId}`, {
      method: 'DELETE',
    });
  },

  async reorderPropertyImages(propertyId, imageIds) {
    return apiFetch(`/properties/${propertyId}/images/reorder`, {
      method: 'PATCH',
      body: JSON.stringify({ image_ids: imageIds }),
    });
  },

  async setPropertyCoverImage(propertyId, imageId) {
    return apiFetch(`/properties/${propertyId}/images/${imageId}/cover`, {
      method: 'PATCH',
    });
  },
};
