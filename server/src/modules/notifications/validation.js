import { z } from 'zod';

export const notificationIdParamSchema = z
  .object({
    id: z.string().uuid('Invalid notification ID format'),
  })
  .strict();

export const listNotificationsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    unread_only: z
      .enum(['true', 'false'])
      .optional()
      .transform((val) => val === 'true'),
  })
  .strict();
