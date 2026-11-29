import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  apiFetch,
  ApiError,
  setStoredToken,
  getStoredToken,
  clearStoredToken,
  setOnSessionExpired,
} from '../src/api/client.js';

describe('apiFetch & Refresh-Token Auth Handling', () => {
  beforeEach(() => {
    clearStoredToken();
    setOnSessionExpired(null);
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearStoredToken();
    setOnSessionExpired(null);
  });

  it('performs standard JSON requests with same-origin /api/v1 baseUrl and CSRF header', async () => {
    const mockJson = { success: true };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockJson,
      headers: new Headers({ 'content-type': 'application/json' }),
    });

    const result = await apiFetch('/test-endpoint');
    expect(result).toEqual(mockJson);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/test-endpoint'),
      expect.objectContaining({
        credentials: 'same-origin',
        headers: expect.any(Headers),
      }),
    );
    const sentHeaders = fetchSpy.mock.calls[0][1].headers;
    expect(sentHeaders.get('X-Requested-With')).toBe('XMLHttpRequest');
  });

  it('attaches Bearer token from memory (never sessionStorage/localStorage)', async () => {
    setStoredToken('test-jwt-token-123');
    expect(window.sessionStorage.getItem('nestly_token')).toBeNull();
    expect(window.localStorage.getItem('nestly_token')).toBeNull();

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ user: { id: 'usr_1' } }),
      headers: new Headers(),
    });

    await apiFetch('/auth/me');

    const callHeaders = fetchSpy.mock.calls[0][1].headers;
    expect(callHeaders.get('Authorization')).toBe('Bearer test-jwt-token-123');
  });

  it('on 401 with token: runs single-flight /auth/refresh and retries the request once transparently', async () => {
    setStoredToken('expired-token-456');

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      // First protected call returns 401
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        headers: new Headers({ 'x-request-id': 'req-1' }),
        json: async () => ({ error: { code: 'TOKEN_EXPIRED', message: 'jwt expired' } }),
      })
      // Refresh call returns fresh token
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ accessToken: 'fresh-access-token-789' }),
      })
      // Retried call succeeds with new token
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ orders: [{ id: 'ord_1' }] }),
      });

    const res = await apiFetch('/orders/mine');
    expect(res).toEqual({ orders: [{ id: 'ord_1' }] });
    expect(getStoredToken()).toBe('fresh-access-token-789');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(fetchSpy.mock.calls[1][0]).toContain('/auth/refresh');
    expect(fetchSpy.mock.calls[2][1].headers.get('Authorization')).toBe(
      'Bearer fresh-access-token-789',
    );
  });

  it('on 401 with token when refresh fails: triggers session expired handler and clears token', async () => {
    setStoredToken('expired-token-456');

    const expiredHandlerSpy = vi.fn();
    setOnSessionExpired(expiredHandlerSpy);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        headers: new Headers({ 'x-request-id': 'req-abc-123' }),
        json: async () => ({
          error: {
            code: 'TOKEN_EXPIRED',
            message: 'jwt expired',
            requestId: 'req-abc-123',
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        headers: new Headers(),
        json: async () => ({ error: { code: 'REFRESH_TOKEN_MISSING' } }),
      });

    await expect(apiFetch('/orders/mine')).rejects.toThrow(ApiError);

    expect(getStoredToken()).toBeNull();
    expect(expiredHandlerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Your session expired, please log in again.',
        code: 'TOKEN_EXPIRED',
      }),
    );
  });

  it('handles 401 on login attempt without token: throws inline error and does NOT trigger session expired', async () => {
    clearStoredToken();

    const expiredHandlerSpy = vi.fn();
    setOnSessionExpired(expiredHandlerSpy);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      headers: new Headers({ 'x-request-id': 'req-xyz-789' }),
      json: async () => ({
        error: {
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password',
          requestId: 'req-xyz-789',
        },
      }),
    });

    let caughtError;
    try {
      await apiFetch('/auth/login', {
        method: 'POST',
        token: null,
        body: JSON.stringify({ email: 'wrong@example.com', password: 'bad' }),
      });
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(ApiError);
    expect(caughtError.status).toBe(401);
    expect(caughtError.code).toBe('INVALID_CREDENTIALS');
    expect(caughtError.requestId).toBe('req-xyz-789');
    expect(expiredHandlerSpy).not.toHaveBeenCalled();
  });

  it('parses Retry-After header on 429 rate-limited responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 429,
      headers: new Headers({ 'retry-after': '42' }),
      json: async () => ({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      }),
    });

    await expect(apiFetch('/auth/login', { method: 'POST', token: null })).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 42,
    });
  });

  it('handles request timeout via AbortController and maps to TIMEOUT error', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          const abortError = new Error('The operation was aborted');
          abortError.name = 'AbortError';
          setTimeout(() => reject(abortError), 50);
        }),
    );

    await expect(apiFetch('/slow-endpoint', { timeoutMs: 20 })).rejects.toMatchObject({
      code: 'TIMEOUT',
      status: 0,
    });
  });
});
