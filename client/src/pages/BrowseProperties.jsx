import { useEffect, useMemo, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { SlidersHorizontal, Map as MapIcon, List, Calendar, X } from 'lucide-react';
import { propertiesApi } from '../api/properties.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { SearchBar } from '../components/search/SearchBar.jsx';
import { ResultsMap } from '../components/search/ResultsMap.jsx';
import { VenueCard } from '../components/common/VenueCard.jsx';
import { Chip } from '../components/common/Chip.jsx';
import { Modal } from '../components/common/Modal.jsx';
import { Button } from '../components/common/Button.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import {
  PROPERTY_TYPES,
  COMMON_AMENITIES,
  EVENT_TYPES,
  validateDateRange,
} from '../utils/catalog.js';
import './BrowseProperties.css';

const SORT_OPTIONS = [
  { value: '', label: 'Featured' },
  { value: 'rating_desc', label: 'Highest rated' },
  { value: 'price_asc', label: 'Price per day: low to high' },
  { value: 'price_desc', label: 'Price per day: high to low' },
  { value: 'newest', label: 'Newest' },
];

const QUICK_PRICE_PRESETS = [
  { label: 'Under ₹25k / day', maxMajor: 25000 },
  { label: 'Under ₹50k / day', maxMajor: 50000 },
  { label: 'Under ₹1L / day', maxMajor: 100000 },
];

function parseQueryParams(searchParams) {
  const amenitiesStr = searchParams.get('amenities') || '';
  const amenities = amenitiesStr
    ? amenitiesStr
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const maxPriceMinor = searchParams.get('max_price') ? Number(searchParams.get('max_price')) : null;
  const minPriceMinor = searchParams.get('min_price') ? Number(searchParams.get('min_price')) : null;

  return {
    q: searchParams.get('q') || '',
    city: searchParams.get('city') || '',
    location: searchParams.get('location') || '',
    from: searchParams.get('from') || '',
    to: searchParams.get('to') || '',
    guests: searchParams.get('guests') || searchParams.get('min_capacity') || '',
    min_capacity: searchParams.get('min_capacity') || searchParams.get('guests') || '',
    property_type: searchParams.get('property_type') || '',
    event_type: searchParams.get('event_type') || '',
    min_price: Number.isFinite(minPriceMinor) && minPriceMinor > 0 ? minPriceMinor : undefined,
    max_price: Number.isFinite(maxPriceMinor) && maxPriceMinor > 0 ? maxPriceMinor : undefined,
    min_rating: searchParams.get('min_rating') || '',
    amenities,
    sort: searchParams.get('sort') || '',
    north: searchParams.get('north') ? Number(searchParams.get('north')) : undefined,
    south: searchParams.get('south') ? Number(searchParams.get('south')) : undefined,
    east: searchParams.get('east') ? Number(searchParams.get('east')) : undefined,
    west: searchParams.get('west') ? Number(searchParams.get('west')) : undefined,
    page: Math.max(1, Number(searchParams.get('page')) || 1),
  };
}

export function BrowseProperties() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const filters = useMemo(() => parseQueryParams(searchParams), [searchParams]);

  const titleCity = filters.city || filters.q;
  useDocumentTitle(titleCity ? `Venues in ${titleCity}` : 'Explore Venues');

  const [showMap, setShowMap] = useState(searchParams.get('view') === 'map');
  const [hoveredId, setHoveredId] = useState(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Draft state inside Filters modal
  const [draft, setDraft] = useState({
    property_type: '',
    event_type: '',
    min_price_major: '',
    max_price_major: '',
    min_capacity: '',
    min_rating: '',
    amenities: [],
  });

  // Open filters modal synced with current URL filters
  const openFiltersModal = () => {
    setDraft({
      property_type: filters.property_type || '',
      event_type: filters.event_type || '',
      min_price_major: filters.min_price ? String(Math.round(filters.min_price / 100)) : '',
      max_price_major: filters.max_price ? String(Math.round(filters.max_price / 100)) : '',
      min_capacity: filters.min_capacity || '',
      min_rating: filters.min_rating || '',
      amenities: filters.amenities || [],
    });
    setFiltersOpen(true);
  };

  // Preserve scroll position on back navigation (Change #8)
  useEffect(() => {
    const key = `nestly_scroll:${location.key || location.search}`;
    try {
      const saved = window.sessionStorage.getItem(key);
      if (saved) {
        const y = Number(saved);
        if (Number.isFinite(y) && y > 0) {
          requestAnimationFrame(() => window.scrollTo(0, y));
        }
      }
    } catch {
      // ignore storage errors
    }

    return () => {
      try {
        window.sessionStorage.setItem(key, String(window.scrollY || 0));
      } catch {
        // ignore storage errors
      }
    };
  }, [location.key, location.search]);

  // Load up to 50 results in map mode (Change #8), 16 in list mode
  const limit = showMap ? 50 : 16;

  const queryPayload = useMemo(
    () => ({
      q: filters.q || undefined,
      city: filters.city || undefined,
      location: filters.location || undefined,
      property_type: filters.property_type || undefined,
      event_type: filters.event_type || undefined,
      min_capacity: filters.min_capacity ? Number(filters.min_capacity) : undefined,
      min_price: filters.min_price,
      max_price: filters.max_price,
      min_rating: filters.min_rating ? Number(filters.min_rating) : undefined,
      amenities: filters.amenities.length > 0 ? filters.amenities : undefined,
      sort: filters.sort || undefined,
      north: filters.north,
      south: filters.south,
      east: filters.east,
      west: filters.west,
      page: showMap ? 1 : filters.page,
      limit,
    }),
    [filters, showMap, limit],
  );

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['search', 'properties', queryPayload],
    queryFn: () => propertiesApi.searchProperties(queryPayload),
    keepPreviousData: true,
  });

  const properties = useMemo(() => data?.properties || [], [data?.properties]);
  const total = Number(data?.pagination?.total ?? data?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));

  // Batch indicative availability check when valid dates are in URL (Change #2)
  const dateValidation = useMemo(
    () => validateDateRange(filters.from, filters.to),
    [filters.from, filters.to],
  );
  const hasValidDates = Boolean(filters.from && filters.to && dateValidation.valid);
  const visibleIds = useMemo(() => properties.map((p) => p.id).slice(0, 50), [properties]);

  const { data: availabilityData } = useQuery({
    queryKey: ['properties', 'availability-check', visibleIds.join(','), filters.from, filters.to],
    queryFn: () =>
      propertiesApi.checkAvailability({
        ids: visibleIds,
        from: filters.from,
        to: filters.to,
      }),
    enabled: hasValidDates && visibleIds.length > 0,
    staleTime: 15_000,
  });

  const unavailableIds = useMemo(() => {
    const set = new Set();
    for (const item of availabilityData?.results || []) {
      if (item.available === false) set.add(item.id);
    }
    return set;
  }, [availabilityData]);

  // Live matching count inside Filters modal
  const draftPreviewPayload = useMemo(() => {
    const minMinor =
      draft.min_price_major && Number(draft.min_price_major) > 0
        ? Math.round(Number(draft.min_price_major) * 100)
        : undefined;
    const maxMinor =
      draft.max_price_major && Number(draft.max_price_major) > 0
        ? Math.round(Number(draft.max_price_major) * 100)
        : undefined;
    return {
      q: filters.q || undefined,
      city: filters.city || undefined,
      property_type: draft.property_type || undefined,
      event_type: draft.event_type || undefined,
      min_capacity: draft.min_capacity ? Number(draft.min_capacity) : undefined,
      min_price: minMinor,
      max_price: maxMinor,
      min_rating: draft.min_rating ? Number(draft.min_rating) : undefined,
      amenities: draft.amenities.length > 0 ? draft.amenities : undefined,
      north: filters.north,
      south: filters.south,
      east: filters.east,
      west: filters.west,
      page: 1,
      limit: 1,
    };
  }, [draft, filters.q, filters.city, filters.north, filters.south, filters.east, filters.west]);

  const { data: draftCountData, isFetching: draftCountLoading } = useQuery({
    queryKey: ['search', 'properties', 'draft-count', draftPreviewPayload],
    queryFn: () => propertiesApi.searchProperties(draftPreviewPayload),
    enabled: filtersOpen,
    staleTime: 10_000,
  });

  const updateParams = (mutator) => {
    const next = new URLSearchParams(searchParams);
    mutator(next);
    next.delete('page');
    setSearchParams(next);
  };

  const applyDraftFilters = () => {
    updateParams((next) => {
      if (draft.property_type) next.set('property_type', draft.property_type);
      else next.delete('property_type');

      if (draft.event_type) next.set('event_type', draft.event_type);
      else next.delete('event_type');

      if (draft.min_price_major && Number(draft.min_price_major) > 0) {
        next.set('min_price', String(Math.round(Number(draft.min_price_major) * 100)));
      } else {
        next.delete('min_price');
      }

      if (draft.max_price_major && Number(draft.max_price_major) > 0) {
        next.set('max_price', String(Math.round(Number(draft.max_price_major) * 100)));
      } else {
        next.delete('max_price');
      }

      if (draft.min_capacity && Number(draft.min_capacity) > 0) {
        next.set('min_capacity', String(Number(draft.min_capacity)));
        next.set('guests', String(Number(draft.min_capacity)));
      } else {
        next.delete('min_capacity');
        next.delete('guests');
      }

      if (draft.min_rating) next.set('min_rating', draft.min_rating);
      else next.delete('min_rating');

      if (draft.amenities.length > 0) next.set('amenities', draft.amenities.join(','));
      else next.delete('amenities');
    });
    setFiltersOpen(false);
  };

  const clearAllFilters = () => {
    setSearchParams(new URLSearchParams());
  };

  const toggleAmenity = (slug) => {
    updateParams((next) => {
      const current = new Set(filters.amenities);
      if (current.has(slug)) current.delete(slug);
      else current.add(slug);
      if (current.size > 0) next.set('amenities', Array.from(current).join(','));
      else next.delete('amenities');
    });
  };

  const handleSearchArea = (bounds) => {
    updateParams((next) => {
      next.set('north', String(bounds.north));
      next.set('south', String(bounds.south));
      next.set('east', String(bounds.east));
      next.set('west', String(bounds.west));
    });
  };

  const activeFilterCount =
    (filters.property_type ? 1 : 0) +
    (filters.event_type ? 1 : 0) +
    (filters.min_price ? 1 : 0) +
    (filters.max_price ? 1 : 0) +
    (filters.min_rating ? 1 : 0) +
    filters.amenities.length +
    (filters.north !== undefined ? 1 : 0);

  const dateParams =
    hasValidDates || filters.guests
      ? {
          from: hasValidDates ? filters.from : '',
          to: hasValidDates ? filters.to : '',
          guests: filters.guests || '',
        }
      : null;

  const hasExplicitBbox =
    filters.north !== undefined &&
    filters.south !== undefined &&
    filters.east !== undefined &&
    filters.west !== undefined;

  return (
    <div className="results-page">
      {/* Sticky search + filter chips bar */}
      <div className="results-top-bar">
        <div className="container results-top-inner">
          <SearchBar
            compact
            initialValues={{
              city: filters.city,
              q: filters.q,
              from: filters.from,
              to: filters.to,
              guests: filters.guests,
              event_type: filters.event_type,
            }}
            onSearch={(params) => {
              // Preserve existing secondary filters like property_type/amenities if user refines destination/dates
              const merged = new URLSearchParams(params);
              if (filters.property_type) merged.set('property_type', filters.property_type);
              if (filters.amenities.length > 0) merged.set('amenities', filters.amenities.join(','));
              if (filters.sort) merged.set('sort', filters.sort);
              setSearchParams(merged);
            }}
          />

          <div className="results-toolbar-row">
            <div className="results-chips-scroll" role="group" aria-label="Quick filters">
              {PROPERTY_TYPES.slice(0, 5).map((pt) => (
                <Chip
                  key={pt.value}
                  selected={filters.property_type === pt.value}
                  onClick={() =>
                    updateParams((next) => {
                      if (filters.property_type === pt.value) next.delete('property_type');
                      else next.set('property_type', pt.value);
                    })
                  }
                >
                  {pt.label}
                </Chip>
              ))}

              <Chip
                selected={filters.amenities.includes('pool')}
                onClick={() => toggleAmenity('pool')}
              >
                Pool
              </Chip>

              <Chip
                selected={filters.amenities.includes('lawn')}
                onClick={() => toggleAmenity('lawn')}
              >
                Lawn
              </Chip>

              <Chip
                selected={filters.min_rating === '4.5'}
                onClick={() =>
                  updateParams((next) => {
                    if (filters.min_rating === '4.5') next.delete('min_rating');
                    else next.set('min_rating', '4.5');
                  })
                }
              >
                Rated 4.5+
              </Chip>

              {QUICK_PRICE_PRESETS.map((preset) => {
                const targetMinor = preset.maxMajor * 100;
                const active = filters.max_price === targetMinor;
                return (
                  <Chip
                    key={preset.maxMajor}
                    selected={active}
                    onClick={() =>
                      updateParams((next) => {
                        if (active) next.delete('max_price');
                        else next.set('max_price', String(targetMinor));
                      })
                    }
                  >
                    {preset.label}
                  </Chip>
                );
              })}

              {hasExplicitBbox && (
                <Chip
                  selected
                  onClick={() =>
                    updateParams((next) => {
                      next.delete('north');
                      next.delete('south');
                      next.delete('east');
                      next.delete('west');
                    })
                  }
                >
                  <span>Map area</span>
                  <X size={13} aria-hidden="true" />
                </Chip>
              )}
            </div>

            <div className="results-toolbar-right">
              <button
                type="button"
                className="results-filter-trigger"
                onClick={openFiltersModal}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                <span>Filters</span>
                {activeFilterCount > 0 && (
                  <span className="results-filter-count">{activeFilterCount}</span>
                )}
              </button>

              <label htmlFor="results-sort" className="sr-only">
                Sort venues
              </label>
              <select
                id="results-sort"
                className="results-sort-select"
                value={filters.sort}
                onChange={(e) =>
                  updateParams((next) => {
                    if (e.target.value) next.set('sort', e.target.value);
                    else next.delete('sort');
                  })
                }
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Results body */}
      <div className="container results-content">
        <div className="results-summary-bar">
          <div>
            <h1 className="results-heading">
              {isLoading
                ? 'Searching venues…'
                : `${total} ${total === 1 ? 'venue' : 'venues'}${
                    filters.city
                      ? ` in ${filters.city}`
                      : filters.q
                        ? ` matching "${filters.q}"`
                        : ' across India'
                  }`}
            </h1>
            <div className="results-submeta">
              All venue rates shown per day · Add catering, decor, photography and more at checkout
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            {hasValidDates && (
              <span className="results-date-notice">
                <Calendar size={14} aria-hidden="true" />
                <span>
                  {filters.from} to {filters.to}
                </span>
              </span>
            )}
            {(activeFilterCount > 0 || filters.city || filters.q || filters.from) && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={clearAllFilters}>
                Clear all
              </button>
            )}
          </div>
        </div>

        {data?.degraded && (
          <div className="auth-banner auth-banner-info" role="status">
            Search is currently running in simplified fallback mode while live indexing catches up.
          </div>
        )}

        {isError && (
          <ErrorMessage
            message={error?.message || 'Unable to load venues right now.'}
            onRetry={refetch}
          />
        )}

        <div className={`results-split ${showMap ? 'has-map' : ''}`}>
          <div className="results-list-pane">
            {isLoading ? (
              <div className="results-grid">
                {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                  <Skeleton key={i} variant="card" />
                ))}
              </div>
            ) : properties.length === 0 ? (
              <EmptyState
                title="No venues match those filters"
                description="Try expanding your price per day range, clearing a filter chip, or searching another city."
                actionLabel="Reset all filters"
                onAction={clearAllFilters}
              />
            ) : (
              <>
                <div className="results-grid">
                  {properties.map((venue, idx) => (
                    <VenueCard
                      key={venue.id}
                      venue={venue}
                      dateParams={dateParams}
                      showServicesHint
                      isUnavailable={unavailableIds.has(venue.id)}
                      priceSuffix="/ day"
                      loading={idx < 2 ? 'eager' : 'lazy'}
                      fetchPriority={idx === 0 ? 'high' : undefined}
                      headingLevel="h2"
                      highlighted={hoveredId === venue.id}
                      onMouseEnter={() => setHoveredId(venue.id)}
                      onMouseLeave={() => setHoveredId(null)}
                    />
                  ))}
                </div>

                {!showMap && totalPages > 1 && (
                  <nav className="results-pagination" aria-label="Results pagination">
                    <Button
                      variant="secondary"
                      disabled={filters.page <= 1}
                      onClick={() => {
                        const next = new URLSearchParams(searchParams);
                        next.set('page', String(filters.page - 1));
                        setSearchParams(next);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                    >
                      Previous
                    </Button>
                    <span className="results-submeta">
                      Page {filters.page} of {totalPages}
                    </span>
                    <Button
                      variant="secondary"
                      disabled={filters.page >= totalPages}
                      onClick={() => {
                        const next = new URLSearchParams(searchParams);
                        next.set('page', String(filters.page + 1));
                        setSearchParams(next);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                    >
                      Next
                    </Button>
                  </nav>
                )}
              </>
            )}
          </div>

          {showMap && (
            <div className="results-map-pane">
              <ResultsMap
                properties={properties}
                unavailableIds={unavailableIds}
                hoveredId={hoveredId}
                dateParams={dateParams}
                hasExplicitBbox={hasExplicitBbox}
                onSearchArea={handleSearchArea}
              />
            </div>
          )}
        </div>
      </div>

      {/* Floating Show map / Show list button */}
      <button
        type="button"
        className="results-map-toggle-btn"
        onClick={() => setShowMap((v) => !v)}
        aria-pressed={showMap}
      >
        {showMap ? (
          <>
            <List size={16} aria-hidden="true" />
            <span>Show list</span>
          </>
        ) : (
          <>
            <MapIcon size={16} aria-hidden="true" />
            <span>Show map</span>
          </>
        )}
      </button>

      {/* Filters modal with live matching count */}
      <Modal
        isOpen={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filters"
        size="md"
        footer={
          <div className="filters-modal-footer">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() =>
                setDraft({
                  property_type: '',
                  event_type: '',
                  min_price_major: '',
                  max_price_major: '',
                  min_capacity: '',
                  min_rating: '',
                  amenities: [],
                })
              }
            >
              Clear all
            </button>
            <Button variant="coral" onClick={applyDraftFilters}>
              {draftCountLoading
                ? 'Updating…'
                : `Show ${Number(draftCountData?.pagination?.total ?? draftCountData?.total ?? total)} venues`}
            </Button>
          </div>
        }
      >
        <div className="filters-modal-section">
          <h3 className="filters-modal-heading">Price per day (INR)</h3>
          <div className="filters-modal-grid-2">
            <div>
              <label htmlFor="filter-min-price" className="auth-label">
                Min price per day (₹)
              </label>
              <input
                id="filter-min-price"
                type="number"
                min="0"
                step="1000"
                className="auth-input"
                value={draft.min_price_major}
                onChange={(e) => setDraft((d) => ({ ...d, min_price_major: e.target.value }))}
                placeholder="e.g. 15000"
              />
            </div>
            <div>
              <label htmlFor="filter-max-price" className="auth-label">
                Max price per day (₹)
              </label>
              <input
                id="filter-max-price"
                type="number"
                min="0"
                step="1000"
                className="auth-input"
                value={draft.max_price_major}
                onChange={(e) => setDraft((d) => ({ ...d, max_price_major: e.target.value }))}
                placeholder="e.g. 80000"
              />
            </div>
          </div>
        </div>

        <div className="filters-modal-section">
          <h3 className="filters-modal-heading">Venue type</h3>
          <div className="filters-modal-chips">
            {PROPERTY_TYPES.map((pt) => (
              <Chip
                key={pt.value}
                selected={draft.property_type === pt.value}
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    property_type: d.property_type === pt.value ? '' : pt.value,
                  }))
                }
              >
                {pt.label}
              </Chip>
            ))}
          </div>
        </div>

        <div className="filters-modal-section">
          <h3 className="filters-modal-heading">Event type</h3>
          <div className="filters-modal-chips">
            {EVENT_TYPES.map((evt) => (
              <Chip
                key={evt.value}
                selected={draft.event_type === evt.value}
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    event_type: d.event_type === evt.value ? '' : evt.value,
                  }))
                }
              >
                {evt.label}
              </Chip>
            ))}
          </div>
        </div>

        <div className="filters-modal-section">
          <h3 className="filters-modal-heading">Minimum guests &amp; rating</h3>
          <div className="filters-modal-grid-2">
            <div>
              <label htmlFor="filter-min-cap" className="auth-label">
                Minimum guests
              </label>
              <input
                id="filter-min-cap"
                type="number"
                min="1"
                className="auth-input"
                value={draft.min_capacity}
                onChange={(e) => setDraft((d) => ({ ...d, min_capacity: e.target.value }))}
                placeholder="e.g. 100"
              />
            </div>
            <div>
              <label htmlFor="filter-min-rating" className="auth-label">
                Minimum rating
              </label>
              <select
                id="filter-min-rating"
                className="auth-input"
                value={draft.min_rating}
                onChange={(e) => setDraft((d) => ({ ...d, min_rating: e.target.value }))}
              >
                <option value="">Any rating</option>
                <option value="4">4.0+</option>
                <option value="4.5">4.5+</option>
                <option value="4.8">4.8+ (Guest favourites)</option>
              </select>
            </div>
          </div>
        </div>

        <div className="filters-modal-section">
          <h3 className="filters-modal-heading">Amenities</h3>
          <div className="filters-modal-chips">
            {COMMON_AMENITIES.map((am) => {
              const selected = draft.amenities.includes(am.value);
              return (
                <Chip
                  key={am.value}
                  selected={selected}
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      amenities: selected
                        ? d.amenities.filter((x) => x !== am.value)
                        : [...d.amenities, am.value],
                    }))
                  }
                >
                  {am.label}
                </Chip>
              );
            })}
          </div>
        </div>
      </Modal>
    </div>
  );
}
