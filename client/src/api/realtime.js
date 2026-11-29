import { getApiBaseUrl, getStoredToken, refreshAccessToken } from './client.js';

/**
 * Authenticated Server-Sent Events (SSE) client built on Fetch ReadableStream.
 * - Sends the in-memory Bearer token strictly in the Authorization header (never in URL query).
 * - Handles 401 via single-flight refreshAccessToken().
 * - Reconnects with bounded exponential backoff until stopped via the returned cleanup fn.
 */
export function connectRealtimeStream({ onEvent, onStatusChange }) {
  let stopped = false;
  let activeController = null;
  let reconnectTimer = null;
  let attempt = 0;

  const setStatus = (status) => {
    if (!stopped && onStatusChange) {
      onStatusChange(status);
    }
  };

  const scheduleReconnect = () => {
    if (stopped) return;
    attempt += 1;
    const delayMs = Math.min(15_000, 1000 * Math.pow(2, Math.min(attempt - 1, 4)));
    setStatus('reconnecting');
    reconnectTimer = setTimeout(() => {
      if (!stopped) {
        connect();
      }
    }, delayMs);
  };

  const parseChunkBuffer = (buffer) => {
    let remaining = buffer;
    let sepIdx = remaining.indexOf('\n\n');
    while (sepIdx !== -1) {
      const rawBlock = remaining.slice(0, sepIdx);
      remaining = remaining.slice(sepIdx + 2);

      let eventName = 'message';
      let dataStr = '';
      for (const rawLine of rawBlock.split('\n')) {
        const line = rawLine.replace(/\r$/, '');
        if (!line || line.startsWith(':')) continue;
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataStr += (dataStr ? '\n' : '') + line.slice(5).trim();
        }
      }

      if (dataStr && onEvent) {
        try {
          onEvent(eventName, JSON.parse(dataStr));
        } catch {
          onEvent(eventName, dataStr);
        }
      }
      sepIdx = remaining.indexOf('\n\n');
    }
    return remaining;
  };

  async function connect() {
    if (stopped) return;
    let token = getStoredToken();
    if (!token) {
      setStatus('disconnected');
      return;
    }

    const baseUrl = getApiBaseUrl();
    const url = `${baseUrl}/realtime/stream`;
    activeController = new AbortController();

    try {
      setStatus('connecting');
      let response = await fetch(url, {
        method: 'GET',
        credentials: 'same-origin',
        headers: {
          Accept: 'text/event-stream',
          Authorization: `Bearer ${token}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        signal: activeController.signal,
      });

      if (response.status === 401 && !stopped) {
        const refreshed = await refreshAccessToken();
        if (!refreshed || stopped) {
          setStatus('disconnected');
          return;
        }
        token = refreshed;
        response = await fetch(url, {
          method: 'GET',
          credentials: 'same-origin',
          headers: {
            Accept: 'text/event-stream',
            Authorization: `Bearer ${token}`,
            'X-Requested-With': 'XMLHttpRequest',
          },
          signal: activeController.signal,
        });
      }

      if (!response.ok || !response.body) {
        scheduleReconnect();
        return;
      }

      attempt = 0;
      setStatus('connected');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        buffer = parseChunkBuffer(buffer);
      }

      if (!stopped) {
        scheduleReconnect();
      }
    } catch (err) {
      if (stopped || err?.name === 'AbortError') {
        return;
      }
      scheduleReconnect();
    }
  }

  connect();

  return () => {
    stopped = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    setStatus('disconnected');
  };
}
