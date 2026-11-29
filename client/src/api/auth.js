import { apiFetch, setStoredToken, clearStoredToken, refreshAccessToken } from './client.js';

export const authApi = {
  async register({ full_name, email, password, role }) {
    const data = await apiFetch('/auth/register', {
      method: 'POST',
      token: null,
      skipAuthRefresh: true,
      body: JSON.stringify({ full_name, email, password, role }),
    });
    if (data.accessToken) {
      setStoredToken(data.accessToken);
    }
    return data;
  },

  async login({ email, password }) {
    // Explicit token: null ensures a stale access token is never sent on login
    const data = await apiFetch('/auth/login', {
      method: 'POST',
      token: null,
      skipAuthRefresh: true,
      body: JSON.stringify({ email, password }),
    });
    if (data.accessToken) {
      setStoredToken(data.accessToken);
    }
    return data;
  },

  async refresh() {
    return refreshAccessToken();
  },

  async getMe() {
    const data = await apiFetch('/users/me', {
      method: 'GET',
    });
    return data.user;
  },

  async changePassword({ current_password, new_password }) {
    const data = await apiFetch('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    });
    if (data.accessToken) {
      setStoredToken(data.accessToken);
    }
    return data;
  },

  async logout() {
    try {
      await apiFetch('/auth/logout', {
        method: 'POST',
        skipAuthRefresh: true,
        body: '{}',
      });
    } catch {
      // Best-effort server revocation; always clear local in-memory token
    } finally {
      clearStoredToken();
    }
  },
};
