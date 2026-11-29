import { Router } from 'express';
import { servicesController } from './controller.js';
import { reviewsController } from '../reviews/controller.js';
import { listReviewsQuerySchema } from '../reviews/validation.js';
import { authN, optionalAuthN } from '../../middleware/authN.js';
import { authZ } from '../../middleware/authZ.js';
import { validate } from '../../middleware/validate.js';
import {
  createServiceSchema,
  updateServiceSchema,
  listServicesQuerySchema,
  similarServicesQuerySchema,
  serviceIdParamSchema,
  serviceImageUploadUrlSchema,
  serviceImageIdParamSchema,
  reorderServiceImagesSchema,
  serviceAvailabilityQuerySchema,
} from './validation.js';

const router = Router();

// Public discovery routes (with optionalAuthN so signed-in users see is_favorite)
router.get(
  '/',
  optionalAuthN,
  validate({ query: listServicesQuerySchema }),
  servicesController.listServices,
);

// Public indicative batch availability (registered BEFORE /:id)
router.get(
  '/availability',
  optionalAuthN,
  validate({ query: serviceAvailabilityQuerySchema }),
  servicesController.getServicesAvailability,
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
  optionalAuthN,
  validate({ params: serviceIdParamSchema }),
  servicesController.getService,
);

router.get(
  '/:id/similar',
  optionalAuthN,
  validate({ params: serviceIdParamSchema, query: similarServicesQuerySchema }),
  servicesController.getSimilarServices,
);

router.get(
  '/:id/reviews',
  validate({ params: serviceIdParamSchema, query: listReviewsQuerySchema }),
  reviewsController.listServiceReviews,
);

// Protected provider/admin routes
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

// Image lifecycle, ordering & cover selection (PROVIDER owner, ADMIN)
router.post(
  '/:id/images/upload-url',
  authN,
  authZ('PROVIDER', 'ADMIN'),
  validate({ params: serviceIdParamSchema, body: serviceImageUploadUrlSchema }),
  servicesController.requestImageUploadUrl,
);

router.post(
  '/:id/images/:imageId/confirm',
  authN,
  authZ('PROVIDER', 'ADMIN'),
  validate({ params: serviceImageIdParamSchema }),
  servicesController.confirmImage,
);

router.patch(
  '/:id/images/reorder',
  authN,
  authZ('PROVIDER', 'ADMIN'),
  validate({ params: serviceIdParamSchema, body: reorderServiceImagesSchema }),
  servicesController.reorderImages,
);

router.patch(
  '/:id/images/:imageId/cover',
  authN,
  authZ('PROVIDER', 'ADMIN'),
  validate({ params: serviceImageIdParamSchema }),
  servicesController.setCoverImage,
);

router.delete(
  '/:id/images/:imageId',
  authN,
  authZ('PROVIDER', 'ADMIN'),
  validate({ params: serviceImageIdParamSchema }),
  servicesController.deleteImage,
);

export default router;
