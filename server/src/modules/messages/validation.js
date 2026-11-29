import { z } from 'zod';

export const conversationIdParamSchema = z
  .object({
    id: z.string().uuid('Invalid conversation ID format'),
  })
  .strict();

export const listConversationsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    context_type: z.enum(['PROPERTY', 'SERVICE', 'ORDER']).optional(),
  })
  .strict();

export const startConversationSchema = z
  .object({
    context_type: z.enum(['PROPERTY', 'SERVICE', 'ORDER']),
    context_id: z.string().uuid('Invalid context_id format'),
    counterparty_id: z.string().uuid('Invalid counterparty_id format').optional(),
    initial_message: z
      .string()
      .trim()
      .min(1, 'Message cannot be empty')
      .max(2000, 'Message cannot exceed 2000 characters'),
  })
  .strict();

export const listMessagesQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    before: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export const sendMessageSchema = z
  .object({
    body: z
      .string()
      .trim()
      .min(1, 'Message cannot be empty')
      .max(2000, 'Message cannot exceed 2000 characters'),
  })
  .strict();
