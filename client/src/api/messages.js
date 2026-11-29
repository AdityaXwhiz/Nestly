import { apiFetch } from './client.js';

export const messagesApi = {
  async getUnreadCount() {
    return apiFetch('/messages/unread-count');
  },

  async listConversations({ page = 1, limit = 25, contextType = null } = {}) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (contextType) {
      params.set('context_type', contextType);
    }
    return apiFetch(`/messages/conversations?${params.toString()}`);
  },

  async startConversation({ context_type, context_id, counterparty_id, initial_message }) {
    const body = {
      context_type,
      context_id,
      initial_message,
      ...(counterparty_id ? { counterparty_id } : {}),
    };
    return apiFetch('/messages/conversations', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  async listMessages(conversationId, { limit = 50, before = null } = {}) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set('before', before);
    return apiFetch(`/messages/conversations/${conversationId}/messages?${params.toString()}`);
  },

  async sendMessage(conversationId, body) {
    return apiFetch(`/messages/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
  },

  async markRead(conversationId) {
    return apiFetch(`/messages/conversations/${conversationId}/read`, {
      method: 'POST',
    });
  },
};
