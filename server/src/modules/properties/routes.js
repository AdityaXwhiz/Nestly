import { Router } from 'express';
import { propertiesController } from './controller.js';
import { reviewsController } from '../reviews/controller.js';
import { listReviewsQuerySchema } from '../reviews/validation.js';
import { authN, optionalAuthN } from '../../middleware/authN.js';
import { authZ } from '../../middleware/authZ.js';
import { validate } from '../../middleware/validate.js';
import {
  createPropertySchema,
  updatePropertySchema,
  listPropertiesQuerySchema,
  similarListingsQuerySchema,
  propertyRecommendationsQuerySchema,
  propertyIdParamSchema,
  imageUploadUrlSchema,
  imageIdParamSchema,
  reorderPropertyImagesSchema,
  propertyAvailabilityCheckSchema,
} from './validation.js';

const router = Router();

// Public discovery routes (with optionalAuthN so signed-in users see is_favorite)
router.get(
  '/',
  optionalAuthN,
  validate({ query: listPropertiesQuerySchema }),
  propertiesController.listProperties,
);

// Public indicative batch availability check (up to 50 properties)
router.post(
  '/availability-check',
  optionalAuthN,
  validate({ body: propertyAvailabilityCheckSchema }),
  propertiesController.checkAvailability,
);

// Host own properties (including non-active ones)
router.get(
  '/mine',
  authN,
  authZ('HOST'),
  propertiesController.listMyProperties,
);

router.get(
  '/:id',
  optionalAuthN,
  validate({ params: propertyIdParamSchema }),
  propertiesController.getProperty,
);

router.get(
  '/:id/similar',
  optionalAuthN,
  validate({ params: propertyIdParamSchema, query: similarListingsQuerySchema }),
  propertiesController.getSimilarProperties,
);

router.get(
  '/:id/recommendations',
  optionalAuthN,
  validate({ params: propertyIdParamSchema, query: propertyRecommendationsQuerySchema }),
  propertiesController.getRecommendations,
);

router.get(
  '/:id/reviews',
  validate({ params: propertyIdParamSchema, query: listReviewsQuerySchema }),
  reviewsController.listPropertyReviews,
);

// Protected host/admin routes
router.post(
  '/',
  authN,
  authZ('HOST'),
  validate({ body: createPropertySchema }),
  propertiesController.createProperty,
);

router.put(
  '/:id',
  authN,
  authZ('HOST', 'ADMIN'),
  validate({ params: propertyIdParamSchema, body: updatePropertySchema }),
  propertiesController.updateProperty,
);

// Image lifecycle, ordering & cover selection (HOST own property, ADMIN)
router.post(
  '/:id/images/upload-url',
  authN,
  authZ('HOST', 'ADMIN'),
  validate({ params: propertyIdParamSchema, body: imageUploadUrlSchema }),
  propertiesController.requestImageUploadUrl,
);

router.post(
  '/:id/images/:imageId/confirm',
  authN,
  authZ('HOST', 'ADMIN'),
  validate({ params: imageIdParamSchema }),
  propertiesController.confirmImage,
);

router.patch(
  '/:id/images/reorder',
  authN,
  authZ('HOST', 'ADMIN'),
  validate({ params: propertyIdParamSchema, body: reorderPropertyImagesSchema }),
  propertiesController.reorderImages,
);

router.patch(
  '/:id/images/:imageId/cover',
  authN,
  authZ('HOST', 'ADMIN'),
  validate({ params: imageIdParamSchema }),
  propertiesController.setCoverImage,
);

router.delete(
  '/:id/images/:imageId',
  authN,
  authZ('HOST', 'ADMIN'),
  validate({ params: imageIdParamSchema }),
  propertiesController.deleteImage,
);

export default router;
