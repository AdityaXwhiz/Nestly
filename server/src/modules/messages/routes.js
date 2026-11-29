import { Router } from 'express';
import { messagesController } from './controller.js';
import { authN } from '../../middleware/authN.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import {
  conversationIdParamSchema,
  listConversationsQuerySchema,
  startConversationSchema,
  listMessagesQuerySchema,
  sendMessageSchema,
} from './validation.js';

const router = Router();

const sendLimiter = rateLimit({
  scope: 'messages-send',
  max: 60,
  windowSec: 60,
});

router.use(authN);

router.get('/unread-count', messagesController.getUnreadCount);

router.get(
  '/conversations',
  validate({ query: listConversationsQuerySchema }),
  messagesController.listConversations,
);

router.post(
  '/conversations',
  sendLimiter,
  validate({ body: startConversationSchema }),
  messagesController.startConversation,
);

router.get(
  '/conversations/:id/messages',
  validate({ params: conversationIdParamSchema, query: listMessagesQuerySchema }),
  messagesController.listMessages,
);

router.post(
  '/conversations/:id/messages',
  sendLimiter,
  validate({ params: conversationIdParamSchema, body: sendMessageSchema }),
  messagesController.sendMessage,
);

router.post(
  '/conversations/:id/read',
  validate({ params: conversationIdParamSchema }),
  messagesController.markRead,
);

export default router;
