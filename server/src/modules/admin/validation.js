import { z } from 'zod';

const dateOnlyRegex = /^\d{4}-\d{2}-\d{2}$/;

const pageSchema = z
  .string()
  .optional()
  .transform((v) => (v ? parseInt(v, 10) : 1))
  .pipe(z.number().int().min(1));

const limitSchema = z
  .string()
  .optional()
  .transform((v) => (v ? parseInt(v, 10) : 20))
  .pipe(z.number().int().min(1).max(50));

export const adminIdParamSchema = z.object({
  id: z.string().uuid('Invalid UUID parameter'),
});

export const listAdminUsersQuerySchema = z
  .object({
    role: z.enum(['CUSTOMER', 'HOST', 'PROVIDER', 'ADMIN']).optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
    search: z.string().trim().min(1).max(200).optional(),
    page: pageSchema,
    limit: limitSchema,
  })
  .strict();

export const listAdminListingsQuerySchema = z
  .object({
    status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED', 'DRAFT', 'DELETED']).optional(),
    q: z.string().trim().min(1).max(200).optional(),
    page: pageSchema,
    limit: limitSchema,
  })
  .strict();

export const adminReasonBodySchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, 'Reason must be at least 3 characters')
      .max(500, 'Reason cannot exceed 500 characters'),
  })
  .strict();

export const moderateListingBodySchema = z
  .object({
    status: z.enum(['SUSPENDED', 'ACTIVE']),
    reason: z
      .string()
      .trim()
      .min(3, 'Reason must be at least 3 characters')
      .max(500, 'Reason cannot exceed 500 characters'),
  })
  .strict();

export const listAdminOrdersQuerySchema = z
  .object({
    status: z
      .enum(['DRAFT', 'PENDING', 'HELD', 'CONFIRMED', 'CANCELLING', 'CANCELLED', 'FAILED'])
      .optional(),
    date: z
      .string()
      .regex(dateOnlyRegex, 'date must be formatted as YYYY-MM-DD')
      .optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    page: pageSchema,
    limit: limitSchema,
  })
  .strict();

export const adminCancelOrderBodySchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, 'Reason must be at least 3 characters')
      .max(500, 'Reason cannot exceed 500 characters')
      .optional(),
    expected_refund_amount_minor: z.number().int().nonnegative().optional(),
  })
  .strict();

export const listAuditLogsQuerySchema = z
  .object({
    actor: z.string().uuid('actor must be a valid UUID').optional(),
    actor_id: z.string().uuid('actor_id must be a valid UUID').optional(),
    action: z.string().trim().min(1).max(100).optional(),
    entity: z.string().trim().min(1).max(100).optional(),
    entity_id: z.string().uuid('entity_id must be a valid UUID').optional(),
    request_id: z.string().trim().min(1).max(128).optional(),
    date: z
      .string()
      .regex(dateOnlyRegex, 'date must be formatted as YYYY-MM-DD')
      .optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    search: z.string().trim().min(1).max(200).optional(),
    page: pageSchema,
    limit: limitSchema,
  })
  .strict();
