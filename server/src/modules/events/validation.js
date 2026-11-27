import { z } from 'zod';
import { eventTypeSchema } from '../../config/eventTypes.js';

export const eventIdParamSchema = z.object({
  id: z.string().uuid('Invalid event ID format'),
});

const duringRangeSchema = z
  .object({
    start: z
      .string()
      .datetime({ offset: true, message: 'start must be an ISO datetime string with timezone offset' }),
    end: z
      .string()
      .datetime({ offset: true, message: 'end must be an ISO datetime string with timezone offset' }),
  })
  .strict()
  .refine((d) => new Date(d.end).getTime() > new Date(d.start).getTime(), {
    path: ['end'],
    message: 'Event end date must be strictly after start date',
  })
  .refine(
    (d) => new Date(d.end).getTime() - new Date(d.start).getTime() <= 90 * 24 * 60 * 60 * 1000,
    {
      path: ['end'],
      message: 'Event duration cannot exceed 90 days',
    },
  );

export const createEventSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Event name must be at least 2 characters')
      .max(200, 'Event name cannot exceed 200 characters'),
    event_type: eventTypeSchema,
    during: duringRangeSchema,
    guest_count: z
      .number({ invalid_type_error: 'guest_count must be an integer' })
      .int('guest_count must be an integer')
      .positive('guest_count must be a positive integer')
      .max(100000, 'guest_count cannot exceed 100000'),
    notes: z.string().trim().max(2000, 'Notes cannot exceed 2000 characters').nullable().optional(),
    status: z.enum(['DRAFT', 'PLANNED']).default('PLANNED'),
  })
  .strict();

export const updateEventSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Event name must be at least 2 characters')
      .max(200, 'Event name cannot exceed 200 characters')
      .optional(),
    event_type: eventTypeSchema.optional(),
    during: duringRangeSchema.optional(),
    guest_count: z
      .number({ invalid_type_error: 'guest_count must be an integer' })
      .int('guest_count must be an integer')
      .positive('guest_count must be a positive integer')
      .max(100000, 'guest_count cannot exceed 100000')
      .optional(),
    notes: z.string().trim().max(2000, 'Notes cannot exceed 2000 characters').nullable().optional(),
    status: z.enum(['DRAFT', 'PLANNED', 'COMPLETED', 'CANCELLED']).optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'Provide at least one field to update',
  });

export const listEventsQuerySchema = z.object({
  event_type: eventTypeSchema.optional(),
  status: z.enum(['DRAFT', 'PLANNED', 'COMPLETED', 'CANCELLED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
