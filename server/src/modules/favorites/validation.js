import { z } from 'zod';

const resourceTypeSchema = z.preprocess(
  (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
  z.enum(['PROPERTY', 'SERVICE']),
);

export const favoriteMutationBodySchema = z
  .object({
    resource_type: resourceTypeSchema,
    resource_id: z.string().uuid('Invalid resource_id format'),
  })
  .strict();

export const favoriteDeleteParamsSchema = z
  .object({
    resourceType: resourceTypeSchema,
    resourceId: z.string().uuid('Invalid resourceId format'),
  })
  .strict();

export const favoriteDeleteQuerySchema = z
  .object({
    resource_type: resourceTypeSchema.optional(),
    resource_id: z.string().uuid('Invalid resource_id format').optional(),
  })
  .strict();

export const listFavoritesQuerySchema = z
  .object({
    resource_type: resourceTypeSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
