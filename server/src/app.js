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
import { pingRedis } from './infrastructure/redis.js';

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
app.use(helmet());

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

// --------------- 404 handler ---------------
app.use((_req, _res, next) => {
  next(new AppError('NOT_FOUND', 404, 'Endpoint not found'));
});

// --------------- Global Error Handler ---------------
app.use(errorHandler);

export default app;
