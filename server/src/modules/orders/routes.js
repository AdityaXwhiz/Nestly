import { Router } from 'express';
import { ordersController } from './controller.js';
import { authN } from '../../middleware/authN.js';
import { authZ } from '../../middleware/authZ.js';
import { validate } from '../../middleware/validate.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { env } from '../../config/env.js';
import {
  createOrderSchema,
  orderIdParamSchema,
  listOrdersQuerySchema,
  cancelOrderSchema,
} from './validation.js';

const router = Router();

const previewRateLimiter = rateLimit({
  scope: 'preview',
  max: env.NODE_ENV === 'test' ? 1000 : env.RATE_LIMIT_PREVIEW_MAX,
  windowSec: 60,
});

// GET /api/v1/orders (CUSTOMER: own orders; ADMIN: all orders)
router.get(
  '/',
  authN,
  authZ('CUSTOMER', 'ADMIN'),
  validate({ query: listOrdersQuerySchema }),
  ordersController.listOrders,
);

// POST /api/v1/orders/preview (CUSTOMER only, rate limited, no persistence or holds)
router.post(
  '/preview',
  previewRateLimiter,
  authN,
  authZ('CUSTOMER'),
  validate({ body: createOrderSchema }),
  ordersController.previewOrder,
);

// POST /api/v1/orders (CUSTOMER only)
router.post(
  '/',
  authN,
  authZ('CUSTOMER'),
  validate({ body: createOrderSchema }),
  ordersController.createOrder,
);

// GET /api/v1/orders/:id (Customer owner or ADMIN)
router.get(
  '/:id',
  authN,
  validate({ params: orderIdParamSchema }),
  ordersController.getOrderById,
);

// POST /api/v1/orders/:id/hold (CUSTOMER only, own order only)
router.post(
  '/:id/hold',
  authN,
  authZ('CUSTOMER'),
  validate({ params: orderIdParamSchema }),
  ordersController.holdOrder,
);

// GET /api/v1/orders/:id/cancellation-preview (Owner or ADMIN)
router.get(
  '/:id/cancellation-preview',
  authN,
  authZ('CUSTOMER', 'ADMIN'),
  validate({ params: orderIdParamSchema }),
  ordersController.getCancellationPreview,
);

// POST /api/v1/orders/:id/cancel (Owner or ADMIN; state-based idempotency, no Idempotency-Key required)
router.post(
  '/:id/cancel',
  authN,
  authZ('CUSTOMER', 'ADMIN'),
  validate({ params: orderIdParamSchema, body: cancelOrderSchema }),
  ordersController.cancelOrder,
);

export default router;
