import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Heart, Sparkles, ArrowRight } from 'lucide-react';
import { servicesApi } from '../api/services.js';
import { useFavorites } from '../context/FavoritesContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { ResponsiveImage } from '../components/common/ResponsiveImage.jsx';
import { Avatar } from '../components/common/Avatar.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Chip } from '../components/common/Chip.jsx';
import { Rating } from '../components/common/Rating.jsx';
import { Price } from '../components/common/Price.jsx';
import { Button } from '../components/common/Button.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import { SERVICE_CATEGORIES, getServiceCategoryMeta } from '../utils/catalog.js';
import './BrowseServices.css';

export function BrowseServices() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { isFavorite, toggleFavorite } = useFavorites();

  const category = searchParams.get('category') || '';
  const qParam = searchParams.get('q') || '';
  const kind = searchParams.get('kind') || '';
  const maxPriceParam = searchParams.get('max_price') || '';
  const minRating = searchParams.get('min_rating') || '';
  const sort = searchParams.get('sort') || '';
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const limit = 15;

  const [searchInput, setSearchInput] = useState(qParam);

  const catMeta = category ? getServiceCategoryMeta(category) : null;
  useDocumentTitle(catMeta ? `${catMeta.label} — Event Services` : 'Event Services');

  const queryPayload = useMemo(
    () => ({
      category: category || undefined,
      q: qParam || undefined,
      kind: kind || undefined,
      max_price: maxPriceParam ? Number(maxPriceParam) : undefined,
      min_rating: minRating ? Number(minRating) : undefined,
      sort: sort || 'rating_desc',
      page,
      limit,
    }),
    [category, qParam, kind, maxPriceParam, minRating, sort, page],
  );

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['search', 'services', queryPayload],
    queryFn: () => servicesApi.searchServices(queryPayload),
    keepPreviousData: true,
  });

  const services = data?.services || [];
  const total = Number(data?.pagination?.total ?? data?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const updateParam = (key, value) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, String(value));
    else next.delete(key);
    next.delete('page');
    setSearchParams(next);
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    updateParam('q', searchInput.trim());
  };

  return (
    <div className="services-page">
      {/* Saffron USP header */}
      <section className="services-hero">
        <div className="container">
          <div className="services-hero-top">
            <div>
              <Badge variant="saffron-solid">
                <Sparkles size={12} aria-hidden="true" />
                Nestly Event Services · Book with any venue
              </Badge>
              <h1 className="services-hero-title">
                {catMeta ? catMeta.label : 'Verified event services'}
              </h1>
              <p className="services-hero-sub">
                Catering, floral decoration, custom cakes, photography, DJs, lighting and rentals —
                pair any service directly with your venue dates in one single payment.
              </p>
            </div>
            <Link to="/properties" className="btn btn-teal">
              <span>Pick a venue first</span>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>

          <div className="services-cat-tabs" role="group" aria-label="Service categories">
            <Chip
              variant="saffron"
              selected={!category}
              onClick={() => updateParam('category', '')}
            >
              All services
            </Chip>
            {SERVICE_CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              return (
                <Chip
                  key={cat.value}
                  variant="saffron"
                  selected={category === cat.value}
                  onClick={() => updateParam('category', category === cat.value ? '' : cat.value)}
                >
                  <Icon size={15} aria-hidden="true" />
                  <span>{cat.label}</span>
                </Chip>
              );
            })}
          </div>
        </div>
      </section>

      {/* Filter bar */}
      <div className="services-filters-bar">
        <div className="container">
          <form className="services-filters-row" onSubmit={handleSearchSubmit}>
            <label htmlFor="services-search" className="sr-only">
              Search services
            </label>
            <input
              id="services-search"
              type="search"
              className="services-search-input"
              placeholder="Search catering, floral decor, photography, DJ…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />

            <label htmlFor="services-kind" className="sr-only">
              Booking type
            </label>
            <select
              id="services-kind"
              className="services-filter-select"
              value={kind}
              onChange={(e) => updateParam('kind', e.target.value)}
            >
              <option value="">All booking types</option>
              <option value="exclusive">Dedicated team (exclusive)</option>
              <option value="capacity">Multi-slot / per-unit</option>
            </select>

            <label htmlFor="services-price" className="sr-only">
              Max price
            </label>
            <select
              id="services-price"
              className="services-filter-select"
              value={maxPriceParam}
              onChange={(e) => updateParam('max_price', e.target.value)}
            >
              <option value="">Any price</option>
              <option value="1500000">Up to ₹15,000</option>
              <option value="3500000">Up to ₹35,000</option>
              <option value="7500000">Up to ₹75,000</option>
            </select>

            <label htmlFor="services-rating" className="sr-only">
              Minimum rating
            </label>
            <select
              id="services-rating"
              className="services-filter-select"
              value={minRating}
              onChange={(e) => updateParam('min_rating', e.target.value)}
            >
              <option value="">Any rating</option>
              <option value="4">4.0+</option>
              <option value="4.5">4.5+</option>
            </select>

            <label htmlFor="services-sort" className="sr-only">
              Sort services
            </label>
            <select
              id="services-sort"
              className="services-filter-select"
              value={sort}
              onChange={(e) => updateParam('sort', e.target.value)}
            >
              <option value="">Featured</option>
              <option value="rating_desc">Highest rated</option>
              <option value="price_asc">Price: low to high</option>
              <option value="price_desc">Price: high to low</option>
              <option value="newest">Newest</option>
            </select>

            <Button type="submit" variant="teal" className="btn-sm">
              Search
            </Button>

            {(category || qParam || kind || maxPriceParam || minRating) && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setSearchInput('');
                  setSearchParams(new URLSearchParams());
                }}
              >
                Clear
              </button>
            )}
          </form>
        </div>
      </div>

      {/* Results grid */}
      <div className="container services-content">
        <p style={{ margin: '0 0 1.25rem', fontSize: 'var(--font-size-sm)', color: 'var(--color-ink-muted)' }}>
          {isLoading ? 'Loading services…' : `${total} verified ${total === 1 ? 'service' : 'services'} available`}
        </p>

        {isError && (
          <ErrorMessage
            message={error?.message || 'Unable to load event services right now.'}
            onRetry={refetch}
          />
        )}

        {isLoading ? (
          <div className="services-grid">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} variant="card" />
            ))}
          </div>
        ) : services.length === 0 ? (
          <EmptyState
            title="No services match your filters"
            description="Try selecting another category or clearing your price filter."
            actionLabel="Show all services"
            onAction={() => {
              setSearchInput('');
              setSearchParams(new URLSearchParams());
            }}
          />
        ) : (
          <>
            <div className="services-grid">
              {services.map((svc, idx) => {
                const meta = getServiceCategoryMeta(svc.category);
                const fav = isFavorite('SERVICE', svc.id, svc.is_favorite);
                const coverImg = (svc.images && svc.images[0]) || null;
                return (
                  <article key={svc.id} className="service-card" data-testid="service-card">
                    <div className="service-card-media">
                      <Link to={`/services/${svc.id}`} style={{ display: 'block', width: '100%', height: '100%' }}>
                        <ResponsiveImage
                          src={svc.cover_image_url || coverImg?.url || null}
                          srcSet={svc.cover_image_srcset || coverImg?.srcset || null}
                          sizes="(max-width: 640px) 92vw, (max-width: 1024px) 46vw, 400px"
                          alt={svc.title}
                          width={480}
                          height={360}
                          loading={idx < 3 ? 'eager' : 'lazy'}
                          className="service-card-img"
                        />
                      </Link>

                      <div className="service-card-cat-badge">
                        <Badge variant="saffron-solid">{meta.label}</Badge>
                      </div>

                      <button
                        type="button"
                        className={`venue-card-fav-btn ${fav ? 'is-favorited' : ''}`}
                        onClick={() =>
                          toggleFavorite('SERVICE', svc.id, {
                            currentHint: svc.is_favorite,
                            label: svc.title,
                          })
                        }
                        aria-pressed={fav}
                        aria-label={
                          fav
                            ? `Remove ${svc.title} from favourites`
                            : `Save ${svc.title} to favourites`
                        }
                      >
                        <Heart size={18} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="service-card-body">
                      <div className="service-card-title-row">
                        <h2 className="service-card-title">
                          <Link to={`/services/${svc.id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
                            {svc.title}
                          </Link>
                        </h2>
                        <Rating avg={svc.rating_avg} count={svc.rating_count} showCount={false} />
                      </div>

                      <div className="service-card-provider">
                        <Avatar
                          src={svc.provider_avatar_url}
                          name={svc.provider_business_name || 'Nestly Provider'}
                          size="xs"
                        />
                        <span>{svc.provider_business_name || 'Verified Nestly provider'}</span>
                      </div>

                      {svc.description && <p className="service-card-desc">{svc.description}</p>}

                      {Array.isArray(svc.included_items) && svc.included_items.length > 0 && (
                        <div className="service-card-includes">
                          {svc.included_items.slice(0, 3).map((item) => (
                            <span key={item} className="service-include-tag">
                              {item}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="service-card-footer">
                        <Price
                          amountMinor={svc.price_minor}
                          prefix="From"
                          suffix={svc.kind === 'capacity' ? '/ slot' : '/ day'}
                        />
                        <Link to={`/services/${svc.id}`} className="btn btn-saffron btn-sm">
                          View details
                        </Link>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            {totalPages > 1 && (
              <nav className="results-pagination" aria-label="Services pagination">
                <Button
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => {
                    const next = new URLSearchParams(searchParams);
                    next.set('page', String(page - 1));
                    setSearchParams(next);
                  }}
                >
                  Previous
                </Button>
                <span style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-ink-muted)' }}>
                  Page {page} of {totalPages}
                </span>
                <Button
                  variant="secondary"
                  disabled={page >= totalPages}
                  onClick={() => {
                    const next = new URLSearchParams(searchParams);
                    next.set('page', String(page + 1));
                    setSearchParams(next);
                  }}
                >
                  Next
                </Button>
              </nav>
            )}
          </>
        )}
      </div>
    </div>
  );
}
