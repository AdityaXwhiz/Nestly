import { env } from '../../config/env.js';

export function getPropertiesIndexAlias(prefix = env.OPENSEARCH_INDEX_PREFIX) {
  return `${prefix}_properties`;
}

export function getServicesIndexAlias(prefix = env.OPENSEARCH_INDEX_PREFIX) {
  return `${prefix}_services`;
}

export function computeRatingAvg(ratingSum, ratingCount) {
  const count = Number(ratingCount || 0);
  if (count <= 0) return 0;
  return Number((Number(ratingSum || 0) / count).toFixed(4));
}

export function buildPropertySearchDoc(
  prop,
  { amenities = [], coverImageUrl = null, coverImageSrcset = null, imageUrls = [], imageMeta = [] } = {},
) {
  const hasCoords =
    prop.latitude !== null &&
    prop.latitude !== undefined &&
    prop.longitude !== null &&
    prop.longitude !== undefined;

  return {
    id: prop.id,
    host_id: prop.host_id,
    title: prop.title,
    description: prop.description,
    location: prop.location,
    city: prop.city || prop.location || '',
    state: prop.state || '',
    property_type: prop.property_type || 'villa',
    ...(hasCoords
      ? {
          latitude: Number(prop.latitude),
          longitude: Number(prop.longitude),
          coordinates: {
            lat: Number(prop.latitude),
            lon: Number(prop.longitude),
          },
        }
      : {
          latitude: null,
          longitude: null,
        }),
    highlights: Array.isArray(prop.highlights) ? prop.highlights : [],
    capacity: Number(prop.capacity),
    pricing_minor: Number(prop.pricing_minor),
    currency: prop.currency,
    status: prop.status,
    amenities,
    supported_event_types: Array.isArray(prop.supported_event_types) ? prop.supported_event_types : [],
    cover_image_url: coverImageUrl || (imageUrls[0] ?? null),
    cover_image_srcset: coverImageSrcset || (imageMeta[0]?.srcset ?? null),
    image_urls: imageUrls,
    image_meta: imageMeta,
    rating_sum: Number(prop.rating_sum || 0),
    rating_count: Number(prop.rating_count || 0),
    rating_avg: computeRatingAvg(prop.rating_sum, prop.rating_count),
    version: Number(prop.version || 1),
    created_at: prop.created_at,
    updated_at: prop.updated_at,
  };
}

export function buildServiceSearchDoc(
  svc,
  {
    coverImageUrl = null,
    coverImageSrcset = null,
    imageUrls = [],
    imageMeta = [],
    providerBusinessName = null,
    providerAvatarUrl = null,
  } = {},
) {
  return {
    id: svc.id,
    provider_id: svc.provider_id,
    provider_business_name: providerBusinessName || svc.provider_business_name || null,
    provider_avatar_url: providerAvatarUrl ?? svc.provider_avatar_url ?? null,
    title: svc.title,
    description: svc.description,
    category: svc.category,
    kind: svc.kind,
    price_minor: Number(svc.price_minor),
    currency: svc.currency,
    duration_minutes: svc.duration_minutes ? Number(svc.duration_minutes) : null,
    capacity: svc.capacity ? Number(svc.capacity) : null,
    tags: Array.isArray(svc.tags) ? svc.tags : [],
    included_items: Array.isArray(svc.included_items) ? svc.included_items : [],
    cover_image_url: coverImageUrl || (imageUrls[0] ?? null),
    cover_image_srcset: coverImageSrcset || (imageMeta[0]?.srcset ?? null),
    image_urls: imageUrls,
    image_meta: imageMeta,
    status: svc.status,
    rating_sum: Number(svc.rating_sum || 0),
    rating_count: Number(svc.rating_count || 0),
    rating_avg: computeRatingAvg(svc.rating_sum, svc.rating_count),
    version: Number(svc.version || 1),
    created_at: svc.created_at,
    updated_at: svc.updated_at,
  };
}

export const propertiesIndexSettings = {
  settings: {
    number_of_shards: 1,
    number_of_replicas: 0,
    analysis: {
      normalizer: {
        lowercase_normalizer: {
          type: 'custom',
          filter: ['lowercase'],
        },
      },
    },
  },
  mappings: {
    properties: {
      id: { type: 'keyword' },
      host_id: { type: 'keyword' },
      title: {
        type: 'text',
        fields: {
          keyword: { type: 'keyword' },
        },
      },
      description: { type: 'text' },
      location: {
        type: 'keyword',
        normalizer: 'lowercase_normalizer',
      },
      city: {
        type: 'keyword',
        normalizer: 'lowercase_normalizer',
        fields: {
          raw: { type: 'keyword' },
          text: { type: 'text' },
        },
      },
      state: {
        type: 'keyword',
        normalizer: 'lowercase_normalizer',
        fields: {
          raw: { type: 'keyword' },
        },
      },
      property_type: { type: 'keyword' },
      latitude: { type: 'double' },
      longitude: { type: 'double' },
      coordinates: { type: 'geo_point' },
      highlights: { type: 'keyword' },
      capacity: { type: 'integer' },
      pricing_minor: { type: 'long' },
      currency: { type: 'keyword' },
      status: { type: 'keyword' },
      amenities: { type: 'keyword' },
      supported_event_types: { type: 'keyword' },
      cover_image_url: { type: 'keyword' },
      cover_image_srcset: { type: 'keyword', index: false },
      image_urls: { type: 'keyword', index: false },
      image_meta: { type: 'object', enabled: false },
      rating_sum: { type: 'long' },
      rating_count: { type: 'integer' },
      rating_avg: { type: 'float' },
      version: { type: 'long' },
      created_at: { type: 'date' },
      updated_at: { type: 'date' },
    },
  },
};

export const servicesIndexSettings = {
  settings: {
    number_of_shards: 1,
    number_of_replicas: 0,
  },
  mappings: {
    properties: {
      id: { type: 'keyword' },
      provider_id: { type: 'keyword' },
      provider_business_name: {
        type: 'text',
        fields: {
          keyword: { type: 'keyword' },
        },
      },
      provider_avatar_url: { type: 'keyword', index: false },
      title: {
        type: 'text',
        fields: {
          keyword: { type: 'keyword' },
        },
      },
      description: { type: 'text' },
      category: { type: 'keyword' },
      kind: { type: 'keyword' },
      price_minor: { type: 'long' },
      currency: { type: 'keyword' },
      duration_minutes: { type: 'integer' },
      capacity: { type: 'integer' },
      tags: { type: 'keyword' },
      included_items: { type: 'keyword' },
      cover_image_url: { type: 'keyword' },
      cover_image_srcset: { type: 'keyword', index: false },
      image_urls: { type: 'keyword', index: false },
      image_meta: { type: 'object', enabled: false },
      status: { type: 'keyword' },
      rating_sum: { type: 'long' },
      rating_count: { type: 'integer' },
      rating_avg: { type: 'float' },
      version: { type: 'long' },
      created_at: { type: 'date' },
      updated_at: { type: 'date' },
    },
  },
};
