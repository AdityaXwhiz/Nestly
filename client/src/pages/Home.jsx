import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Sparkles,
  Package,
  Waves,
  ArrowRight,
  Building2,
  CheckCircle2,
} from 'lucide-react';
import { discoverApi } from '../api/discover.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { SearchBar } from '../components/search/SearchBar.jsx';
import { Carousel } from '../components/common/Carousel.jsx';
import { VenueCard } from '../components/common/VenueCard.jsx';
import { ResponsiveImage } from '../components/common/ResponsiveImage.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import { formatMoney } from '../utils/money.js';
import { SERVICE_CATEGORIES, formatSlugLabel } from '../utils/catalog.js';
import './Home.css';

export function Home() {
  useDocumentTitle('Venues & event services in one booking');
  const location = useLocation();

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['discover', 'home'],
    queryFn: () => discoverApi.getHome(),
    staleTime: 60_000,
  });

  // Scroll smoothly to #packages when linked from header/footer
  useEffect(() => {
    if (location.hash === '#packages') {
      const el = document.getElementById('packages');
      if (el) el.scrollIntoView({ behavior: 'smooth' });
    }
  }, [location.hash, data]);

  // Change #9: only show cities with >= 3 venues
  const cities = (data?.cities || []).filter((c) => Number(c.count || 0) >= 3);
  const popularByCity = (data?.popular_by_city || []).filter(
    (s) => Array.isArray(s.venues) && s.venues.length >= 3,
  );
  const topRatedVenues = data?.top_rated_venues || [];
  const packages = data?.packages || [];

  // Map live service counts & cover thumbnails by canonical category (merge legacy 'music' into 'music_and_dj')
  const categoryStatsMap = new Map();
  for (const row of data?.service_categories || []) {
    const key = row.category === 'music' ? 'music_and_dj' : row.category;
    const prev = categoryStatsMap.get(key) || { count: 0, cover_image_url: null, cover_image_srcset: null };
    categoryStatsMap.set(key, {
      count: prev.count + Number(row.count || 0),
      cover_image_url: prev.cover_image_url || row.cover_image_url || null,
      cover_image_srcset: prev.cover_image_srcset || row.cover_image_srcset || null,
    });
  }

  return (
    <div className="home-page">
      {/* Hero with signature search bar */}
      <section className="home-hero">
        <div className="container home-hero-inner">
          <span className="home-usp-pill">
            <Sparkles size={14} aria-hidden="true" />
            One booking · Venue + Event Services
          </span>
          <h1 className="home-hero-title">
            Book the venue and everything for your event in one place
          </h1>
          <p className="home-hero-sub">
            Choose a villa, garden or banquet hall, then add verified catering, decor, photography
            and music to the same checkout.
          </p>

          <SearchBar showEventChips showAllSegmentsOnMobile />

          <div style={{ marginTop: '0.5rem', maxWidth: '100%' }}>
            <Link
              to="/plan"
              className="btn btn-saffron btn-sm"
              style={{ whiteSpace: 'normal', textAlign: 'center', maxWidth: '100%' }}
            >
              <Sparkles size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>Not sure where to start? Plan your event step by step</span>
              <ArrowRight size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
            </Link>
          </div>
        </div>
      </section>

      <div className="container home-sections">
        {isError && (
          <ErrorMessage
            message={error?.message || 'Could not load featured venues right now.'}
            onRetry={refetch}
          />
        )}

        {/* (a) Explore by city */}
        {isLoading ? (
          <section aria-label="Loading cities">
            <div className="home-skeleton-row">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} variant="cityTile" />
              ))}
            </div>
          </section>
        ) : cities.length > 0 ? (
          <Carousel
            title="Explore by city"
            subtitle="Hand-picked event spaces across India's top celebration destinations"
            label="cities"
            slideVariant="city"
          >
            {cities.map((city, idx) => (
              <div key={city.name} className="carousel-slide">
                <Link
                  to={`/properties?city=${encodeURIComponent(city.name)}`}
                  className="city-tile"
                >
                  <div className="city-tile-media">
                    <ResponsiveImage
                      src={city.cover_image_url}
                      srcSet={city.cover_image_srcset || null}
                      sizes="(max-width: 640px) 176px, 210px"
                      alt={`${city.name} event venues`}
                      width={210}
                      height={280}
                      loading={idx < 4 ? 'eager' : 'lazy'}
                      fetchPriority={idx < 2 ? 'high' : undefined}
                      className="city-tile-img"
                    />
                  </div>
                  <div>
                    <div className="city-tile-name">{city.name}</div>
                    <div className="city-tile-meta">
                      {city.count} venues
                      {Number.isSafeInteger(city.min_price_minor)
                        ? ` · from ${formatMoney(city.min_price_minor)} / day`
                        : ''}
                    </div>
                  </div>
                </Link>
              </div>
            ))}
          </Carousel>
        ) : null}

        {/* (b) Three promo cards */}
        <section aria-label="Featured collections">
          <div className="promo-grid">
            <Link to="/services" className="promo-card">
              <span className="promo-icon-box promo-icon-saffron" aria-hidden="true">
                <Sparkles size={22} />
              </span>
              <div>
                <h2 className="promo-title">Book the venue and services together</h2>
                <p className="promo-desc">
                  Pair catering, floral decor, photography and DJs directly with your dates in one
                  payment.
                </p>
              </div>
            </Link>

            <Link to="/#packages" className="promo-card">
              <span className="promo-icon-box promo-icon-coral" aria-hidden="true">
                <Package size={22} />
              </span>
              <div>
                <h2 className="promo-title">Wedding &amp; celebration packages</h2>
                <p className="promo-desc">
                  Ready-made service bundles for weddings, receptions, birthdays and corporate
                  offsites.
                </p>
              </div>
            </Link>

            <Link to="/properties?amenities=pool" className="promo-card">
              <span className="promo-icon-box promo-icon-teal" aria-hidden="true">
                <Waves size={22} />
              </span>
              <div>
                <h2 className="promo-title">Venues with a pool</h2>
                <p className="promo-desc">
                  Poolside villas, resorts and garden farmhouses ideal for weekend celebrations.
                </p>
              </div>
            </Link>
          </div>
        </section>

        {/* (c) Popular venues in <city> */}
        {isLoading ? (
          <section aria-label="Loading venues">
            <div className="home-skeleton-row">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} variant="card" />
              ))}
            </div>
          </section>
        ) : (
          popularByCity.map((section) => (
            <Carousel
              key={section.city}
              title={`Popular venues in ${section.city}`}
              titleHref={`/properties?city=${encodeURIComponent(section.city)}`}
              label={`venues in ${section.city}`}
              slideVariant="venue"
            >
              {section.venues.map((venue) => (
                <div key={venue.id} className="carousel-slide">
                  <VenueCard
                    venue={venue}
                    priceSuffix="for a day"
                    imageSizes="(max-width: 640px) 256px, 272px"
                  />
                </div>
              ))}
            </Carousel>
          ))
        )}

        {/* (d) Prominent saffron Event Services USP band */}
        <section className="services-band" aria-labelledby="home-services-heading">
          <div className="services-band-header">
            <div>
              <Badge variant="saffron-solid">Nestly USP · Add to any venue</Badge>
              <h2 id="home-services-heading" className="services-band-title">
                Event services you can book right alongside your venue
              </h2>
              <p className="services-band-sub">
                Skip juggling five vendors and separate transfers. Pick verified services and confirm
                your entire celebration in one order.
              </p>
            </div>
            <Link to="/services" className="btn btn-teal">
              <span>Explore all services</span>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>

          <div className="services-cat-grid">
            {SERVICE_CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              const stats = categoryStatsMap.get(cat.value);
              const count = stats?.count || 0;
              return (
                <Link
                  key={cat.value}
                  to={`/services?category=${encodeURIComponent(cat.value)}`}
                  className="service-cat-tile"
                >
                  <div className="service-cat-top">
                    <span className="service-cat-icon" aria-hidden="true">
                      <Icon size={20} />
                    </span>
                    {stats?.cover_image_url && (
                      <ResponsiveImage
                        src={stats.cover_image_url}
                        srcSet={stats.cover_image_srcset || null}
                        sizes="38px"
                        width={38}
                        height={38}
                        alt=""
                        className="service-cat-thumb"
                      />
                    )}
                  </div>
                  <div>
                    <div className="service-cat-name">{cat.label}</div>
                    <div className="service-cat-count">
                      {count > 0 ? `${count} ${count === 1 ? 'service' : 'services'}` : 'Browse category'}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>

        {/* (e) Curated packages row */}
        {packages.length > 0 && (
          <div id="packages">
            <Carousel
              title="Curated event packages"
              subtitle="Pre-bundled service combos you can attach to any venue in one click"
              label="packages"
              slideVariant="package"
            >
              {packages.map((pkg) => (
                <div key={pkg.id} className="carousel-slide">
                  <Link
                    to={`/properties?event_type=${encodeURIComponent(pkg.event_type || 'wedding')}`}
                    className="package-card"
                  >
                    <div className="package-card-media">
                      {pkg.cover_image_url && (
                        <ResponsiveImage
                          src={pkg.cover_image_url}
                          sizes="320px"
                          width={320}
                          height={200}
                          alt={pkg.name}
                          className="package-card-img"
                        />
                      )}
                    </div>
                    <div className="package-card-body">
                      <div className="package-card-badges">
                        <Badge variant="saffron">
                          {(pkg.services || []).length} services included
                        </Badge>
                        {pkg.event_type && (
                          <Badge variant="teal">{formatSlugLabel(pkg.event_type)}</Badge>
                        )}
                      </div>
                      <h3 className="package-card-title">{pkg.name}</h3>
                      {pkg.description && <p className="package-card-desc">{pkg.description}</p>}
                      <div className="package-card-footer">
                        <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-ink-muted)' }}>
                          Services bundle
                        </span>
                        <span style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)' }}>
                          {formatMoney(pkg.total_amount_minor)}
                        </span>
                      </div>
                    </div>
                  </Link>
                </div>
              ))}
            </Carousel>
          </div>
        )}

        {/* Top rated venues */}
        {topRatedVenues.length >= 3 && (
          <Carousel
            title="Top rated venues"
            subtitle="Highest reviewed spaces loved by hosts and guests"
            titleHref="/properties?sort=rating_desc"
            label="top rated venues"
            slideVariant="venue"
          >
            {topRatedVenues.map((venue) => (
              <div key={venue.id} className="carousel-slide">
                <VenueCard
                  venue={venue}
                  showServicesHint
                  priceSuffix="for a day"
                  imageSizes="(max-width: 640px) 256px, 272px"
                />
              </div>
            ))}
          </Carousel>
        )}

        {/* How it works */}
        <section className="how-section" aria-labelledby="how-it-works-heading">
          <h2 id="how-it-works-heading" className="how-section-title">
            How Nestly works
          </h2>
          <p className="how-section-sub">
            Three straightforward steps from inspiration to confirmed celebration.
          </p>
          <div className="how-steps">
            <div className="how-step">
              <span className="how-step-num">1</span>
              <h3 className="how-step-title">Pick your venue &amp; dates</h3>
              <p className="how-step-desc">
                Browse transparent per-day pricing, real capacity limits and instant availability
                across India.
              </p>
            </div>
            <div className="how-step">
              <span className="how-step-num">2</span>
              <h3 className="how-step-title">Add event services to your plan</h3>
              <p className="how-step-desc">
                Attach catering, decor, cakes, photography, DJs or curated packages directly to your
                event days.
              </p>
            </div>
            <div className="how-step">
              <span className="how-step-num">3</span>
              <h3 className="how-step-title">One checkout, one payment</h3>
              <p className="how-step-desc">
                Nestly reserves your venue and every chosen service atomically — one order, zero
                vendor headaches.
              </p>
            </div>
          </div>
        </section>

        {/* Become a host / provider CTA */}
        <section className="partner-cta-grid" aria-label="Partner with Nestly">
          <div className="partner-cta-card">
            <Badge variant="teal">For venue owners</Badge>
            <h2 className="partner-cta-title">List your venue on Nestly</h2>
            <p className="partner-cta-desc">
              Share your villa, farmhouse, garden or banquet hall with verified event planners and
              manage bookings from one calendar.
            </p>
            <Link to="/register?role=HOST" className="btn btn-teal">
              <Building2 size={16} aria-hidden="true" />
              <span>Become a host</span>
            </Link>
          </div>

          <div className="partner-cta-card partner-cta-card-services">
            <Badge variant="saffron-solid">For event professionals</Badge>
            <h2 className="partner-cta-title">Offer your event services</h2>
            <p className="partner-cta-desc">
              Get discovered directly inside venue bookings for catering, decor, photography,
              music, makeup and rentals.
            </p>
            <Link to="/register?role=PROVIDER" className="btn btn-primary">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>Join as a provider</span>
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
