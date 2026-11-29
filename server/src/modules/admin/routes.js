import { Router } from 'express';
import { adminController } from './controller.js';
import { authN } from '../../middleware/authN.js';
import { authZ } from '../../middleware/authZ.js';
import { validate } from '../../middleware/validate.js';
import {
  adminIdParamSchema,
  listAdminUsersQuerySchema,
  listAdminListingsQuerySchema,
  adminReasonBodySchema,
  moderateListingBodySchema,
  listAdminOrdersQuerySchema,
  adminCancelOrderBodySchema,
  listAuditLogsQuerySchema,
} from './validation.js';

const router = Router();

// Every admin route enforces authentication and ADMIN role before validation or handlers
router.use(authN, authZ('ADMIN'));

router.get(
  '/users',
  validate({ query: listAdminUsersQuerySchema }),
  adminController.listUsers,
);

router.post(
  '/users/:id/suspend',
  validate({ params: adminIdParamSchema, body: adminReasonBodySchema }),
  adminController.suspendUser,
);

router.post(
  '/users/:id/reactivate',
  validate({ params: adminIdParamSchema, body: adminReasonBodySchema }),
  adminController.reactivateUser,
);

router.get(
  '/properties',
  validate({ query: listAdminListingsQuerySchema }),
  adminController.listProperties,
);

router.post(
  '/properties/:id/moderate',
  validate({ params: adminIdParamSchema, body: moderateListingBodySchema }),
  adminController.moderateProperty,
);

router.get(
  '/services',
  validate({ query: listAdminListingsQuerySchema }),
  adminController.listServices,
);

router.post(
  '/services/:id/moderate',
  validate({ params: adminIdParamSchema, body: moderateListingBodySchema }),
  adminController.moderateService,
);

router.get(
  '/orders',
  validate({ query: listAdminOrdersQuerySchema }),
  adminController.listOrders,
);

router.post(
  '/orders/:id/cancel',
  validate({ params: adminIdParamSchema, body: adminCancelOrderBodySchema }),
  adminController.cancelOrder,
);

router.post(
  '/refunds/:id/retry',
  validate({ params: adminIdParamSchema, body: adminReasonBodySchema }),
  adminController.retryRefund,
);

router.get(
  '/audit-logs',
  validate({ query: listAuditLogsQuerySchema }),
  adminController.listAuditLogs,
);

export default router;
