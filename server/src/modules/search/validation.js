import { z } from 'zod';
import { eventTypeSchema } from '../../config/eventTypes.js';
import {
  PROPERTY_TYPES,
  SERVICE_CATEGORY_DB_VALUES,
  normalizePropertyType,
  normalizeServiceCategory,
} from '../../config/catalogTypes.js';
import { applyGeoBoundingBoxValidation } from '../properties/validation.js';

const stringListField = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((val) => {
    if (!val) return undefined;
    const list = Array.isArray(val) ? val : val.split(',');
    const normalized = list.map((s) => s.trim().toLowerCase()).filter(Boolean);
    return normalized.length > 0 ? normalized : undefined;
  });

const propertiesBaseSchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    location: z.string().trim().max(100).optional(),
    city: z.string().trim().max(100).optional(),
    property_type: z
      .union([z.string(), z.array(z.string())])
      .optional()
      .transform((val) => {
        if (!val) return undefined;
        const raw = Array.isArray(val) ? val : val.split(',');
        const normalized = raw.map(normalizePropertyType).filter(Boolean);
        return normalized.length > 0 ? normalized : undefined;
      }),
    min_capacity: z.coerce.number().int().positive().optional(),
    min_price: z.coerce.number().int().nonnegative().optional(),
    max_price: z.coerce.number().int().positive().optional(),
    amenities: stringListField,
    min_rating: z.coerce.number().min(1).max(5).optional(),
    event_type: eventTypeSchema.optional(),
    north: z.coerce.number().optional(),
    south: z.coerce.number().optional(),
    east: z.coerce.number().optional(),
    west: z.coerce.number().optional(),
    bbox: z.string().trim().optional(),
    sort: z
      .enum(['relevance', 'newest', 'rating', 'rating_desc', 'rating_asc', 'price_asc', 'price_desc'])
      .optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    page: z.coerce.number().int().min(1).default(1),
  })
  .strict();

export const searchPropertiesQuerySchema = propertiesBaseSchema.superRefine((data, ctx) => {
  if (data.page * data.limit > 1000) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Deep paging beyond 1000 results is not supported',
      path: ['page'],
    });
  }
  applyGeoBoundingBoxValidation(data, ctx);
  if (
    data.property_type &&
    data.property_type.some((pt) => !PROPERTY_TYPES.includes(pt))
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Invalid property_type; expected one of: ${PROPERTY_TYPES.join(', ')}`,
      path: ['property_type'],
    });
  }
});

const servicesBaseSchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    category: z
      .preprocess(
        (val) => (typeof val === 'string' ? normalizeServiceCategory(val) : val),
        z.enum(SERVICE_CATEGORY_DB_VALUES).optional(),
      ),
    kind: z.enum(['exclusive', 'capacity']).optional(),
    tag: z.string().trim().min(1).max(50).transform((s) => s.toLowerCase()).optional(),
    min_price: z.coerce.number().int().nonnegative().optional(),
    max_price: z.coerce.number().int().positive().optional(),
    min_rating: z.coerce.number().min(1).max(5).optional(),
    sort: z
      .enum(['relevance', 'newest', 'rating', 'rating_desc', 'rating_asc', 'price_asc', 'price_desc'])
      .optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    page: z.coerce.number().int().min(1).default(1),
  })
  .strict();

export const searchServicesQuerySchema = servicesBaseSchema.refine(
  (data) => data.page * data.limit <= 1000,
  {
    message: 'Deep paging beyond 1000 results is not supported',
    path: ['page'],
  },
);

export const suggestQuerySchema = z
  .object({
    q: z.string().trim().max(100).default(''),
    limit: z.coerce.number().int().min(1).max(15).default(8),
  })
  .strict();
