import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DayPicker } from 'react-day-picker';
import { format, parseISO } from 'date-fns';
import { Search, MapPin, Clock, Minus, Plus } from 'lucide-react';
import { discoverApi } from '../../api/discover.js';
import { ResponsiveImage } from '../common/ResponsiveImage.jsx';
import { Chip } from '../common/Chip.jsx';
import { EVENT_TYPES, validateDateRange } from '../../utils/catalog.js';
import './SearchBar.css';

const RECENT_STORAGE_KEY = 'nestly_recent_searches';
const GUEST_PRESETS = [25, 50, 100, 200, 500];

function loadRecentSearches() {
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 4) : [];
  } catch {
    return [];
  }
}

function saveRecentSearch(entry) {
  if (!entry || !entry.label) return;
  try {
    const existing = loadRecentSearches().filter(
      (item) => item.label.toLowerCase() !== entry.label.toLowerCase(),
    );
    const next = [entry, ...existing].slice(0, 4);
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function toYmd(date) {
  if (!date || Number.isNaN(date.getTime())) return '';
  return format(date, 'yyyy-MM-dd');
}

function formatShortRange(fromStr, toStr) {
  if (!fromStr) return '';
  try {
    const start = format(parseISO(fromStr), 'd MMM');
    if (!toStr) return `${start} – End`;
    const end = format(parseISO(toStr), 'd MMM');
    return `${start} – ${end}`;
  } catch {
    return `${fromStr} – ${toStr || ''}`;
  }
}

export function SearchBar({
  initialValues = {},
  compact = false,
  showEventChips = false,
  showAllSegmentsOnMobile = false,
  onSearch = null,
}) {
  const navigate = useNavigate();
  const wrapperRef = useRef(null);

  const [destination, setDestination] = useState(initialValues.city || initialValues.q || '');
  const [selectedCity, setSelectedCity] = useState(initialValues.city || '');
  const [fromDate, setFromDate] = useState(initialValues.from || '');
  const [toDate, setToDate] = useState(initialValues.to || '');
  const [guests, setGuests] = useState(
    initialValues.guests ? Math.max(0, Number(initialValues.guests) || 0) : 0,
  );
  const [eventType, setEventType] = useState(initialValues.event_type || '');

  const [activePopover, setActivePopover] = useState(null); // 'where' | 'when' | 'who' | null
  const [suggestions, setSuggestions] = useState({ cities: [], properties: [], services: [] });
  const [loadingSuggest, setLoadingSuggest] = useState(false);
  const [recentSearches, setRecentSearches] = useState(() => loadRecentSearches());
  const [dateError, setDateError] = useState('');
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  );

  // Sync external URL changes into the search bar
  useEffect(() => {
    setDestination(initialValues.city || initialValues.q || '');
    setSelectedCity(initialValues.city || '');
    setFromDate(initialValues.from || '');
    setToDate(initialValues.to || '');
    setGuests(initialValues.guests ? Math.max(0, Number(initialValues.guests) || 0) : 0);
    setEventType(initialValues.event_type || '');
  }, [
    initialValues.city,
    initialValues.q,
    initialValues.from,
    initialValues.to,
    initialValues.guests,
    initialValues.event_type,
  ]);

  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Close popover on click outside or Escape
  useEffect(() => {
    if (!activePopover) return undefined;
    const onPointerDown = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setActivePopover(null);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setActivePopover(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [activePopover]);

  // Fetch live suggestions when the Where popover is open
  useEffect(() => {
    if (activePopover !== 'where') return undefined;
    let cancelled = false;
    setLoadingSuggest(true);

    const timer = setTimeout(async () => {
      try {
        const res = await discoverApi.suggest(destination.trim(), 8);
        if (!cancelled) {
          setSuggestions({
            cities: res.cities || [],
            properties: res.properties || [],
            services: res.services || [],
          });
        }
      } catch {
        if (!cancelled) setSuggestions({ cities: [], properties: [], services: [] });
      } finally {
        if (!cancelled) setLoadingSuggest(false);
      }
    }, 160);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activePopover, destination]);

  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const selectedRange = useMemo(() => {
    const from = fromDate ? parseISO(fromDate) : undefined;
    const to = toDate ? parseISO(toDate) : undefined;
    return {
      from: from && !Number.isNaN(from.getTime()) ? from : undefined,
      to: to && !Number.isNaN(to.getTime()) ? to : undefined,
    };
  }, [fromDate, toDate]);

  const handleRangeSelect = (range) => {
    const nextFrom = range?.from ? toYmd(range.from) : '';
    const nextTo = range?.to ? toYmd(range.to) : '';
    setFromDate(nextFrom);
    setToDate(nextTo);
    if (nextFrom && nextTo) {
      const check = validateDateRange(nextFrom, nextTo);
      setDateError(check.valid ? '' : check.error || '');
    } else {
      setDateError('');
    }
  };

  const executeSearch = (overrides = {}) => {
    const nextDestination = (overrides.destination ?? destination).trim();
    const nextCity = overrides.city !== undefined ? overrides.city : selectedCity;
    const nextFrom = overrides.from ?? fromDate;
    const nextTo = overrides.to ?? toDate;
    const nextGuests = overrides.guests ?? guests;
    const nextEvent = overrides.eventType ?? eventType;

    if (nextFrom || nextTo) {
      const check = validateDateRange(nextFrom, nextTo);
      if (!check.valid) {
        setDateError(check.error);
        setActivePopover('when');
        return;
      }
    }

    setDateError('');
    setActivePopover(null);

    if (nextDestination) {
      saveRecentSearch({
        label: nextDestination,
        city: nextCity || '',
      });
      setRecentSearches(loadRecentSearches());
    }

    const params = new URLSearchParams();
    if (nextCity && nextCity.toLowerCase() === nextDestination.toLowerCase()) {
      params.set('city', nextCity);
    } else if (nextDestination) {
      // Check if typed string exactly matches one of the suggested cities
      const matchedCity = suggestions.cities.find(
        (c) => String(c.city || '').toLowerCase() === nextDestination.toLowerCase(),
      );
      if (matchedCity) {
        params.set('city', matchedCity.city);
      } else {
        params.set('q', nextDestination);
      }
    }

    if (nextFrom && nextTo) {
      params.set('from', nextFrom);
      params.set('to', nextTo);
    }
    if (nextGuests > 0) {
      params.set('guests', String(nextGuests));
      params.set('min_capacity', String(nextGuests));
    }
    if (nextEvent) {
      params.set('event_type', nextEvent);
    }

    const qs = params.toString();
    if (onSearch) {
      onSearch(params);
    } else {
      navigate(`/properties${qs ? `?${qs}` : ''}`);
    }
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    executeSearch();
  };

  const handleCityPick = (cityName) => {
    setDestination(cityName);
    setSelectedCity(cityName);
    setActivePopover('when');
  };

  const handleEventChipClick = (value) => {
    const next = eventType === value ? '' : value;
    setEventType(next);
    executeSearch({ eventType: next });
  };

  return (
    <div
      ref={wrapperRef}
      className={`search-bar-wrapper ${compact ? 'is-compact' : ''} ${
        showAllSegmentsOnMobile ? 'show-all-mobile' : ''
      }`.trim()}
    >
      <form className="search-pill" onSubmit={handleFormSubmit} role="search" aria-label="Search venues">
        {/* Segment 1: Where */}
        <label
          htmlFor={compact ? 'search-where-compact' : 'search-where-main'}
          className={`search-segment search-segment-where ${activePopover === 'where' ? 'is-open' : ''}`}
        >
          <span className="search-seg-label">Where</span>
          <input
            id={compact ? 'search-where-compact' : 'search-where-main'}
            type="text"
            className="search-where-input"
            value={destination}
            onFocus={() => setActivePopover('where')}
            onChange={(e) => {
              setDestination(e.target.value);
              setSelectedCity('');
            }}
            placeholder="Search destinations"
            autoComplete="off"
          />
        </label>

        <span className="search-divider search-divider-desktop" aria-hidden="true" />

        {/* Segment 2: When */}
        <button
          type="button"
          className={`search-segment search-segment-when ${activePopover === 'when' ? 'is-open' : ''}`}
          onClick={() => setActivePopover((prev) => (prev === 'when' ? null : 'when'))}
          aria-expanded={activePopover === 'when'}
        >
          <span className="search-seg-label">When</span>
          <span className={`search-seg-value ${!fromDate ? 'search-seg-placeholder' : ''}`}>
            {fromDate ? formatShortRange(fromDate, toDate) : 'Add dates'}
          </span>
        </button>

        <span className="search-divider search-divider-desktop" aria-hidden="true" />

        {/* Segment 3: Who */}
        <button
          type="button"
          className={`search-segment search-segment-who ${activePopover === 'who' ? 'is-open' : ''}`}
          onClick={() => setActivePopover((prev) => (prev === 'who' ? null : 'who'))}
          aria-expanded={activePopover === 'who'}
        >
          <span className="search-seg-label">Who</span>
          <span className={`search-seg-value ${guests <= 0 ? 'search-seg-placeholder' : ''}`}>
            {guests > 0 ? `${guests} guests` : 'Add guests'}
          </span>
        </button>

        {/* Coral search button */}
        <button type="submit" className="search-submit-btn" aria-label="Search venues">
          <Search size={compact ? 16 : 20} aria-hidden="true" />
          {showAllSegmentsOnMobile && isMobileViewport && <span>Search</span>}
        </button>
      </form>

      {/* Popover: Where */}
      {activePopover === 'where' && (
        <div className="search-popover search-popover-where" role="region" aria-label="Destination suggestions">
          {recentSearches.length > 0 && !destination.trim() && (
            <div style={{ marginBottom: '1rem' }}>
              <p className="search-popover-heading">Recent searches</p>
              <ul className="search-suggest-list">
                {recentSearches.map((item) => (
                  <li key={item.label}>
                    <button
                      type="button"
                      className="search-suggest-btn"
                      onClick={() => {
                        setDestination(item.label);
                        setSelectedCity(item.city || '');
                        setActivePopover('when');
                      }}
                    >
                      <span className="search-suggest-icon-box" aria-hidden="true">
                        <Clock size={18} />
                      </span>
                      <span>
                        <span className="search-suggest-primary" style={{ display: 'block' }}>
                          {item.label}
                        </span>
                        <span className="search-suggest-secondary">Recent destination</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="search-popover-heading">
            {destination.trim() ? 'Matching destinations' : 'Popular destinations'}
          </p>

          {loadingSuggest && suggestions.cities.length === 0 ? (
            <p className="search-suggest-secondary">Loading destinations…</p>
          ) : suggestions.cities.length === 0 && suggestions.properties.length === 0 ? (
            <p className="search-suggest-secondary">
              No exact city match. Press Search to look across all venues for &ldquo;{destination}&rdquo;.
            </p>
          ) : (
            <ul className="search-suggest-list">
              {suggestions.cities.map((c) => (
                <li key={c.city}>
                  <button
                    type="button"
                    className="search-suggest-btn"
                    onClick={() => handleCityPick(c.city)}
                  >
                    {c.cover_image_url ? (
                      <ResponsiveImage
                        src={c.cover_image_url}
                        srcSet={c.cover_image_srcset || null}
                        sizes="44px"
                        width={44}
                        height={44}
                        alt={c.city}
                        className="search-suggest-thumb"
                      />
                    ) : (
                      <span className="search-suggest-icon-box" aria-hidden="true">
                        <MapPin size={18} />
                      </span>
                    )}
                    <span>
                      <span className="search-suggest-primary" style={{ display: 'block' }}>
                        {c.city}
                        {c.state ? `, ${c.state}` : ''}
                      </span>
                      <span className="search-suggest-secondary">
                        {c.count} {c.count === 1 ? 'venue' : 'venues'}
                      </span>
                    </span>
                  </button>
                </li>
              ))}

              {suggestions.properties.slice(0, 3).map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="search-suggest-btn"
                    onClick={() => {
                      setActivePopover(null);
                      navigate(`/properties/${p.id}`);
                    }}
                  >
                    <span className="search-suggest-icon-box" aria-hidden="true">
                      <MapPin size={18} />
                    </span>
                    <span>
                      <span className="search-suggest-primary" style={{ display: 'block' }}>
                        {p.title}
                      </span>
                      <span className="search-suggest-secondary">{p.city} · Venue</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Popover: When (two-month date range calendar) */}
      {activePopover === 'when' && (
        <div className="search-popover search-popover-when" role="region" aria-label="Choose event dates">
          <p className="search-popover-heading">Event dates (up to 90 days)</p>
          <div className="search-calendar-wrap">
            <DayPicker
              mode="range"
              numberOfMonths={isMobileViewport ? 1 : 2}
              selected={selectedRange}
              onSelect={handleRangeSelect}
              disabled={{ before: today }}
            />
          </div>
          {dateError && (
            <p className="search-date-error" role="alert">
              {dateError}
            </p>
          )}
          <div className="search-popover-footer">
            <button
              type="button"
              className="search-text-btn"
              onClick={() => {
                setFromDate('');
                setToDate('');
                setDateError('');
              }}
            >
              Clear dates
            </button>
            <button
              type="button"
              className="btn btn-teal btn-sm"
              onClick={() => setActivePopover('who')}
            >
              Next: Guests
            </button>
          </div>
        </div>
      )}

      {/* Popover: Who (guests stepper) */}
      {activePopover === 'who' && (
        <div className="search-popover search-popover-who" role="region" aria-label="Select guest count">
          <p className="search-popover-heading">Estimated guests</p>
          <div className="search-guests-row">
            <div>
              <div className="search-suggest-primary">Guests</div>
              <div className="search-suggest-secondary">Minimum venue capacity needed</div>
            </div>
            <div className="search-stepper">
              <button
                type="button"
                className="search-stepper-btn"
                onClick={() => setGuests((g) => Math.max(0, g - 10))}
                disabled={guests <= 0}
                aria-label="Decrease guests"
              >
                <Minus size={16} aria-hidden="true" />
              </button>
              <span className="search-stepper-count" aria-live="polite">
                {guests}
              </span>
              <button
                type="button"
                className="search-stepper-btn"
                onClick={() => setGuests((g) => Math.min(2000, g + 10))}
                aria-label="Increase guests"
              >
                <Plus size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="search-guest-presets">
            {GUEST_PRESETS.map((preset) => (
              <Chip
                key={preset}
                selected={guests === preset}
                onClick={() => setGuests(preset)}
              >
                {preset}+
              </Chip>
            ))}
          </div>

          <div className="search-popover-footer">
            <button type="button" className="search-text-btn" onClick={() => setGuests(0)}>
              Any size
            </button>
            <button
              type="button"
              className="btn btn-coral btn-sm"
              onClick={() => executeSearch()}
            >
              Search venues
            </button>
          </div>
        </div>
      )}

      {/* Event-type chips row */}
      {showEventChips && (
        <div className="search-event-chips" role="group" aria-label="Filter by event type">
          {EVENT_TYPES.map((evt) => {
            const Icon = evt.icon;
            return (
              <Chip
                key={evt.value}
                selected={eventType === evt.value}
                onClick={() => handleEventChipClick(evt.value)}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{evt.label}</span>
              </Chip>
            );
          })}
        </div>
      )}
    </div>
  );
}
