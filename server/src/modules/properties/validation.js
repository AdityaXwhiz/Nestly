import { z } from 'zod';
import { eventTypeSchema } from '../../config/eventTypes.js';
import { propertyTypeSchema } from '../../config/catalogTypes.js';

const supportedEventTypesField = z
  .array(eventTypeSchema)
  .max(7)
  .transform((vals) => [...new Set(vals)])
  .optional();

const highlightsField = z
  .array(z.string().trim().min(1, 'Highlight cannot be empty').max(120))
  .max(12)
  .transform((vals) => [...new Set(vals)])
  .optional();

const venueSpaceSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    setting: z.enum(['indoor', 'outdoor', 'covered']).default('outdoor'),
    area_sqft: z.number().int().positive().max(500000).optional(),
    seated_capacity: z.number().int().positive().max(10000).optional(),
    standing_capacity: z.number().int().positive().max(20000).optional(),
    description: z.string().trim().min(5).max(500),
    photo_index: z.number().int().min(0).max(20).optional(),
    best_for: z.array(z.string().trim().min(1).max(60)).max(6).optional(),
  })
  .strict();

const timelineSlotSchema = z
  .object({
    time: z.string().trim().min(2).max(40),
    title: z.string().trim().min(2).max(120),
    detail: z.string().trim().min(4).max(300),
    space_name: z.string().trim().max(120).optional(),
  })
  .strict();

const landmarkSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    category: z.enum(['airport', 'transit', 'hotel', 'landmark']).default('landmark'),
    distance_km: z.number().nonnegative().max(500),
    drive_minutes: z.number().int().positive().max(600),
  })
  .strict();

const houseRulesSchema = z
  .object({
    music_curfew: z.string().trim().max(120).optional(),
    parking_slots: z.number().int().nonnegative().max(5000).optional(),
    backup_power: z.boolean().optional(),
    external_catering_allowed: z.boolean().optional(),
    alcohol_policy: z.string().trim().max(160).optional(),
    wheelchair_accessible: z.boolean().optional(),
    checkin_setup_window: z.string().trim().max(120).optional(),
    noise_notes: z.string().trim().max(240).optional(),
  })
  .strict();

export const venueExperienceSchema = z
  .object({
    tagline: z.string().trim().max(200).optional(),
    atmosphere_tags: z.array(z.string().trim().min(1).max(60)).max(8).optional(),
    spaces: z.array(venueSpaceSchema).max(8).optional(),
    event_timeline_sample: z.array(timelineSlotSchema).max(8).optional(),
    house_rules: houseRulesSchema.optional(),
    nearby_landmarks: z.array(landmarkSchema).max(8).optional(),
  })
  .strict()
  .optional();

export const propertyRecommendationsQuerySchema = z
  .object({
    event_type: eventTypeSchema.optional(),
  })
  .strict();

const stringListQueryField = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((val) => {
    if (!val) return undefined;
    const raw = Array.isArray(val) ? val : val.split(',');
    const normalized = raw.map((s) => s.trim().toLowerCase()).filter(Boolean);
    return normalized.length > 0 ? normalized : undefined;
  });

export function validateCoordinatesPair(data, ctx) {
  const hasLat = data.latitude !== undefined && data.latitude !== null;
  const hasLon = data.longitude !== undefined && data.longitude !== null;
  if (hasLat !== hasLon) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Both latitude and longitude must be provided together',
      path: [hasLat ? 'longitude' : 'latitude'],
    });
  }
}

export function applyGeoBoundingBoxValidation(data, ctx) {
  let { north, south, east, west } = data;
  if (data.bbox) {
    const parts = data.bbox.split(',').map((s) => Number(s.trim()));
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'bbox must be 4 comma-separated finite numbers: west,south,east,north',
        path: ['bbox'],
      });
      return;
    }
    west = parts[0];
    south = parts[1];
    east = parts[2];
    north = parts[3];
  }

  const bounds = [north, south, east, west];
  const presentCount = bounds.filter((v) => v !== undefined).length;
  if (presentCount > 0 && presentCount < 4) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Geo bounding box requires north, south, east, and west together',
      path: ['north'],
    });
    return;
  }

  if (presentCount === 4) {
    if (south < -90 || north > 90 || south > north) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid latitude bounding box (-90 <= south <= north <= 90)',
        path: ['south'],
      });
    }
    if (west < -180 || east > 180 || west > east) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid longitude bounding box (-180 <= west <= east <= 180)',
        path: ['west'],
      });
    }
    data.north = north;
    data.south = south;
    data.east = east;
    data.west = west;
  }
}

export const propertyIdParamSchema = z.object({
  id: z.string().uuid('Invalid property ID format'),
});

export const createPropertySchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, 'Title must be at least 3 characters')
      .max(200, 'Title cannot exceed 200 characters'),
    description: z
      .string()
      .trim()
      .min(10, 'Description must be at least 10 characters'),
    location: z
      .string()
      .trim()
      .min(2, 'Location must be at least 2 characters')
      .max(200, 'Location cannot exceed 200 characters')
      .optional(),
    city: z
      .string()
      .trim()
      .min(2, 'City must be at least 2 characters')
      .max(120, 'City cannot exceed 120 characters')
      .optional(),
    state: z
      .string()
      .trim()
      .max(120, 'State cannot exceed 120 characters')
      .optional()
      .default(''),
    property_type: propertyTypeSchema.default('villa'),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    highlights: highlightsField,
    capacity: z
      .number({ invalid_type_error: 'Capacity must be a number' })
      .int('Capacity must be an integer')
      .positive('Capacity must be greater than 0'),
    pricing_minor: z
      .number({ invalid_type_error: 'pricing_minor must be an integer' })
      .int('pricing_minor must be an integer')
      .nonnegative('pricing_minor cannot be negative'),
    currency: z
      .string()
      .length(3, 'Currency must be a 3-character code')
      .toUpperCase()
      .default('INR'),
    status: z
      .enum(['ACTIVE', 'INACTIVE'])
      .default('ACTIVE'),
    amenities: z
      .array(z.string().trim().min(1, 'Amenity name cannot be empty'))
      .optional(),
    supported_event_types: supportedEventTypesField,
    venue_experience: venueExperienceSchema,
  })
  .superRefine((data, ctx) => {
    if (!data.location && !data.city) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Either location or city is required',
        path: ['location'],
      });
    }
    validateCoordinatesPair(data, ctx);
  });

export const updatePropertySchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, 'Title must be at least 3 characters')
      .max(200, 'Title cannot exceed 200 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .min(10, 'Description must be at least 10 characters')
      .optional(),
    location: z
      .string()
      .trim()
      .min(2, 'Location must be at least 2 characters')
      .max(200, 'Location cannot exceed 200 characters')
      .optional(),
    city: z
      .string()
      .trim()
      .min(2, 'City must be at least 2 characters')
      .max(120, 'City cannot exceed 120 characters')
      .optional(),
    state: z
      .string()
      .trim()
      .max(120, 'State cannot exceed 120 characters')
      .optional(),
    property_type: propertyTypeSchema.optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    highlights: highlightsField,
    capacity: z
      .number()
      .int('Capacity must be an integer')
      .positive('Capacity must be greater than 0')
      .optional(),
    pricing_minor: z
      .number()
      .int('pricing_minor must be an integer')
      .nonnegative('pricing_minor cannot be negative')
      .optional(),
    currency: z
      .string()
      .length(3)
      .toUpperCase()
      .optional(),
    status: z
      .enum(['ACTIVE', 'INACTIVE', 'DRAFT', 'DELETED', 'SUSPENDED'])
      .optional(),
    amenities: z
      .array(z.string().trim().min(1, 'Amenity name cannot be empty'))
      .optional(),
    supported_event_types: supportedEventTypesField,
    venue_experience: venueExperienceSchema,
  })
  .superRefine((data, ctx) => {
    validateCoordinatesPair(data, ctx);
  });

export const listPropertiesQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(50, 'Pagination limit cannot exceed 50').default(20),
    page: z.coerce.number().int().min(1).default(1),
    location: z.string().trim().min(1).optional(),
    city: z.string().trim().min(1).optional(),
    property_type: stringListQueryField,
    min_capacity: z.coerce.number().int().positive().optional(),
    min_price: z.coerce.number().int().nonnegative().optional(),
    max_price: z.coerce.number().int().nonnegative().optional(),
    min_rating: z.coerce.number().min(1).max(5).optional(),
    event_type: eventTypeSchema.optional(),
    amenities: stringListQueryField,
    north: z.coerce.number().optional(),
    south: z.coerce.number().optional(),
    east: z.coerce.number().optional(),
    west: z.coerce.number().optional(),
    bbox: z.string().trim().optional(),
    sort: z
      .enum(['relevance', 'newest', 'rating', 'rating_desc', 'rating_asc', 'price_asc', 'price_desc'])
      .optional(),
  })
  .superRefine((data, ctx) => {
    applyGeoBoundingBoxValidation(data, ctx);
    if (
      data.property_type &&
      data.property_type.some((pt) => !['villa', 'farmhouse', 'banquet_hall', 'rooftop', 'beachfront', 'heritage', 'garden', 'resort', 'studio', 'loft'].includes(pt))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid property_type filter',
        path: ['property_type'],
      });
    }
  });

export const similarListingsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(12).default(6),
  })
  .strict();

export const imageUploadUrlSchema = z.object({
  content_type: z.enum(['image/jpeg', 'image/png', 'image/webp'], {
    errorMap: () => ({ message: 'content_type must be image/jpeg, image/png, or image/webp' }),
  }),
  size_bytes: z
    .number({ invalid_type_error: 'size_bytes must be a number' })
    .int('size_bytes must be an integer')
    .positive('size_bytes must be greater than 0')
    .max(5242880, 'size_bytes cannot exceed 5 MB (5242880 bytes)'),
});

export const imageIdParamSchema = z.object({
  id: z.string().uuid('Invalid property ID format'),
  imageId: z.string().uuid('Invalid image ID format'),
});

export const reorderPropertyImagesSchema = z
  .object({
    image_ids: z
      .array(z.string().uuid('Invalid image ID format'))
      .min(1, 'image_ids must contain at least 1 image ID')
      .max(10, 'image_ids cannot exceed 10 image IDs'),
  })
  .strict();

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDateStr(dateStr) {
  if (!DATE_ONLY_REGEX.test(dateStr)) return false;
  const parsed = new Date(`${dateStr}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dateStr;
}

export const propertyAvailabilityCheckSchema = z
  .object({
    ids: z
      .array(z.string().uuid('Invalid property ID format'))
      .min(1, 'Provide at least 1 property ID')
      .max(50, 'At most 50 property IDs may be checked at once')
      .transform((arr) => [...new Set(arr)]),
    from: z.string().trim().refine(isValidCalendarDateStr, 'from must be a valid YYYY-MM-DD date'),
    to: z.string().trim().refine(isValidCalendarDateStr, 'to must be a valid YYYY-MM-DD date'),
  })
  .strict()
  .superRefine((data, ctx) => {
    const fromMs = Date.parse(`${data.from}T00:00:00.000Z`);
    const toMs = Date.parse(`${data.to}T00:00:00.000Z`);

    // Allow up to 12 hours behind UTC midnight for western timezones on "today", reject clearly past dates
    const todayFloorMs = Date.now() - 36 * 60 * 60 * 1000;
    const utcYesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    if (data.from < utcYesterday || fromMs < todayFloorMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['from'],
        message: 'Start date cannot be in the past',
      });
    }

    if (toMs <= fromMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: 'End date must be after start date',
      });
      return;
    }

    const diffDays = Math.round((toMs - fromMs) / (24 * 60 * 60 * 1000));
    if (diffDays > 90) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: 'Date window cannot exceed 90 days',
      });
    }
  });
