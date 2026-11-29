import { Router } from 'express';
import { usersController } from './controller.js';
import { authN } from '../../middleware/authN.js';
import { validate } from '../../middleware/validate.js';
import {
  getUserParamsSchema,
  updateMeSchema,
  avatarUploadUrlSchema,
  avatarConfirmSchema,
} from './validation.js';

const router = Router();

// Authenticated current-user profile routes (registered before /:id)
router.get('/me', authN, usersController.getMe);

router.patch(
  '/me',
  authN,
  validate({ body: updateMeSchema }),
  usersController.updateMe,
);

router.post(
  '/me/avatar/upload-url',
  authN,
  validate({ body: avatarUploadUrlSchema }),
  usersController.requestAvatarUploadUrl,
);

router.post(
  '/me/avatar/confirm',
  authN,
  validate({ body: avatarConfirmSchema }),
  usersController.confirmAvatarUpload,
);

router.delete('/me/avatar', authN, usersController.deleteAvatar);

// Self or ADMIN lookup by user ID
router.get(
  '/:id',
  authN,
  validate({ params: getUserParamsSchema }),
  usersController.getUser,
);

export default router;
