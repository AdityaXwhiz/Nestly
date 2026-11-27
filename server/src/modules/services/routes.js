import { Router } from 'express';
import { servicesController } from './controller.js';
import { reviewsController } from '../reviews/controller.js';
import { listReviewsQuerySchema } from '../reviews/validation.js';
import { authN } from '../../middleware/authN.js';
import { authZ } from '../../middleware/authZ.js';
import { validate } from '../../middleware/validate.js';
import {
  createServiceSchema,
  updateServiceSchema,
  listServicesQuerySchema,
  serviceIdParamSchema,
} from './validation.js';

const router = Router();

// Public routes
router.get(
  '/',
  validate({ query: listServicesQuerySchema }),
  servicesController.listServices,
);

// Provider own services
router.get(
  '/mine',
  authN,
  authZ('PROVIDER'),
  servicesController.listMyServices,
);

router.get(
  '/:id',
  validate({ params: serviceIdParamSchema }),
  servicesController.getService,
);

router.get(
  '/:id/reviews',
  validate({ params: serviceIdParamSchema, query: listReviewsQuerySchema }),
  reviewsController.listServiceReviews,
);

// Protected routes
router.post(
  '/',
  authN,
  authZ('PROVIDER'),
  validate({ body: createServiceSchema }),
  servicesController.createService,
);

router.put(
  '/:id',
  authN,
  authZ('PROVIDER', 'ADMIN'),
  validate({ params: serviceIdParamSchema, body: updateServiceSchema }),
  servicesController.updateService,
);

export default router;
