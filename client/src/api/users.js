import { apiFetch } from './client.js';

export const usersApi = {
  async getMe() {
    const data = await apiFetch('/users/me');
    return data.user;
  },

  async updateMe({ full_name, phone }) {
    const body = {};
    if (full_name !== undefined) body.full_name = full_name;
    if (phone !== undefined) body.phone = phone;
    const data = await apiFetch('/users/me', {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    return data.user;
  },

  async requestAvatarUploadUrl({ content_type, size_bytes }) {
    return apiFetch('/users/me/avatar/upload-url', {
      method: 'POST',
      body: JSON.stringify({ content_type, size_bytes }),
    });
  },

  async confirmAvatarUpload({ upload_id, key }) {
    return apiFetch('/users/me/avatar/confirm', {
      method: 'POST',
      body: JSON.stringify({ ...(upload_id ? { upload_id } : {}), ...(key ? { key } : {}) }),
    });
  },

  async deleteAvatar() {
    const data = await apiFetch('/users/me/avatar', {
      method: 'DELETE',
    });
    return data.user;
  },

  async getPublicHostProfile(hostId) {
    const data = await apiFetch(`/hosts/${hostId}`);
    return data.host;
  },

  async getPublicHostDetail(hostId) {
    return apiFetch(`/hosts/${hostId}`);
  },
};
