import { Router } from 'express';
import { reviewsController } from './controller.js';
import { authN } from '../../middleware/authN.js';
import { authZ } from '../../middleware/authZ.js';
import { validate } from '../../middleware/validate.js';
import {
  reviewIdParamSchema,
  createReviewSchema,
  updateReviewSchema,
  deleteReviewBodySchema,
} from './validation.js';

const router = Router();

function ensureOptionalBody(req, _res, next) {
  if (req.body === undefined) {
    req.body = {};
  }
  next();
}

router.post(
  '/',
  authN,
  authZ('CUSTOMER'),
  validate({ body: createReviewSchema }),
  reviewsController.createReview,
);

router.patch(
  '/:id',
  authN,
  authZ('CUSTOMER'),
  validate({ params: reviewIdParamSchema, body: updateReviewSchema }),
  reviewsController.updateReview,
);

router.delete(
  '/:id',
  authN,
  authZ('CUSTOMER', 'ADMIN'),
  ensureOptionalBody,
  validate({ params: reviewIdParamSchema, body: deleteReviewBodySchema }),
  reviewsController.deleteReview,
);

export default router;
