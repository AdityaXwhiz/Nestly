import { openSearchClient } from '../../infrastructure/opensearch/client.js';
import {
  getPropertiesIndexAlias,
  getServicesIndexAlias,
  computeRatingAvg,
} from '../../infrastructure/opensearch/mappings.js';
import {
  PROPERTY_PRICE_BUCKETS_INR,
  SERVICE_PRICE_BUCKETS_INR,
} from '../../config/catalogTypes.js';
import { expandCategoryFilter } from '../services/repository.js';
import { propertiesService } from '../properties/service.js';
import { servicesService } from '../services/service.js';
import { remember, generateSearchCacheKey } from '../../infrastructure/redis/cache.js';
import { searchDegradedTotal } from '../../infrastructure/metrics/index.js';
import { logger } from '../../middleware/requestLogger.js';
import { env } from '../../config/env.js';

function resolveOpenSearchSort(sortParam, hasQuery, priceField) {
  switch (sortParam) {
    case 'rating':
    case 'rating_desc':
      return [
        { rating_avg: { order: 'desc', unmapped_type: 'float' } },
        { rating_count: { order: 'desc', unmapped_type: 'integer' } },
        { created_at: { order: 'desc' } },
        { id: { order: 'desc' } },
      ];
    case 'rating_asc':
      return [
        { rating_avg: { order: 'asc', unmapped_type: 'float' } },
        { rating_count: { order: 'asc', unmapped_type: 'integer' } },
        { created_at: { order: 'desc' } },
        { id: { order: 'desc' } },
      ];
    case 'price_asc':
      return [{ [priceField]: { order: 'asc' } }, { created_at: { order: 'desc' } }, { id: { order: 'desc' } }];
    case 'price_desc':
      return [{ [priceField]: { order: 'desc' } }, { created_at: { order: 'desc' } }, { id: { order: 'desc' } }];
    case 'newest':
      return [{ created_at: { order: 'desc' } }, { id: { order: 'desc' } }];
    default:
      return hasQuery
        ? [{ _score: { order: 'desc' } }, { id: { order: 'asc' } }]
        : [{ created_at: { order: 'desc' } }, { id: { order: 'desc' } }];
  }
}

function buildRangeAggConfig(buckets) {
  return {
    keyed: true,
    ranges: buckets.map((b) => ({
      key: b.key,
      ...(b.min_minor > 0 ? { from: b.min_minor } : {}),
      ...(b.max_minor !== null ? { to: b.max_minor } : {}),
    })),
  };
}

function mapPropertyAggregations(aggs = {}) {
  const typeBuckets = aggs.property_types?.buckets || [];
  const cityBuckets = aggs.cities?.buckets || [];
  const amenityBuckets = aggs.amenities?.buckets || [];
  const priceBucketsObj = aggs.price_buckets?.buckets || {};

  return {
    property_types: typeBuckets.map((b) => ({ value: b.key, count: Number(b.doc_count || 0) })),
    cities: cityBuckets.map((b) => ({ value: b.key, count: Number(b.doc_count || 0) })),
    amenities: amenityBuckets.map((b) => ({ value: b.key, count: Number(b.doc_count || 0) })),
    price_buckets: PROPERTY_PRICE_BUCKETS_INR.map((b) => ({
      ...b,
      count: Number(priceBucketsObj[b.key]?.doc_count || 0),
    })),
  };
}

function mapServiceAggregations(aggs = {}) {
  const categoryBuckets = aggs.categories?.buckets || [];
  const kindBuckets = aggs.kinds?.buckets || [];
  const priceBucketsObj = aggs.price_buckets?.buckets || {};

  return {
    categories: categoryBuckets.map((b) => ({ value: b.key, count: Number(b.doc_count || 0) })),
    kinds: kindBuckets.map((b) => ({ value: b.key, count: Number(b.doc_count || 0) })),
    price_buckets: SERVICE_PRICE_BUCKETS_INR.map((b) => ({
      ...b,
      count: Number(priceBucketsObj[b.key]?.doc_count || 0),
    })),
  };
}

export function formatPublicProperty(p) {
  const ratingSum = Number(p.rating_sum || 0);
  const ratingCount = Number(p.rating_count || 0);
  const imageUrls = Array.isArray(p.image_urls)
    ? p.image_urls
    : Array.isArray(p.images)
      ? p.images.map((i) => i.url)
      : [];
  const images = Array.isArray(p.images)
    ? p.images.map((i, idx) => ({
        url: i.url,
        srcset: i.srcset || null,
        width: i.width || 960,
        height: i.height || 640,
        sort_order: i.sort_order ?? idx,
        is_cover: Boolean(i.is_cover ?? idx === 0),
      }))
    : Array.isArray(p.image_meta) && p.image_meta.length > 0
      ? p.image_meta.map((i, idx) => ({
          url: i.url,
          srcset: i.srcset || null,
          width: i.width || 960,
          height: i.height || 640,
          sort_order: idx,
          is_cover: Boolean(i.is_cover ?? idx === 0),
        }))
      : imageUrls.map((url, idx) => ({
          url,
          srcset: null,
          width: 960,
          height: 640,
          sort_order: idx,
          is_cover: idx === 0,
        }));
  const coverImg = images.find((i) => i.is_cover) || images[0] || null;
  return {
    id: p.id,
    host_id: p.host_id,
    title: p.title,
    description: p.description,
    location: p.location,
    city: p.city || p.location || '',
    state: p.state || '',
    property_type: p.property_type || 'villa',
    latitude: p.latitude !== null && p.latitude !== undefined ? Number(p.latitude) : null,
    longitude: p.longitude !== null && p.longitude !== undefined ? Number(p.longitude) : null,
    highlights: Array.isArray(p.highlights) ? p.highlights : [],
    capacity: Number(p.capacity),
    pricing_minor: Number(p.pricing_minor),
    currency: p.currency,
    amenities: p.amenities || [],
    supported_event_types: p.supported_event_types || [],
    images,
    image_urls: imageUrls,
    cover_image_url:
      p.cover_image_url !== undefined
        ? p.cover_image_url
        : coverImg?.url || null,
    cover_image_srcset:
      p.cover_image_srcset !== undefined
        ? p.cover_image_srcset
        : coverImg?.srcset || null,
    rating_sum: ratingSum,
    rating_count: ratingCount,
    rating_avg:
      p.rating_avg !== undefined ? Number(p.rating_avg) : computeRatingAvg(ratingSum, ratingCount),
    created_at: p.created_at,
    updated_at: p.updated_at,
  };
}

export function formatPublicService(s) {
  const ratingSum = Number(s.rating_sum || 0);
  const ratingCount = Number(s.rating_count || 0);
  const imageUrls = Array.isArray(s.image_urls)
    ? s.image_urls
    : Array.isArray(s.images)
      ? s.images.map((i) => i.url)
      : [];
  const images = Array.isArray(s.images)
    ? s.images.map((i, idx) => ({
        url: i.url,
        srcset: i.srcset || null,
        width: i.width || 960,
        height: i.height || 640,
        sort_order: i.sort_order ?? idx,
        is_cover: Boolean(i.is_cover ?? idx === 0),
      }))
    : Array.isArray(s.image_meta) && s.image_meta.length > 0
      ? s.image_meta.map((i, idx) => ({
          url: i.url,
          srcset: i.srcset || null,
          width: i.width || 960,
          height: i.height || 640,
          sort_order: idx,
          is_cover: Boolean(i.is_cover ?? idx === 0),
        }))
      : imageUrls.map((url, idx) => ({
          url,
          srcset: null,
          width: 960,
          height: 640,
          sort_order: idx,
          is_cover: idx === 0,
        }));
  const coverImg = images.find((i) => i.is_cover) || images[0] || null;
  return {
    id: s.id,
    provider_id: s.provider_id,
    provider_business_name: s.provider_business_name || null,
    provider_avatar_url: s.provider_avatar_url || null,
    title: s.title,
    description: s.description,
    category: s.category,
    kind: s.kind,
    price_minor: Number(s.price_minor),
    currency: s.currency,
    duration_minutes: s.duration_minutes ? Number(s.duration_minutes) : null,
    capacity: s.capacity ? Number(s.capacity) : null,
    tags: Array.isArray(s.tags) ? s.tags : [],
    included_items: Array.isArray(s.included_items) ? s.included_items : [],
    images,
    image_urls: imageUrls,
    cover_image_url:
      s.cover_image_url !== undefined
        ? s.cover_image_url
        : coverImg?.url || null,
    cover_image_srcset:
      s.cover_image_srcset !== undefined
        ? s.cover_image_srcset
        : coverImg?.srcset || null,
    rating_sum: ratingSum,
    rating_count: ratingCount,
    rating_avg:
      s.rating_avg !== undefined ? Number(s.rating_avg) : computeRatingAvg(ratingSum, ratingCount),
    created_at: s.created_at,
    updated_at: s.updated_at,
  };
}

export const searchService = {
  async searchProperties(
    query = {},
    { client = openSearchClient, indexPrefix = env.OPENSEARCH_INDEX_PREFIX } = {},
  ) {
    if (!client) {
      return searchService.executePostgresPropertiesFallback(query);
    }

    const cacheKey = generateSearchCacheKey('search:properties', query);

    try {
      return await remember(
        cacheKey,
        15,
        async () => {
          return searchService.executeOpenSearchProperties(query, { client, indexPrefix });
        },
        { jitterSec: 5 },
      );
    } catch (err) {
      logger.warn({ err: err.message }, 'OpenSearch property search failed; falling back to PostgreSQL');
      return searchService.executePostgresPropertiesFallback(query);
    }
  },

  async executeOpenSearchProperties(
    query = {},
    { client = openSearchClient, indexPrefix = env.OPENSEARCH_INDEX_PREFIX } = {},
  ) {
    const propertiesAlias = getPropertiesIndexAlias(indexPrefix);
    const must = [];
    const filter = [{ term: { status: 'ACTIVE' } }];

    if (query.q) {
      must.push({
        multi_match: {
          query: query.q,
          fields: ['title^3', 'title.keyword^2', 'city.text^2', 'location^2', 'description'],
          fuzziness: 'AUTO',
        },
      });
    }

    const cityOrLoc = query.city || query.location;
    if (cityOrLoc) {
      const normalized = cityOrLoc.trim().toLowerCase();
      filter.push({
        bool: {
          should: [
            { prefix: { location: normalized } },
            { prefix: { city: normalized } },
          ],
          minimum_should_match: 1,
        },
      });
    }

    if (query.property_type && query.property_type.length > 0) {
      filter.push({
        terms: { property_type: query.property_type },
      });
    }

    if (query.min_capacity !== undefined) {
      filter.push({
        range: { capacity: { gte: Number(query.min_capacity) } },
      });
    }

    if (query.min_price !== undefined || query.max_price !== undefined) {
      filter.push({
        range: {
          pricing_minor: {
            ...(query.min_price !== undefined ? { gte: Number(query.min_price) } : {}),
            ...(query.max_price !== undefined ? { lte: Number(query.max_price) } : {}),
          },
        },
      });
    }

    if (query.min_rating !== undefined) {
      filter.push({
        range: { rating_avg: { gte: Number(query.min_rating) } },
      });
    }

    if (query.amenities && query.amenities.length > 0) {
      for (const amenity of query.amenities) {
        filter.push({
          term: { amenities: amenity.trim().toLowerCase() },
        });
      }
    }

    if (query.event_type) {
      filter.push({
        term: { supported_event_types: query.event_type },
      });
    }

    if (
      query.north !== undefined &&
      query.south !== undefined &&
      query.east !== undefined &&
      query.west !== undefined
    ) {
      filter.push({
        geo_bounding_box: {
          coordinates: {
            top_left: { lat: Number(query.north), lon: Number(query.west) },
            bottom_right: { lat: Number(query.south), lon: Number(query.east) },
          },
        },
      });
    }

    const page = Number(query.page || 1);
    const limit = Math.min(Number(query.limit || 20), 50);
    const from = (page - 1) * limit;

    const sort = resolveOpenSearchSort(query.sort, Boolean(query.q), 'pricing_minor');

    const response = await client.search({
      index: propertiesAlias,
      body: {
        query: {
          bool: {
            must: must.length > 0 ? must : [{ match_all: {} }],
            filter,
          },
        },
        sort,
        from,
        size: limit,
        aggs: {
          property_types: { terms: { field: 'property_type', size: 20 } },
          cities: { terms: { field: 'city.raw', size: 20 } },
          amenities: { terms: { field: 'amenities', size: 25 } },
          price_buckets: { range: { field: 'pricing_minor', ...buildRangeAggConfig(PROPERTY_PRICE_BUCKETS_INR) } },
        },
      },
    });

    const body = response.body || response;
    const hits = body.hits;
    const total = typeof hits.total === 'object' ? hits.total.value : hits.total;
    const properties = hits.hits.map((h) => formatPublicProperty(h._source));
    const facets = mapPropertyAggregations(body.aggregations);

    return {
      indicative: true,
      degraded: false,
      properties,
      facets,
      pagination: {
        page,
        limit,
        total,
        has_more: from + properties.length < total,
      },
    };
  },

  async executePostgresPropertiesFallback(query = {}) {
    searchDegradedTotal.inc({ target: 'properties' });
    const result = await propertiesService.listProperties(query, {
      bypassCache: true,
      includeFacets: true,
    });
    return {
      indicative: true,
      degraded: true,
      properties: result.properties.map(formatPublicProperty),
      facets: result.facets,
      pagination: result.pagination,
    };
  },

  async searchServices(
    query = {},
    { client = openSearchClient, indexPrefix = env.OPENSEARCH_INDEX_PREFIX } = {},
  ) {
    if (!client) {
      return searchService.executePostgresServicesFallback(query);
    }

    const cacheKey = generateSearchCacheKey('search:services', query);

    try {
      return await remember(
        cacheKey,
        15,
        async () => {
          return searchService.executeOpenSearchServices(query, { client, indexPrefix });
        },
        { jitterSec: 5 },
      );
    } catch (err) {
      logger.warn({ err: err.message }, 'OpenSearch service search failed; falling back to PostgreSQL');
      return searchService.executePostgresServicesFallback(query);
    }
  },

  async executeOpenSearchServices(
    query = {},
    { client = openSearchClient, indexPrefix = env.OPENSEARCH_INDEX_PREFIX } = {},
  ) {
    const servicesAlias = getServicesIndexAlias(indexPrefix);
    const must = [];
    const filter = [{ term: { status: 'ACTIVE' } }];

    if (query.q) {
      must.push({
        multi_match: {
          query: query.q,
          fields: ['title^3', 'title.keyword^2', 'provider_business_name^2', 'description'],
          fuzziness: 'AUTO',
        },
      });
    }

    if (query.category) {
      filter.push({
        terms: { category: expandCategoryFilter(query.category.trim()) },
      });
    }

    if (query.kind) {
      filter.push({ term: { kind: query.kind } });
    }

    if (query.tag) {
      filter.push({ term: { tags: query.tag.trim().toLowerCase() } });
    }

    if (query.min_price !== undefined || query.max_price !== undefined) {
      filter.push({
        range: {
          price_minor: {
            ...(query.min_price !== undefined ? { gte: Number(query.min_price) } : {}),
            ...(query.max_price !== undefined ? { lte: Number(query.max_price) } : {}),
          },
        },
      });
    }

    if (query.min_rating !== undefined) {
      filter.push({
        range: { rating_avg: { gte: Number(query.min_rating) } },
      });
    }

    const page = Number(query.page || 1);
    const limit = Math.min(Number(query.limit || 20), 50);
    const from = (page - 1) * limit;

    const sort = resolveOpenSearchSort(query.sort, Boolean(query.q), 'price_minor');

    const response = await client.search({
      index: servicesAlias,
      body: {
        query: {
          bool: {
            must: must.length > 0 ? must : [{ match_all: {} }],
            filter,
          },
        },
        sort,
        from,
        size: limit,
        aggs: {
          categories: { terms: { field: 'category', size: 20 } },
          kinds: { terms: { field: 'kind', size: 5 } },
          price_buckets: { range: { field: 'price_minor', ...buildRangeAggConfig(SERVICE_PRICE_BUCKETS_INR) } },
        },
      },
    });

    const body = response.body || response;
    const hits = body.hits;
    const total = typeof hits.total === 'object' ? hits.total.value : hits.total;
    const services = hits.hits.map((h) => formatPublicService(h._source));
    const facets = mapServiceAggregations(body.aggregations);

    return {
      indicative: true,
      degraded: false,
      services,
      facets,
      pagination: {
        page,
        limit,
        total,
        has_more: from + services.length < total,
      },
    };
  },

  async executePostgresServicesFallback(query = {}) {
    searchDegradedTotal.inc({ target: 'services' });
    const result = await servicesService.listServices(query, {
      bypassCache: true,
      includeFacets: true,
    });
    return {
      indicative: true,
      degraded: true,
      services: result.services.map(formatPublicService),
      facets: result.facets,
      pagination: result.pagination,
    };
  },

  async suggest(
    { q = '', limit = 8 } = {},
    { client = openSearchClient, indexPrefix = env.OPENSEARCH_INDEX_PREFIX } = {},
  ) {
    const trimmed = String(q || '').trim();

    const loadCityCoverMap = async () => {
      const summaries = await propertiesService.getActiveCitiesSummary({ limit: 50 });
      const map = new Map();
      for (const c of summaries) {
        map.set(c.name.toLowerCase(), c);
      }
      return { summaries, map };
    };

    if (!trimmed) {
      const { summaries } = await loadCityCoverMap();
      return {
        q: '',
        degraded: false,
        cities: summaries.slice(0, limit).map((c) => ({
          city: c.name,
          state: c.state || '',
          count: c.count,
          min_price_minor: c.min_price_minor,
          currency: c.currency || 'INR',
          cover_image_url: c.cover_image_url || null,
          cover_image_srcset: c.cover_image_srcset || null,
        })),
        properties: [],
        services: [],
      };
    }

    const pgFallback = async () => {
      const [propRes, svcRes, { map: cityCoverMap }] = await Promise.all([
        propertiesService.suggestActive(trimmed, { limit }),
        servicesService.suggestActive(trimmed, { limit: Math.min(limit, 6) }),
        loadCityCoverMap(),
      ]);
      return {
        q: trimmed,
        degraded: Boolean(client),
        cities: (propRes.cities || []).map((c) => {
          const meta = cityCoverMap.get(String(c.city || '').toLowerCase());
          return {
            ...c,
            cover_image_url: meta?.cover_image_url || null,
            cover_image_srcset: meta?.cover_image_srcset || null,
          };
        }),
        properties: propRes.titles,
        services: svcRes,
      };
    };

    if (!client) {
      return pgFallback();
    }

    const cacheKey = generateSearchCacheKey('search:suggest', { q: trimmed.toLowerCase(), limit });
    try {
      return await remember(cacheKey, 30, async () => {
        const propertiesAlias = getPropertiesIndexAlias(indexPrefix);
        const servicesAlias = getServicesIndexAlias(indexPrefix);
        const lower = trimmed.toLowerCase();

        const [cityAndPropRes, svcRes, { map: cityCoverMap }] = await Promise.all([
          client.search({
            index: propertiesAlias,
            body: {
              size: limit,
              _source: ['id', 'title', 'city', 'property_type'],
              query: {
                bool: {
                  filter: [{ term: { status: 'ACTIVE' } }],
                  must: [
                    {
                      bool: {
                        should: [
                          { prefix: { city: lower } },
                          { match_phrase_prefix: { title: trimmed } },
                          { match: { title: { query: trimmed, fuzziness: 'AUTO' } } },
                        ],
                        minimum_should_match: 1,
                      },
                    },
                  ],
                },
              },
              aggs: {
                matching_cities: {
                  terms: { field: 'city.raw', size: limit },
                  aggs: {
                    state: { terms: { field: 'state.raw', size: 1 } },
                  },
                },
              },
            },
          }),
          client.search({
            index: servicesAlias,
            body: {
              size: Math.min(limit, 6),
              _source: ['id', 'title', 'category', 'kind'],
              query: {
                bool: {
                  filter: [{ term: { status: 'ACTIVE' } }],
                  must: [
                    {
                      bool: {
                        should: [
                          { match_phrase_prefix: { title: trimmed } },
                          { match: { title: { query: trimmed, fuzziness: 'AUTO' } } },
                        ],
                        minimum_should_match: 1,
                      },
                    },
                  ],
                },
              },
            },
          }),
          loadCityCoverMap(),
        ]);

        const propBody = cityAndPropRes.body || cityAndPropRes;
        const svcBody = svcRes.body || svcRes;
        const cityBuckets = propBody.aggregations?.matching_cities?.buckets || [];

        const cities = cityBuckets
          .filter((b) => String(b.key).toLowerCase().includes(lower))
          .map((b) => {
            const meta = cityCoverMap.get(String(b.key).toLowerCase());
            return {
              city: b.key,
              state: b.state?.buckets?.[0]?.key || meta?.state || '',
              count: Number(b.doc_count || 0),
              cover_image_url: meta?.cover_image_url || null,
              cover_image_srcset: meta?.cover_image_srcset || null,
            };
          });

        return {
          q: trimmed,
          degraded: false,
          cities,
          properties: (propBody.hits?.hits || []).map((h) => h._source),
          services: (svcBody.hits?.hits || []).map((h) => h._source),
        };
      }, { jitterSec: 5 });
    } catch (err) {
      logger.warn({ err: err.message }, 'OpenSearch suggest failed; falling back to PostgreSQL');
      return pgFallback();
    }
  },
};
