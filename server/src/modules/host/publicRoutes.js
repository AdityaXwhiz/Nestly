import { Router } from 'express';
import { hostController } from './controller.js';
import { validate } from '../../middleware/validate.js';
import { publicHostParamSchema } from './validation.js';

const router = Router();

// Public host profile: GET /api/v1/hosts/:id
router.get(
  '/:id',
  validate({ params: publicHostParamSchema }),
  hostController.getPublicHostProfile,
);

export default router;
