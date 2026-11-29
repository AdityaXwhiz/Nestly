import { Router } from 'express';
import { authN } from '../../middleware/authN.js';
import { validate } from '../../middleware/validate.js';
import { notificationsController } from './controller.js';
import {
  listNotificationsQuerySchema,
  notificationIdParamSchema,
} from './validation.js';

const router = Router();

router.use(authN);

router.get(
  '/',
  validate({ query: listNotificationsQuerySchema }),
  notificationsController.listNotifications,
);

router.post('/read-all', notificationsController.markAllAsRead);
router.patch('/read-all', notificationsController.markAllAsRead);

router.patch(
  '/:id/read',
  validate({ params: notificationIdParamSchema }),
  notificationsController.markAsRead,
);
router.post(
  '/:id/read',
  validate({ params: notificationIdParamSchema }),
  notificationsController.markAsRead,
);

export default router;
