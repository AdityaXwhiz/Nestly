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

export const createProviderSchema = z
  .object({
    business_name: z
      .string()
      .trim()
      .min(2, 'Business name must be at least 2 characters')
      .max(100, 'Business name cannot exceed 100 characters'),
    bio: z
      .string()
      .trim()
      .max(1000, 'Bio cannot exceed 1000 characters')
      .optional(),
  })
  .strict();

export const updateProviderSchema = z
  .object({
    business_name: z
      .string()
      .trim()
      .min(2, 'Business name must be at least 2 characters')
      .max(100, 'Business name cannot exceed 100 characters')
      .optional(),
    bio: z
      .string()
      .trim()
      .max(1000, 'Bio cannot exceed 1000 characters')
      .nullable()
      .optional(),
  })
  .strict()
  .refine((data) => data.business_name !== undefined || data.bio !== undefined, {
    message: 'At least one field (business_name or bio) must be provided',
  });

export const providerOrdersQuerySchema = z
  .object({
    status: z.enum(ORDER_STATUSES).optional(),
    service_id: z.string().uuid('Invalid service_id format').optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
