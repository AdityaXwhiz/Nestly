import { propertiesService } from '../properties/service.js';
import { servicesService } from '../services/service.js';
import { packagesService } from '../packages/service.js';
import { remember, del } from '../../infrastructure/redis/cache.js';

export const DISCOVER_HOME_CACHE_KEY = 'cache:discover:home';

function toPublicVenueCard(p) {
  const images = Array.isArray(p.images)
    ? p.images.slice(0, 6).map((img) => ({
        url: img.url,
        srcset: img.srcset || null,
        width: img.width || 960,
        height: img.height || 640,
        is_cover: Boolean(img.is_cover),
      }))
    : [];
  const imageUrls = Array.isArray(p.image_urls)
    ? p.image_urls.slice(0, 6)
    : images.map((img) => img.url).filter(Boolean);
  const coverImg = images.find((img) => img.is_cover) || images[0] || null;
  return {
    id: p.id,
    title: p.title,
    city: p.city || p.location || '',
    state: p.state || '',
    location: p.location || '',
    property_type: p.property_type || 'villa',
    capacity: Number(p.capacity),
    pricing_minor: Number(p.pricing_minor),
    currency: p.currency,
    cover_image_url: p.cover_image_url || coverImg?.url || imageUrls[0] || null,
    cover_image_srcset: p.cover_image_srcset || coverImg?.srcset || null,
    images,
    image_urls: imageUrls,
    highlights: Array.isArray(p.highlights) ? p.highlights : [],
    supported_event_types: Array.isArray(p.supported_event_types) ? p.supported_event_types : [],
    rating_avg: Number(p.rating_avg || 0),
    rating_count: Number(p.rating_count || 0),
  };
}

function toPublicPackageCard(pkg) {
  const services = (pkg.services || []).map((s) => ({
    service_id: s.service_id,
    title: s.title,
    category: s.category,
    kind: s.kind,
    quantity: Number(s.quantity || 1),
    price_minor: Number(s.price_minor || 0),
    currency: s.currency || 'INR',
  }));
  const totalMinor = services.reduce(
    (sum, s) => sum + Number(s.price_minor || 0) * Number(s.quantity || 1),
    0,
  );
  return {
    id: pkg.id,
    name: pkg.name,
    event_type: pkg.event_type,
    description: pkg.description,
    cover_image_url: pkg.cover_image_url || null,
    currency: services[0]?.currency || 'INR',
    total_amount_minor: totalMinor,
    services,
  };
}

export const discoverService = {
  /**
   * Public home discovery feed (GET /api/v1/discover/home).
   * Cached with Redis cache-aside (300s + jitter) and falls back directly to PostgreSQL
   * via domain services if Redis is unavailable. Strict public fields only.
   */
  async getHome({ bypassCache = false } = {}) {
    const fetchDirect = async () => {
      const [cities, featuredRes, topRatedRes, serviceCategories, packagesRes] =
        await Promise.all([
          propertiesService.getActiveCitiesSummary({ limit: 12 }),
          propertiesService.listProperties(
            { limit: 12, page: 1, sort: 'newest' },
            { bypassCache: true },
          ),
          propertiesService.listProperties(
            { limit: 12, page: 1, sort: 'rating_desc' },
            { bypassCache: true },
          ),
          servicesService.getActiveCategoriesSummary(),
          packagesService.listPublicPackages({ page: 1, limit: 12 }),
        ]);

      // Build "Popular venues in <city>" for the top 3 cities with at least 3 active venues (Change #9)
      const eligibleCities = cities.filter((c) => c.count >= 3).slice(0, 3);
      const popularByCity = await Promise.all(
        eligibleCities.map(async (cityInfo) => {
          const cityRes = await propertiesService.listProperties(
            { city: cityInfo.name, limit: 8, page: 1, sort: 'rating_desc' },
            { bypassCache: true },
          );
          return {
            city: cityInfo.name,
            state: cityInfo.state || '',
            count: cityInfo.count,
            venues: (cityRes.properties || []).map(toPublicVenueCard),
          };
        }),
      );

      return {
        cities,
        popular_by_city: popularByCity.filter((section) => section.venues.length >= 3),
        featured_venues: (featuredRes.properties || []).map(toPublicVenueCard),
        top_rated_venues: (topRatedRes.properties || []).map(toPublicVenueCard),
        service_categories: serviceCategories,
        packages: (packagesRes.packages || []).map(toPublicPackageCard),
      };
    };

    if (bypassCache) {
      return fetchDirect();
    }

    return remember(DISCOVER_HOME_CACHE_KEY, 300, fetchDirect, { jitterSec: 30 });
  },

  async invalidateHomeCache() {
    await del(DISCOVER_HOME_CACHE_KEY);
  },
};
