import { Router } from 'express';
import { optionalAuthN } from '../../middleware/authN.js';
import { validate } from '../../middleware/validate.js';
import { searchController } from './controller.js';
import {
  searchPropertiesQuerySchema,
  searchServicesQuerySchema,
  suggestQuerySchema,
} from './validation.js';

const router = Router();

router.get(
  '/properties',
  optionalAuthN,
  validate({ query: searchPropertiesQuerySchema }),
  searchController.searchProperties,
);

router.get(
  '/services',
  optionalAuthN,
  validate({ query: searchServicesQuerySchema }),
  searchController.searchServices,
);

router.get(
  '/suggest',
  validate({ query: suggestQuerySchema }),
  searchController.suggest,
);

export default router;
