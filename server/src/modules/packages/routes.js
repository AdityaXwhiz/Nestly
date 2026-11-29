import { Router } from 'express';
import { packagesController } from './controller.js';
import { authN } from '../../middleware/authN.js';
import { authZ } from '../../middleware/authZ.js';
import { validate } from '../../middleware/validate.js';
import {
  packageIdParamSchema,
  createPackageSchema,
  updatePackageSchema,
  listPackagesQuerySchema,
} from './validation.js';

const router = Router();

// Public routes (only packages whose services are all ACTIVE)
router.get(
  '/',
  validate({ query: listPackagesQuerySchema }),
  packagesController.listPackages,
);

router.get(
  '/:id',
  validate({ params: packageIdParamSchema }),
  packagesController.getPackage,
);

// ADMIN routes
router.post(
  '/',
  authN,
  authZ('ADMIN'),
  validate({ body: createPackageSchema }),
  packagesController.createPackage,
);

router.patch(
  '/:id',
  authN,
  authZ('ADMIN'),
  validate({ params: packageIdParamSchema, body: updatePackageSchema }),
  packagesController.updatePackage,
);

export default router;
