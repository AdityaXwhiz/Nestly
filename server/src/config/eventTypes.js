import { z } from 'zod';

/**
 * Canonical shared event-type taxonomy across events, packages, and property tags.
 */
export const EVENT_TYPES = Object.freeze([
  'wedding',
  'birthday',
  'corporate',
  'baby_shower',
  'reception',
  'anniversary',
  'other',
]);

export function normalizeEventType(value) {
  if (typeof value !== 'string') return value;
  return value.trim().toLowerCase().replace(/\s+/g, '_');
}

export const eventTypeSchema = z.preprocess(
  (val) => (typeof val === 'string' ? normalizeEventType(val) : val),
  z.enum(EVENT_TYPES, {
    error: `Event type must be one of: ${EVENT_TYPES.join(', ')}`,
  }),
);
