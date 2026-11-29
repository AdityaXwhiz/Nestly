import { z } from 'zod';
import {
  serviceCategorySchema,
  SERVICE_CATEGORY_DB_VALUES,
  normalizeServiceCategory,
} from '../../config/catalogTypes.js';

export const serviceIdParamSchema = z.object({
  id: z.string().uuid('Invalid service ID format'),
});

const tagsField = z
  .array(
    z
      .string()
      .trim()
      .min(1, 'Tag cannot be empty')
      .max(50, 'Tag cannot exceed 50 characters')
      .transform((s) => s.toLowerCase()),
  )
  .max(15)
  .transform((vals) => [...new Set(vals)])
  .optional();

const includedItemsField = z
  .array(z.string().trim().min(1, 'Included item cannot be empty').max(150))
  .max(20)
  .transform((vals) => [...new Set(vals)])
  .optional();

export const createServiceSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, 'Title must be at least 3 characters')
      .max(200, 'Title cannot exceed 200 characters')
      .optional(),
    name: z
      .string()
      .trim()
      .min(3, 'Name must be at least 3 characters')
      .max(200, 'Name cannot exceed 200 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .min(10, 'Description must be at least 10 characters'),
    category: serviceCategorySchema,
    kind: z.enum(['exclusive', 'capacity'], {
      errorMap: () => ({ message: 'Kind must be either exclusive or capacity' }),
    }),
    price_minor: z
      .number({ invalid_type_error: 'price_minor must be an integer' })
      .int('price_minor must be an integer')
      .nonnegative('price_minor cannot be negative'),
    currency: z
      .string()
      .length(3, 'Currency must be a 3-character code')
      .toUpperCase()
      .default('INR'),
    duration_minutes: z
      .number()
      .int('Duration must be an integer')
      .positive('Duration must be greater than 0')
      .optional(),
    capacity: z
      .number()
      .int('Capacity must be an integer')
      .positive('Capacity must be greater than 0')
      .optional(),
    tags: tagsField,
    included_items: includedItemsField,
    status: z
      .enum(['ACTIVE', 'INACTIVE'])
      .default('ACTIVE'),
  })
  .superRefine((data, ctx) => {
    if (!data.title && !data.name) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Either title or name is required',
        path: ['title'],
      });
    }

    if (data.kind === 'capacity' && (!data.capacity || data.capacity <= 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Capacity must be a positive integer for capacity-based services',
        path: ['capacity'],
      });
    }
  });

export const updateServiceSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Title must be at least 3 characters')
    .max(200, 'Title cannot exceed 200 characters')
    .optional(),
  name: z
    .string()
    .trim()
    .min(3, 'Name must be at least 3 characters')
    .max(200, 'Name cannot exceed 200 characters')
    .optional(),
  description: z
    .string()
    .trim()
    .min(10, 'Description must be at least 10 characters')
    .optional(),
  category: serviceCategorySchema.optional(),
  kind: z.enum(['exclusive', 'capacity']).optional(),
  price_minor: z
    .number()
    .int('price_minor must be an integer')
    .nonnegative('price_minor cannot be negative')
    .optional(),
  currency: z.string().length(3).toUpperCase().optional(),
  duration_minutes: z
    .number()
    .int()
    .positive()
    .optional(),
  capacity: z
    .number()
    .int()
    .positive()
    .optional(),
  tags: tagsField,
  included_items: includedItemsField,
  status: z
    .enum(['ACTIVE', 'INACTIVE', 'DRAFT', 'DELETED', 'SUSPENDED'])
    .optional(),
});

export const listServicesQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(50, 'Pagination limit cannot exceed 50').default(20),
  page: z.coerce.number().int().min(1).default(1),
  category: z.preprocess(
    (val) => (typeof val === 'string' ? normalizeServiceCategory(val) : val),
    z.enum(SERVICE_CATEGORY_DB_VALUES).optional(),
  ),
  kind: z.enum(['exclusive', 'capacity']).optional(),
  tag: z.string().trim().min(1).max(50).transform((s) => s.toLowerCase()).optional(),
  min_price: z.coerce.number().int().nonnegative().optional(),
  max_price: z.coerce.number().int().nonnegative().optional(),
  min_rating: z.coerce.number().min(1).max(5).optional(),
  sort: z
    .enum(['relevance', 'newest', 'rating', 'rating_desc', 'rating_asc', 'price_asc', 'price_desc'])
    .optional(),
});

export const similarServicesQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(12).default(6),
  })
  .strict();

export const serviceImageUploadUrlSchema = z.object({
  content_type: z.enum(['image/jpeg', 'image/png', 'image/webp'], {
    errorMap: () => ({ message: 'content_type must be image/jpeg, image/png, or image/webp' }),
  }),
  size_bytes: z
    .number({ invalid_type_error: 'size_bytes must be a number' })
    .int('size_bytes must be an integer')
    .positive('size_bytes must be greater than 0')
    .max(5242880, 'size_bytes cannot exceed 5 MB (5242880 bytes)'),
});

export const serviceImageIdParamSchema = z.object({
  id: z.string().uuid('Invalid service ID format'),
  imageId: z.string().uuid('Invalid image ID format'),
});

export const reorderServiceImagesSchema = z
  .object({
    image_ids: z
      .array(z.string().uuid('Invalid image ID format'))
      .min(1, 'image_ids must contain at least 1 image ID')
      .max(10, 'image_ids cannot exceed 10 image IDs'),
  })
  .strict();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(dateStr) {
  if (!DATE_ONLY_REGEX.test(dateStr)) return false;
  const parsed = new Date(`${dateStr}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dateStr;
}

export const serviceAvailabilityQuerySchema = z
  .object({
    ids: z
      .union([z.string(), z.array(z.string())])
      .transform((val) => {
        const raw = Array.isArray(val) ? val : val.split(',');
        return [...new Set(raw.map((s) => s.trim()).filter(Boolean))];
      }),
    from: z.string().trim().refine(isValidCalendarDate, 'from must be a valid YYYY-MM-DD date'),
    to: z.string().trim().refine(isValidCalendarDate, 'to must be a valid YYYY-MM-DD date'),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.ids.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ids'],
        message: 'At least 1 service id is required',
      });
    } else if (data.ids.length > 50) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ids'],
        message: 'At most 50 service ids may be queried at once',
      });
    } else {
      const invalid = data.ids.find((id) => !UUID_REGEX.test(id));
      if (invalid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ids'],
          message: `Invalid service UUID: ${invalid}`,
        });
      }
    }

    const fromMs = Date.parse(`${data.from}T00:00:00.000Z`);
    const toMs = Date.parse(`${data.to}T00:00:00.000Z`);
    if (toMs < fromMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: 'to date must be on or after from date',
      });
      return;
    }

    const daySpan = Math.floor((toMs - fromMs) / (24 * 60 * 60 * 1000)) + 1;
    if (daySpan > 60) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: 'Date range cannot exceed 60 days',
      });
    }
  });
