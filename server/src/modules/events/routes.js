import { Router } from 'express';
import { eventsController } from './controller.js';
import { authN } from '../../middleware/authN.js';
import { authZ } from '../../middleware/authZ.js';
import { validate } from '../../middleware/validate.js';
import {
  eventIdParamSchema,
  createEventSchema,
  updateEventSchema,
  listEventsQuerySchema,
} from './validation.js';

const router = Router();

// All saved event endpoints are customer-private; service enforces resource ownership
router.use(authN, authZ('CUSTOMER'));

router.post(
  '/',
  validate({ body: createEventSchema }),
  eventsController.createEvent,
);

router.get(
  '/',
  validate({ query: listEventsQuerySchema }),
  eventsController.listMyEvents,
);

router.get(
  '/mine',
  validate({ query: listEventsQuerySchema }),
  eventsController.listMyEvents,
);

router.get(
  '/:id',
  validate({ params: eventIdParamSchema }),
  eventsController.getEvent,
);

router.patch(
  '/:id',
  validate({ params: eventIdParamSchema, body: updateEventSchema }),
  eventsController.updateEvent,
);

router.delete(
  '/:id',
  validate({ params: eventIdParamSchema }),
  eventsController.deleteEvent,
);

export default router;
