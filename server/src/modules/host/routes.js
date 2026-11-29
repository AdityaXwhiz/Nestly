import { Router } from 'express';
import { authN } from '../../middleware/authN.js';
import { authZ } from '../../middleware/authZ.js';
import { validate } from '../../middleware/validate.js';
import { hostController } from './controller.js';
import {
  hostOrdersQuerySchema,
  hostReviewsQuerySchema,
  hostPropertyParamSchema,
  hostBlockParamSchema,
  hostCalendarQuerySchema,
  createBlockedDateSchema,
} from './validation.js';

const router = Router();

router.use(authN);

router.get(
  '/orders',
  authZ('HOST'),
  validate({ query: hostOrdersQuerySchema }),
  hostController.listOrders,
);

router.get(
  '/stats',
  authZ('HOST'),
  hostController.getStats,
);

router.get(
  '/reviews',
  authZ('HOST'),
  validate({ query: hostReviewsQuerySchema }),
  hostController.listReviews,
);

router.get(
  '/properties/:id/calendar',
  authZ('HOST', 'ADMIN'),
  validate({ params: hostPropertyParamSchema, query: hostCalendarQuerySchema }),
  hostController.getPropertyCalendar,
);

router.post(
  '/properties/:id/blocked-dates',
  authZ('HOST', 'ADMIN'),
  validate({ params: hostPropertyParamSchema, body: createBlockedDateSchema }),
  hostController.createBlockedDate,
);

router.delete(
  '/properties/:id/blocked-dates/:blockId',
  authZ('HOST', 'ADMIN'),
  validate({ params: hostBlockParamSchema }),
  hostController.deleteBlockedDate,
);

export default router;
