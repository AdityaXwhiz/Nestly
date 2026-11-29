import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';

import { env } from './config/env.js';
import { requestId } from './middleware/requestId.js';
import { requestLogger } from './middleware/requestLogger.js';
import { httpMetrics } from './middleware/httpMetrics.js';
import { authN } from './middleware/authN.js';
import { authZ } from './middleware/authZ.js';
import { errorHandler } from './middleware/errorHandler.js';
import { AppError } from './errors/AppError.js';
import { pingPostgres } from './infrastructure/postgres.js';
import { pingRedis, isRedisConfigured } from './infrastructure/redis.js';

import authRoutes from './modules/auth/routes.js';
import usersRoutes from './modules/users/routes.js';
import propertiesRoutes from './modules/properties/routes.js';
import providersRoutes from './modules/providers/routes.js';
import servicesRoutes from './modules/services/routes.js';
import availabilityRoutes from './modules/availability/routes.js';
import ordersRoutes from './modules/orders/routes.js';
import paymentsRoutes from './modules/payments/routes.js';
import searchRoutes from './modules/search/routes.js';
import adminRoutes from './modules/admin/routes.js';
import reviewsRoutes from './modules/reviews/routes.js';
import eventsRoutes from './modules/events/routes.js';
import packagesRoutes from './modules/packages/routes.js';
import favoritesRoutes from './modules/favorites/routes.js';
import notificationsRoutes from './modules/notifications/routes.js';
import hostRoutes from './modules/host/routes.js';
import publicHostRoutes from './modules/host/publicRoutes.js';
import providerDashboardRoutes from './modules/providers/dashboardRoutes.js';
import discoverRoutes from './modules/discover/routes.js';
import messagesRoutes from './modules/messages/routes.js';
import realtimeRoutes from './modules/messages/realtimeRoutes.js';

const __appDir = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CLIENT_DIST_DIR = path.resolve(__appDir, '../../..', 'client/dist');

function safeOrigin(rawUrl) {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

export function buildHostedHelmetOptions(envConfig = env) {
  const imgSources = new Set(["'self'", 'data:', 'blob:', 'https://*.tile.openstreetmap.org']);
  const connectSources = new Set(["'self'"]);

  const mediaOrigin = safeOrigin(envConfig.MEDIA_PUBLIC_BASE_URL);
  const s3PublicOrigin = safeOrigin(envConfig.S3_PUBLIC_ENDPOINT);
  const s3Origin = safeOrigin(envConfig.S3_ENDPOINT);

  if (mediaOrigin) {
    imgSources.add(mediaOrigin);
    connectSources.add(mediaOrigin);
  }
  if (s3PublicOrigin) {
    imgSources.add(s3PublicOrigin);
    connectSources.add(s3PublicOrigin);
  }
  if (s3Origin) {
    connectSources.add(s3Origin);
  }

  const directives = {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: [...imgSources],
    connectSrc: [...connectSources],
    fontSrc: ["'self'", 'data:'],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    frameAncestors: ["'self'"],
    upgradeInsecureRequests:
      envConfig.NODE_ENV === 'production' && envConfig.COOKIE_SECURE ? [] : null,
  };

  return {
    contentSecurityPolicy: { directives },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  };
}

export function mountClientStatic(targetApp, { clientDistDir = env.CLIENT_DIST_DIR || DEFAULT_CLIENT_DIST_DIR } = {}) {
  const resolvedDist = path.resolve(clientDistDir);
  const indexHtmlPath = path.join(resolvedDist, 'index.html');

  // Dynamic runtime configuration consumed by client/index.html
  targetApp.get('/config.js', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send('window.__NESTLY_CONFIG__ = { API_BASE_URL: "/api/v1" };\n');
  });

  // Content-hashed Vite bundles get immutable 1-year caching
  targetApp.use(
    '/assets',
    express.static(path.join(resolvedDist, 'assets'), {
      immutable: true,
      maxAge: '1y',
      index: false,
    }),
  );

  // Public static files (favicon.svg, robots.txt, etc.)
  targetApp.use(
    express.static(resolvedDist, {
      index: false,
      maxAge: '1h',
    }),
  );

  // Express 5 safe SPA fallback for non-API GET/HEAD routes
  targetApp.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return next();
    }
    if (
      req.path === '/api' ||
      req.path.startsWith('/api/') ||
      req.path === '/healthz' ||
      req.path === '/readyz' ||
      req.path === '/metrics'
    ) {
      return next();
    }
    if (!fs.existsSync(indexHtmlPath)) {
      return next();
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res.sendFile(indexHtmlPath);
  });
}

export function parseTrustProxy(val) {
  if (!val || val === 'false') return false;
  if (val === 'true') return true;
  if (/^\d+$/.test(val.trim())) return Number(val.trim());
  const parts = val.split(',').map((s) => s.trim()).filter(Boolean);
  return parts.length === 1 ? parts[0] : parts;
}

const app = express();
app.set('trust proxy', parseTrustProxy(env.TRUST_PROXY));
app.locals.isShuttingDown = false;

// --------------- Global middleware ---------------
app.use(env.SERVE_CLIENT ? helmet(buildHostedHelmetOptions(env)) : helmet());

const allowedOrigins = new Set(env.CORS_ORIGINS);
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (e.g. mobile apps, curl, server-to-server)
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Requested-With'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
  }),
);
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString('utf-8');
    },
  }),
);
app.use(requestId);
app.use(requestLogger);
app.use(httpMetrics);

// --------------- Health routes ---------------

/** Liveness — is the process alive? */
app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok' });
});

/** Readiness — can we serve traffic? (Postgres is required, Redis is optional/degraded) */
app.get('/readyz', async (req, res) => {
  if (app.locals.isShuttingDown) {
    return res.status(503).json({ status: 'shutting_down', postgres: false, redis: false });
  }

  if (!isRedisConfigured) {
    const pg = await pingPostgres();
    const status = pg ? 'ok' : 'degraded';
    const code = pg ? 200 : 503;
    const body = { status, postgres: pg, redis: 'disabled' };
    req.log.info(body, 'readiness check');
    return res.status(code).json(body);
  }

  const [pg, rd] = await Promise.all([pingPostgres(), pingRedis()]);

  const status = pg && rd ? 'ok' : 'degraded';
  const code = pg ? 200 : 503;

  const body = { status, postgres: pg, redis: rd };
  req.log.info(body, 'readiness check');
  res.status(code).json(body);
});

// --------------- Domain API Routes ---------------
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/users', usersRoutes);
app.use('/api/v1/properties', propertiesRoutes);
app.use('/api/v1/properties/:id/availability', availabilityRoutes);
app.use('/api/v1/providers', providersRoutes);
app.use('/api/v1/services', servicesRoutes);
app.use('/api/v1/orders', ordersRoutes);
app.use('/api/v1/payments', paymentsRoutes);
app.use('/api/v1/search', searchRoutes);

// --------------- Temporary RBAC Verification Routes (disabled in production) ---------------
if (env.NODE_ENV !== 'production') {
  // TEMPORARY: for proving RBAC (admin only)
  app.get('/api/v1/admin/ping', authN, authZ('ADMIN'), (_req, res) => {
    res.json({ message: 'admin pong' });
  });

  // TEMPORARY: for proving RBAC (host or admin)
  app.get('/api/v1/host/ping', authN, authZ('HOST', 'ADMIN'), (_req, res) => {
    res.json({ message: 'host pong' });
  });
}

app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/reviews', reviewsRoutes);
app.use('/api/v1/events', eventsRoutes);
app.use('/api/v1/packages', packagesRoutes);
app.use('/api/v1/favorites', favoritesRoutes);
app.use('/api/v1/notifications', notificationsRoutes);
app.use('/api/v1/host', hostRoutes);
app.use('/api/v1/hosts', publicHostRoutes);
app.use('/api/v1/provider', providerDashboardRoutes);
app.use('/api/v1/discover', discoverRoutes);
app.use('/api/v1/messages', messagesRoutes);
app.use('/api/v1/realtime', realtimeRoutes);

// --------------- Optional Built React SPA Static Serving (SERVE_CLIENT=true) ---------------
if (env.SERVE_CLIENT) {
  mountClientStatic(app);
}

// --------------- 404 handler ---------------
app.use((_req, _res, next) => {
  next(new AppError('NOT_FOUND', 404, 'Endpoint not found'));
});

// --------------- Global Error Handler ---------------
app.use(errorHandler);

export default app;
