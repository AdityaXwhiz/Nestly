import { z } from 'zod';

const ORDER_STATUSES = [
  'PENDING',
  'HELD',
  'PAYMENT_PENDING',
  'CONFIRMED',
  'CANCELLING',
  'CANCELLED',
  'FAILED',
];

export const hostOrdersQuerySchema = z
  .object({
    status: z.enum(ORDER_STATUSES).optional(),
    property_id: z.string().uuid('Invalid property_id format').optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const hostReviewsQuerySchema = z
  .object({
    property_id: z.string().uuid('Invalid property_id format').optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const hostPropertyParamSchema = z
  .object({
    id: z.string().uuid('Invalid property ID format'),
  })
  .strict();

export const publicHostParamSchema = z
  .object({
    id: z.string().uuid('Invalid host ID format'),
  })
  .strict();

export const hostBlockParamSchema = z
  .object({
    id: z.string().uuid('Invalid property ID format'),
    blockId: z.string().uuid('Invalid block ID format'),
  })
  .strict();

export const hostCalendarQuerySchema = z
  .object({
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be in YYYY-MM format')
      .optional(),
    from: z.string().datetime({ offset: true, message: 'from must be a valid ISO-8601 timestamp' }).optional(),
    to: z.string().datetime({ offset: true, message: 'to must be a valid ISO-8601 timestamp' }).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasFrom = Boolean(data.from);
    const hasTo = Boolean(data.to);
    if (hasFrom !== hasTo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'from and to must be provided together',
        path: [hasFrom ? 'to' : 'from'],
      });
      return;
    }
    if (hasFrom && hasTo && new Date(data.to) <= new Date(data.from)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'to must be strictly after from',
        path: ['to'],
      });
    }
  });

export const createBlockedDateSchema = z
  .object({
    slot_start: z.string().datetime({ offset: true, message: 'slot_start must be a valid ISO-8601 timestamp' }).optional(),
    slot_end: z.string().datetime({ offset: true, message: 'slot_end must be a valid ISO-8601 timestamp' }).optional(),
    start: z.string().datetime({ offset: true, message: 'start must be a valid ISO-8601 timestamp' }).optional(),
    end: z.string().datetime({ offset: true, message: 'end must be a valid ISO-8601 timestamp' }).optional(),
    reason: z.string().trim().max(200).optional(),
  })
  .strict()
  .transform((data) => ({
    slot_start: data.slot_start || data.start,
    slot_end: data.slot_end || data.end,
    reason: data.reason,
  }))
  .superRefine((data, ctx) => {
    if (!data.slot_start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'slot_start (or start) is required',
        path: ['slot_start'],
      });
    }
    if (!data.slot_end) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'slot_end (or end) is required',
        path: ['slot_end'],
      });
    }
    if (data.slot_start && data.slot_end && new Date(data.slot_end) <= new Date(data.slot_start)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'slot_end must be strictly after slot_start',
        path: ['slot_end'],
      });
    }
  });
