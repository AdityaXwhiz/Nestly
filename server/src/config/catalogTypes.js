import { z } from 'zod';

/**
 * Canonical property types across API validation, search facets, and UI category chips.
 */
export const PROPERTY_TYPES = Object.freeze([
  'villa',
  'farmhouse',
  'banquet_hall',
  'rooftop',
  'beachfront',
  'heritage',
  'garden',
  'resort',
  'studio',
  'loft',
]);

export function normalizePropertyType(value) {
  if (typeof value !== 'string') return value;
  return value.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export const propertyTypeSchema = z.preprocess(
  (val) => (typeof val === 'string' ? normalizePropertyType(val) : val),
  z.enum(PROPERTY_TYPES, {
    error: `Property type must be one of: ${PROPERTY_TYPES.join(', ')}`,
  }),
);

/**
 * Canonical extended service categories for F0+ marketplace.
 */
export const SERVICE_CATEGORIES = Object.freeze([
  'catering',
  'decoration',
  'cake',
  'photography',
  'videography',
  'music_and_dj',
  'live_entertainment',
  'makeup_and_mehendi',
  'lighting_and_sound',
  'rentals',
  'transport',
  'other',
]);

/**
 * DB / validation accepted categories including legacy 'music' so pre-F0 records & tests stay compatible.
 */
export const SERVICE_CATEGORY_DB_VALUES = Object.freeze([
  ...SERVICE_CATEGORIES,
  'music',
]);

export function normalizeServiceCategory(value) {
  if (typeof value !== 'string') return value;
  return value
    .trim()
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_');
}

export const serviceCategorySchema = z.preprocess(
  (val) => (typeof val === 'string' ? normalizeServiceCategory(val) : val),
  z.enum(SERVICE_CATEGORY_DB_VALUES, {
    error: `Service category must be one of: ${SERVICE_CATEGORIES.join(', ')}`,
  }),
);

/**
 * Standardized INR minor-unit (paise) price buckets for discovery facets.
 */
export const PROPERTY_PRICE_BUCKETS_INR = Object.freeze([
  { key: 'under_25k', label: 'Under ₹25,000', min_minor: 0, max_minor: 2500000 },
  { key: '25k_to_75k', label: '₹25,000 – ₹75,000', min_minor: 2500000, max_minor: 7500000 },
  { key: '75k_to_150k', label: '₹75,000 – ₹1,50,000', min_minor: 7500000, max_minor: 15000000 },
  { key: 'over_150k', label: '₹1,50,000+', min_minor: 15000000, max_minor: null },
]);

export const SERVICE_PRICE_BUCKETS_INR = Object.freeze([
  { key: 'under_10k', label: 'Under ₹10,000', min_minor: 0, max_minor: 1000000 },
  { key: '10k_to_30k', label: '₹10,000 – ₹30,000', min_minor: 1000000, max_minor: 3000000 },
  { key: '30k_to_75k', label: '₹30,000 – ₹75,000', min_minor: 3000000, max_minor: 7500000 },
  { key: 'over_75k', label: '₹75,000+', min_minor: 7500000, max_minor: null },
]);
