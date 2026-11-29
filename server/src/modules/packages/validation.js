import { z } from 'zod';
import { eventTypeSchema } from '../../config/eventTypes.js';

export const packageIdParamSchema = z.object({
  id: z.string().uuid('Invalid package ID format'),
});

export const packageServiceItemSchema = z
  .object({
    service_id: z.string().uuid('Invalid service_id format'),
    quantity: z
      .number({ invalid_type_error: 'Quantity must be an integer' })
      .int('Quantity must be an integer')
      .positive('Quantity must be positive')
      .max(100, 'Quantity cannot exceed 100')
      .default(1),
  })
  .strict();

function hasDuplicateServiceIds(services) {
  const seen = new Set();
  for (const s of services) {
    if (seen.has(s.service_id)) return true;
    seen.add(s.service_id);
  }
  return false;
}

const coverImageUrlSchema = z
  .string()
  .trim()
  .url('cover_image_url must be a valid URL')
  .max(2048, 'cover_image_url cannot exceed 2048 characters')
  .refine((u) => /^https?:\/\//i.test(u), {
    message: 'cover_image_url must use http or https protocol',
  })
  .nullable()
  .optional();

export const createPackageSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Package name must be at least 2 characters')
      .max(200, 'Package name cannot exceed 200 characters'),
    event_type: eventTypeSchema,
    description: z
      .string()
      .trim()
      .min(5, 'Description must be at least 5 characters')
      .max(2000, 'Description cannot exceed 2000 characters'),
    cover_image_url: coverImageUrlSchema,
    status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
    services: z
      .array(packageServiceItemSchema)
      .min(1, 'Package must contain at least one service')
      .max(20, 'Package cannot contain more than 20 services'),
  })
  .strict()
  .refine((data) => !hasDuplicateServiceIds(data.services), {
    path: ['services'],
    message: 'Duplicate service_id entries are not permitted in a package',
  });

export const updatePackageSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Package name must be at least 2 characters')
      .max(200, 'Package name cannot exceed 200 characters')
      .optional(),
    event_type: eventTypeSchema.optional(),
    description: z
      .string()
      .trim()
      .min(5, 'Description must be at least 5 characters')
      .max(2000, 'Description cannot exceed 2000 characters')
      .optional(),
    cover_image_url: coverImageUrlSchema,
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    services: z
      .array(packageServiceItemSchema)
      .min(1, 'Package must contain at least one service')
      .max(20, 'Package cannot contain more than 20 services')
      .optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'Provide at least one field to update',
  })
  .refine((data) => !data.services || !hasDuplicateServiceIds(data.services), {
    path: ['services'],
    message: 'Duplicate service_id entries are not permitted in a package',
  });

export const listPackagesQuerySchema = z.object({
  event_type: eventTypeSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
