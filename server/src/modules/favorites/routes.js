import { Router } from 'express';
import { authN } from '../../middleware/authN.js';
import { validate } from '../../middleware/validate.js';
import { favoritesController } from './controller.js';
import {
  favoriteMutationBodySchema,
  favoriteDeleteParamsSchema,
  favoriteDeleteQuerySchema,
  listFavoritesQuerySchema,
} from './validation.js';

const router = Router();

router.use(authN);

router.get(
  '/',
  validate({ query: listFavoritesQuerySchema }),
  favoritesController.listFavorites,
);

router.post(
  '/',
  validate({ body: favoriteMutationBodySchema }),
  favoritesController.addFavorite,
);

router.delete(
  '/',
  validate({ query: favoriteDeleteQuerySchema, body: favoriteDeleteQuerySchema }),
  favoritesController.removeFavorite,
);

router.delete(
  '/:resourceType/:resourceId',
  validate({ params: favoriteDeleteParamsSchema }),
  favoritesController.removeFavoriteByPath,
);

export default router;
