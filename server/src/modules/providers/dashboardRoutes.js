import { Router } from 'express';
import { authN } from '../../middleware/authN.js';
import { authZ } from '../../middleware/authZ.js';
import { validate } from '../../middleware/validate.js';
import { providersController } from './controller.js';
import { providerOrdersQuerySchema } from './validation.js';

const router = Router();

router.use(authN, authZ('PROVIDER'));

router.get(
  '/orders',
  validate({ query: providerOrdersQuerySchema }),
  providersController.listOrders,
);

router.get(
  '/stats',
  providersController.getStats,
);

export default router;
