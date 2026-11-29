import { apiFetch } from './client.js';

export const ordersApi = {
  /**
   * Authoritative zero-persistence server price preview (POST /api/v1/orders/preview).
   * Returns line items, explanations, provider grouping fields, and server total in minor units.
   */
  async previewOrder(data) {
    return apiFetch('/orders/preview', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  /**
   * Create an order with authoritative price snapshots calculated on server.
   * Client never computes totals.
   */
  async createOrder(data) {
    return apiFetch('/orders', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  /**
   * Fetch an order by ID.
   * Includes order items, latest payment status, and server_time (Change #1 & Change #2).
   */
  async getOrderById(id) {
    return apiFetch(`/orders/${id}`);
  },

  /**
   * Place an order on inventory hold.
   * Returns hold_expires_at and server_time (Change #1).
   */
  async holdOrder(id) {
    return apiFetch(`/orders/${id}/hold`, {
      method: 'POST',
    });
  },

  /**
   * Fetch server-calculated cancellation policy tier & refundable minor units (BR-07, D-1).
   */
  async getCancellationPreview(id) {
    return apiFetch(`/orders/${id}/cancellation-preview`);
  },

  /**
   * Cancel an order using state-based idempotency (Step 14A).
   * Passes expected_refund_amount_minor from preview to guard against tier boundary drift.
   */
  async cancelOrder(id, data = {}) {
    return apiFetch(`/orders/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  /**
   * List orders for the authenticated customer or admin.
   */
  async listOrders({ page = 1, limit = 20 } = {}) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    return apiFetch(`/orders?${params.toString()}`);
  },
};
