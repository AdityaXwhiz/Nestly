import { z } from 'zod';

export const reviewIdParamSchema = z.object({
  id: z.string().uuid('Invalid review ID format'),
});

export const resourceIdParamSchema = z.object({
  id: z.string().uuid('Invalid listing ID format'),
});

export const createReviewSchema = z.object({
  order_item_id: z.string().uuid('Invalid order item ID format'),
  rating: z
    .number()
    .int('Rating must be an integer')
    .min(1, 'Rating must be between 1 and 5')
    .max(5, 'Rating must be between 1 and 5'),
  comment: z.string().max(1000, 'Comment must be 1000 characters or fewer').optional(),
});

export const updateReviewSchema = z
  .object({
    rating: z
      .number()
      .int('Rating must be an integer')
      .min(1, 'Rating must be between 1 and 5')
      .max(5, 'Rating must be between 1 and 5')
      .optional(),
    comment: z.string().max(1000, 'Comment must be 1000 characters or fewer').optional(),
  })
  .strict()
  .refine((data) => data.rating !== undefined || data.comment !== undefined, {
    message: 'Provide at least rating or comment to update',
  });

export const deleteReviewBodySchema = z.object({
  reason: z.string().trim().min(3, 'Reason must be at least 3 characters').max(500).optional(),
});

export const listReviewsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
