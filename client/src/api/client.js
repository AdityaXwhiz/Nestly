export class ApiError extends Error {
  constructor(status, code, message, { requestId = null, details = {}, retryAfterSeconds = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

// Access tokens live strictly in memory (never sessionStorage or localStorage).
// Persistent sessions use the httpOnly SameSite=Lax "nestly_rt" cookie via /auth/refresh.
let inMemoryToken = null;
let sessionExpiredHandler = null;
let inflightRefreshPromise = null;

export function getStoredToken() {
  return inMemoryToken;
}

export function setStoredToken(token) {
  inMemoryToken = token || null;
}

export function clearStoredToken() {
  inMemoryToken = null;
}

/**
 * Register a listener invoked when an authenticated request receives a 401
 * and single-flight refresh fails.
 */
export function setOnSessionExpired(handler) {
  sessionExpiredHandler = handler;
}

const DEFAULT_BASE_URL = '/api/v1';

export function getApiBaseUrl() {
  const runtimeUrl = typeof window !== 'undefined' && window.__NESTLY_CONFIG__?.API_BASE_URL;
  const envUrl = typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL;
  return (runtimeUrl || envUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

/**
 * Single-flight refresh call using the httpOnly nestly_rt cookie.
 * Multiple simultaneous 401s or boot checks share ONE in-flight request.
 */
export async function refreshAccessToken() {
  if (inflightRefreshPromise) {
    return inflightRefreshPromise;
  }

  inflightRefreshPromise = (async () => {
    const baseUrl = getApiBaseUrl();
    const url = `${baseUrl}/auth/refresh`;
    try {
      const response = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: '{}',
      });

      if (!response.ok) {
        inMemoryToken = null;
        return null;
      }

      const data = await response.json();
      if (data?.accessToken) {
        inMemoryToken = data.accessToken;
        return data.accessToken;
      }
      inMemoryToken = null;
      return null;
    } catch {
      return null;
    } finally {
      inflightRefreshPromise = null;
    }
  })();

  return inflightRefreshPromise;
}

/**
 * Centralized fetch wrapper for Nestly API.
 * - Keeps access tokens in memory only; sends same-origin cookies for /auth/*
 * - Adds X-Requested-With header for CSRF protection
 * - Single-flight refresh + single retry on 401 for authenticated requests
 * - 401 without token (e.g. login) never fires sessionExpiredHandler
 * - Parses Retry-After on 429 responses
 */
export async function apiFetch(
  path,
  { timeoutMs = 10000, token: explicitToken, skipAuthRefresh = false, _hasRetried = false, ...options } = {},
) {
  const baseUrl = getApiBaseUrl();
  const url = path.startsWith('http') ? path : `${baseUrl}${path.startsWith('/') ? '' : '/'}${path}`;

  const token = explicitToken !== undefined ? explicitToken : inMemoryToken;
  const hadToken = Boolean(token);

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new ApiError(0, 'TIMEOUT', 'The request timed out. Please try again.');
    }
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to connect to Nestly. Please check your network connection.');
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    let errorData = null;
    try {
      errorData = await response.json();
    } catch {
      // Body not JSON
    }

    const errorPayload = errorData?.error || {};
    const code = errorPayload.code || 'HTTP_ERROR';
    const message = errorPayload.message || response.statusText || 'An unexpected error occurred';
    const requestId = errorPayload.requestId || response.headers?.get?.('x-request-id') || null;
    const details = errorPayload.details || {};
    const rawRetryAfter = response.headers?.get?.('retry-after');
    const retryAfterSeconds = rawRetryAfter ? parseInt(rawRetryAfter, 10) || null : null;

    // Authenticated 401 -> attempt single-flight refresh once, then retry original request
    if (response.status === 401 && hadToken && !skipAuthRefresh) {
      if (!_hasRetried) {
        const refreshedToken = await refreshAccessToken();
        if (refreshedToken) {
          return apiFetch(path, {
            ...options,
            timeoutMs,
            token: refreshedToken,
            skipAuthRefresh: true,
            _hasRetried: true,
          });
        }
      }

      clearStoredToken();
      if (typeof sessionExpiredHandler === 'function') {
        sessionExpiredHandler({
          message: 'Your session expired, please log in again.',
          code,
        });
      }
    }

    throw new ApiError(response.status, code, message, {
      requestId,
      details,
      retryAfterSeconds,
    });
  }

  if (response.status === 204) {
    return null;
  }

  return response.json();
}
