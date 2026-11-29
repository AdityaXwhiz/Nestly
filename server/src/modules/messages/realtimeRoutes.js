import { Router } from 'express';
import { messagesController } from './controller.js';
import { authN } from '../../middleware/authN.js';

const router = Router();

/**
 * Authenticated Server-Sent Events (SSE) stream.
 * Auth token is strictly passed in Authorization header via streaming fetch() (never in URL query).
 */
router.get('/stream', authN, messagesController.streamEvents);

export default router;
