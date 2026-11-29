import { env } from '../../config/env.js';

export const REFRESH_COOKIE_NAME = 'nestly_rt';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

/**
 * Minimal RFC 6265 Cookie header parser (no external dependency required).
 */
export function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;

  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

export function readRefreshCookie(req) {
  const cookies = parseCookies(req.headers?.cookie);
  return cookies[REFRESH_COOKIE_NAME] || null;
}

export function setRefreshCookie(res, rawToken, { maxAgeSeconds }) {
  res.cookie(REFRESH_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    secure: env.COOKIE_SECURE,
    maxAge: Math.max(0, Number(maxAgeSeconds || 0)) * 1000,
  });
}

export function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    secure: env.COOKIE_SECURE,
  });
}
