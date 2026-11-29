import crypto from 'node:crypto';
import Redis from 'ioredis';
import { env } from '../config/env.js';
import { redis, isRedisAvailable } from './redis.js';
import { logger } from '../middleware/requestLogger.js';

const INSTANCE_ID = crypto.randomUUID();
const MAX_CONNECTIONS_PER_USER = 5;
const HEARTBEAT_INTERVAL_MS = 25_000;

function getRealtimeChannel() {
  const prefix = process.env.REDIS_KEY_PREFIX || 'nestly:';
  return `${prefix}realtime:events`;
}

function formatSseFrame(eventName, data, id = null) {
  let frame = '';
  if (id) {
    frame += `id: ${id}\n`;
  }
  frame += `event: ${eventName}\n`;
  frame += `data: ${JSON.stringify(data)}\n\n`;
  return frame;
}

class RealtimeBroker {
  constructor() {
    /** @type {Map<string, Set<{ res: import('express').Response, heartbeat: NodeJS.Timeout }>>} */
    this.connectionsByUser = new Map();
    this.subscriber = null;
    this.subscriberReady = false;
    this.subscriberStarting = null;
  }

  async ensureSubscriber() {
    if (!env.REDIS_URL || !isRedisAvailable()) return;
    if (this.subscriberReady || this.subscriberStarting) return;

    this.subscriberStarting = (async () => {
      try {
        const sub = new Redis(env.REDIS_URL, {
          connectTimeout: 2000,
          maxRetriesPerRequest: null,
          lazyConnect: true,
          retryStrategy: (times) => Math.min(times * 200, 3000),
        });
        sub.on('error', () => {});
        sub.on('message', (_channel, rawMessage) => {
          try {
            const parsed = JSON.parse(rawMessage);
            if (!parsed || parsed.originId === INSTANCE_ID || !parsed.userId || !parsed.event) {
              return;
            }
            this.deliverLocal(parsed.userId, parsed.event, parsed.data, parsed.eventId);
          } catch {
            // Ignore malformed pub/sub payloads
          }
        });

        await sub.connect();
        await sub.subscribe(getRealtimeChannel());
        this.subscriber = sub;
        this.subscriberReady = true;
      } catch (err) {
        logger.warn({ err: err.message }, 'Realtime Redis Pub/Sub unavailable; using local SSE delivery');
        this.subscriberReady = false;
      } finally {
        this.subscriberStarting = null;
      }
    })();

    await this.subscriberStarting;
  }

  deliverLocal(userId, event, data, eventId = null) {
    const conns = this.connectionsByUser.get(userId);
    if (!conns || conns.size === 0) return 0;

    const frame = formatSseFrame(event, data, eventId);
    let delivered = 0;

    for (const entry of [...conns]) {
      try {
        if (entry.res.writableEnded || entry.res.destroyed) {
          this.removeConnection(userId, entry);
          continue;
        }
        entry.res.write(frame);
        delivered += 1;
      } catch {
        this.removeConnection(userId, entry);
      }
    }
    return delivered;
  }

  /**
   * Local-first delivery (0 ms latency on the originating instance) + Redis Pub/Sub
   * fan-out with originId deduplication for multi-replica deployments.
   */
  async publishUserEvent(userId, event, data) {
    if (!userId || !event) return;
    const eventId = crypto.randomUUID();
    this.deliverLocal(userId, event, data, eventId);

    if (isRedisAvailable() && redis.status === 'ready') {
      try {
        const envelope = JSON.stringify({
          originId: INSTANCE_ID,
          eventId,
          userId,
          event,
          data,
        });
        await redis.publish(getRealtimeChannel(), envelope);
      } catch (err) {
        logger.warn({ err: err.message, event }, 'Realtime Redis publish failed; local delivery already completed');
      }
    }
  }

  removeConnection(userId, entry) {
    clearInterval(entry.heartbeat);
    const conns = this.connectionsByUser.get(userId);
    if (!conns) return;
    conns.delete(entry);
    if (conns.size === 0) {
      this.connectionsByUser.delete(userId);
    }
  }

  /**
   * Attach an authenticated HTTP response as an SSE stream.
   */
  subscribeUserSse(userId, req, res) {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    let conns = this.connectionsByUser.get(userId);
    if (!conns) {
      conns = new Set();
      this.connectionsByUser.set(userId, conns);
    }

    // Enforce per-user connection cap by gracefully closing the oldest tab stream
    while (conns.size >= MAX_CONNECTIONS_PER_USER) {
      const oldest = conns.values().next().value;
      if (!oldest) break;
      this.removeConnection(userId, oldest);
      try {
        oldest.res.end();
      } catch {
        // ignore
      }
    }

    const heartbeat = setInterval(() => {
      try {
        if (res.writableEnded || res.destroyed) {
          this.removeConnection(userId, entry);
          return;
        }
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        this.removeConnection(userId, entry);
      }
    }, HEARTBEAT_INTERVAL_MS);
    heartbeat.unref();

    const entry = { res, heartbeat };
    conns.add(entry);

    // Lazily attach Redis subscriber in background (never blocks initial frame)
    this.ensureSubscriber().catch(() => {});

    // Send immediate handshake frame
    res.write(
      formatSseFrame(
        'connected',
        { user_id: userId, server_time: new Date().toISOString() },
        crypto.randomUUID(),
      ),
    );

    const cleanup = () => {
      this.removeConnection(userId, entry);
    };

    req.on('close', cleanup);
    req.on('aborted', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  getActiveConnectionCount() {
    let total = 0;
    for (const set of this.connectionsByUser.values()) {
      total += set.size;
    }
    return total;
  }

  async shutdown() {
    for (const [userId, conns] of [...this.connectionsByUser.entries()]) {
      for (const entry of [...conns]) {
        this.removeConnection(userId, entry);
        try {
          entry.res.end();
        } catch {
          // ignore
        }
      }
    }
    this.connectionsByUser.clear();

    if (this.subscriber) {
      const sub = this.subscriber;
      this.subscriber = null;
      this.subscriberReady = false;
      try {
        if (sub.status !== 'end') {
          await sub.quit();
        }
      } catch {
        sub.disconnect();
      }
    }
  }
}

export const realtimeBroker = new RealtimeBroker();
