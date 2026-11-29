import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Sparkles,
  CheckCircle2,
  Package,
  ArrowRight,
  Building2,
} from 'lucide-react';
import { discoverApi } from '../api/discover.js';
import { propertiesApi } from '../api/properties.js';
import { servicesApi } from '../api/services.js';
import { packagesApi } from '../api/packages.js';
import { useEventPlan } from '../context/EventPlanContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { ResponsiveImage } from '../components/common/ResponsiveImage.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Chip } from '../components/common/Chip.jsx';
import { Rating } from '../components/common/Rating.jsx';
import { Price } from '../components/common/Price.jsx';
import { Button } from '../components/common/Button.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { formatMoney } from '../utils/money.js';
import { toInputDateFormat } from '../utils/date.js';
import {
  EVENT_TYPES,
  buildDateGuestQuery,
  formatSlugLabel,
  getServiceCategoryMeta,
} from '../utils/catalog.js';
import './EventPlanner.css';

const BUDGET_OPTIONS = [
  { label: 'Any venue budget', maxMinor: '' },
  { label: 'Up to ₹30,000 / day', maxMinor: '3000000' },
  { label: 'Up to ₹60,000 / day', maxMinor: '6000000' },
  { label: 'Up to ₹1,00,000 / day', maxMinor: '10000000' },
];

export function EventPlanner() {
  useDocumentTitle('Plan an Event');
  const navigate = useNavigate();
  const { isAuthenticated, openAuthModal } = useAuth();
  const {
    plan,
    itemCount,
    setVenue,
    setDates,
    setGuestCount,
    setEventType,
    addService,
    removeService,
    setPackage,
    clearPackage,
    isServiceInPlan,
    openDrawer,
    preview,
  } = useEventPlan();
  const { showToast } = useToast();

  const todayStr = toInputDateFormat(new Date());
  const defaultFrom = plan.startDate || toInputDateFormat(new Date(Date.now() + 7 * 86400000));
  const defaultTo = plan.endDate || toInputDateFormat(new Date(Date.now() + 9 * 86400000));

  const [eventType, setLocalEventType] = useState(plan.eventType || 'wedding');
  const [city, setCity] = useState(plan.venue?.city || '');
  const [fromDate, setFromDate] = useState(defaultFrom);
  const [toDate, setToDate] = useState(defaultTo);
  const [guests, setGuests] = useState(plan.guestCount || 50);
  const [maxBudgetMinor, setMaxBudgetMinor] = useState('');

  const { data: homeData } = useQuery({
    queryKey: ['discover', 'home'],
    queryFn: () => discoverApi.getHome(),
    staleTime: 60_000,
  });

  const cities = useMemo(() => (homeData?.cities || []).map((c) => c.name), [homeData]);

  // Query matching venues
  const { data: venuesData, isLoading: venuesLoading } = useQuery({
    queryKey: ['planner', 'venues', city, eventType, guests, maxBudgetMinor],
    queryFn: () =>
      propertiesApi.searchProperties({
        city: city || undefined,
        event_type: eventType || undefined,
        min_capacity: guests > 0 ? Number(guests) : undefined,
        max_price: maxBudgetMinor ? Number(maxBudgetMinor) : undefined,
        sort: 'rating_desc',
        limit: 6,
      }),
  });

  // Query matching packages (fall back to all packages if event-specific is empty)
  const { data: packagesData, isLoading: packagesLoading } = useQuery({
    queryKey: ['planner', 'packages', eventType],
    queryFn: async () => {
      const res = await packagesApi.listPackages({ event_type: eventType, limit: 6 });
      if ((res.packages || []).length > 0) return res;
      return packagesApi.listPackages({ limit: 6 });
    },
  });

  // Query top event services
  const { data: servicesData, isLoading: servicesLoading } = useQuery({
    queryKey: ['planner', 'services'],
    queryFn: () => servicesApi.searchServices({ sort: 'rating_desc', limit: 6 }),
    staleTime: 60_000,
  });

  const venues = venuesData?.properties || [];
  const packages = packagesData?.packages || [];
  const services = servicesData?.services || [];

  const syncCriteriaToPlan = (next = {}) => {
    setDates(next.from ?? fromDate, next.to ?? toDate);
    setGuestCount(next.guests ?? guests);
    setEventType(next.eventType ?? eventType);
  };

  const handleSelectVenue = (venue) => {
    setVenue(venue, {
      startDate: fromDate,
      endDate: toDate,
      guestCount: guests,
      eventType,
    });
    showToast(`Selected "${venue.title}" for your event plan`, { variant: 'success' });
  };

  const handleContinueToBuilder = () => {
    syncCriteriaToPlan();
    const targetVenueId = plan.venue?.id || venues[0]?.id;
    if (!targetVenueId) {
      navigate('/properties');
      return;
    }
    if (!plan.venue?.id && venues[0]) {
      setVenue(venues[0], {
        startDate: fromDate,
        endDate: toDate,
        guestCount: guests,
        eventType,
      });
    }
    const qs = buildDateGuestQuery({ from: fromDate, to: toDate, guests });
    if (!isAuthenticated) {
      openAuthModal({
        mode: 'login',
        message: 'Log in as a customer to lock your venue and event services in the booking builder.',
        pendingAction: () => navigate(`/book/${targetVenueId}${qs}`),
      });
      return;
    }
    navigate(`/book/${targetVenueId}${qs}`);
  };

  return (
    <div className="container planner-page">
      {/* Guided Planner Inputs */}
      <section className="planner-hero" aria-labelledby="planner-heading">
        <Badge variant="saffron-solid">
          <Sparkles size={12} aria-hidden="true" />
          Guided Event Planner · Venue + Services in One Checkout
        </Badge>
        <h1 id="planner-heading" className="planner-title">
          Plan your celebration in minutes
        </h1>
        <p className="planner-sub">
          Tell us what you are celebrating, where and for how many guests. Pick a matching venue,
          curated bundle and services — then reserve everything in one checkout.
        </p>

        <div className="planner-chips" role="group" aria-label="Choose event type">
          {EVENT_TYPES.map((evt) => {
            const Icon = evt.icon;
            return (
              <Chip
                key={evt.value}
                selected={eventType === evt.value}
                onClick={() => {
                  setLocalEventType(evt.value);
                  setEventType(evt.value);
                }}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{evt.label}</span>
              </Chip>
            );
          })}
        </div>

        <div className="planner-form-grid">
          <div className="auth-field">
            <label htmlFor="planner-city" className="auth-label">
              City
            </label>
            <select
              id="planner-city"
              className="auth-input"
              value={city}
              onChange={(e) => setCity(e.target.value)}
            >
              <option value="">Any city in India</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="auth-field">
            <label htmlFor="planner-from" className="auth-label">
              Start date
            </label>
            <input
              id="planner-from"
              type="date"
              min={todayStr}
              className="auth-input"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setDates(e.target.value, toDate);
              }}
            />
          </div>

          <div className="auth-field">
            <label htmlFor="planner-to" className="auth-label">
              End date
            </label>
            <input
              id="planner-to"
              type="date"
              min={fromDate || todayStr}
              className="auth-input"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setDates(fromDate, e.target.value);
              }}
            />
          </div>

          <div className="auth-field">
            <label htmlFor="planner-guests" className="auth-label">
              Guests
            </label>
            <input
              id="planner-guests"
              type="number"
              min="1"
              max="2000"
              className="auth-input"
              value={guests}
              onChange={(e) => {
                const n = Math.max(1, Number(e.target.value) || 1);
                setGuests(n);
                setGuestCount(n);
              }}
            />
          </div>

          <div className="auth-field">
            <label htmlFor="planner-budget" className="auth-label">
              Venue budget / day
            </label>
            <select
              id="planner-budget"
              className="auth-input"
              value={maxBudgetMinor}
              onChange={(e) => setMaxBudgetMinor(e.target.value)}
            >
              {BUDGET_OPTIONS.map((b) => (
                <option key={b.label} value={b.maxMinor}>
                  {b.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Plan Summary Bar */}
      <div className="planner-bar" role="region" aria-label="Current event plan summary">
        <div>
          <strong style={{ display: 'block', fontSize: 'var(--font-size-base)' }}>
            {plan.venue ? plan.venue.title : 'Choose a venue below'} ·{' '}
            {itemCount} {itemCount === 1 ? 'item' : 'items'} in your plan
          </strong>
          <span style={{ fontSize: 'var(--font-size-xs)', color: 'rgba(255,255,255,0.86)' }}>
            {preview
              ? `Live server total: ${formatMoney(preview.total_amount_minor)}`
              : `${fromDate} to ${toDate} · ${guests} guests`}
          </span>
        </div>

        <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
          <Button variant="saffron" className="btn-sm" onClick={openDrawer}>
            Review event plan
          </Button>
          <Button variant="coral" className="btn-sm" onClick={handleContinueToBuilder}>
            <span>Open booking builder</span>
            <ArrowRight size={15} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* 1. Recommended Venues */}
      <section className="planner-section" aria-labelledby="planner-venues-heading">
        <div className="planner-section-head">
          <div>
            <h2 id="planner-venues-heading" className="planner-section-title">
              1. Recommended venues for your {formatSlugLabel(eventType).toLowerCase()}
            </h2>
            <p className="plan-item-meta" style={{ margin: '0.2rem 0 0' }}>
              Fits at least {guests} guests{city ? ` in ${city}` : ''}
            </p>
          </div>
          <Link to="/properties" className="btn btn-outline btn-sm">
            See all venues
          </Link>
        </div>

        {venuesLoading ? (
          <div className="planner-grid-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} variant="card" />
            ))}
          </div>
        ) : venues.length === 0 ? (
          <EmptyState
            title="No venues match those exact filters"
            description="Try raising your venue per-day budget, lowering guest count, or selecting Any city."
            actionLabel="Clear city & budget"
            onAction={() => {
              setCity('');
              setMaxBudgetMinor('');
            }}
          />
        ) : (
          <div className="planner-grid-3">
            {venues.map((v) => {
              const picked = plan.venue?.id === v.id;
              return (
                <article
                  key={v.id}
                  className={`planner-card ${picked ? 'is-picked' : ''}`}
                  data-testid="planner-venue-card"
                >
                  <div className="planner-card-media">
                    <ResponsiveImage
                      src={v.cover_image_url}
                      srcSet={v.cover_image_srcset || null}
                      sizes="(max-width: 640px) 92vw, 380px"
                      width={480}
                      height={300}
                      alt={v.title}
                      className="planner-card-img"
                    />
                  </div>
                  <div className="planner-card-body">
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                      <Link
                        to={`/properties/${v.id}${buildDateGuestQuery({ from: fromDate, to: toDate, guests })}`}
                        className="plan-item-title"
                        style={{ textDecoration: 'none' }}
                      >
                        {v.title}
                      </Link>
                      <Rating avg={v.rating_avg} count={v.rating_count} showCount={false} />
                    </div>
                    <div className="plan-item-meta">
                      {v.city || v.location} · Up to {v.capacity} guests
                    </div>
                    <div className="planner-card-footer">
                      <Price amountMinor={v.pricing_minor} suffix="/ day" />
                      <Button
                        variant={picked ? 'secondary' : 'teal'}
                        className="btn-sm"
                        onClick={() => handleSelectVenue(v)}
                      >
                        {picked ? (
                          <>
                            <CheckCircle2 size={14} aria-hidden="true" />
                            <span>Selected</span>
                          </>
                        ) : (
                          <>
                            <Building2 size={14} aria-hidden="true" />
                            <span>Select venue</span>
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Curated Packages */}
      <section className="planner-section" aria-labelledby="planner-packages-heading">
        <div className="planner-section-head">
          <div>
            <h2 id="planner-packages-heading" className="planner-section-title">
              2. Curated service packages
            </h2>
            <p className="plan-item-meta" style={{ margin: '0.2rem 0 0' }}>
              Add a ready-made bundle of verified services with one click
            </p>
          </div>
        </div>

        {packagesLoading ? (
          <div className="planner-grid-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} variant="card" />
            ))}
          </div>
        ) : packages.length > 0 ? (
          <div className="planner-grid-3">
            {packages.map((pkg) => {
              const picked = plan.selectedPackage?.id === pkg.id;
              return (
                <article
                  key={pkg.id}
                  className={`planner-card ${picked ? 'is-picked' : ''}`}
                  data-testid="planner-package-card"
                >
                  <div className="planner-card-body">
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <Badge variant="saffron-solid">
                        <Package size={12} aria-hidden="true" />
                        {(pkg.services || []).length} services
                      </Badge>
                      {pkg.event_type && (
                        <Badge variant="teal">{formatSlugLabel(pkg.event_type)}</Badge>
                      )}
                    </div>
                    <h3 className="service-card-title">{pkg.name}</h3>
                    {pkg.description && <p className="service-card-desc">{pkg.description}</p>}
                    <div className="plan-item-meta">
                      {(pkg.services || []).map((s) => s.title).join(' · ')}
                    </div>
                    <div className="planner-card-footer">
                      <Price amountMinor={pkg.total_amount_minor} suffix="bundle" />
                      <Button
                        variant={picked ? 'secondary' : 'saffron'}
                        className="btn-sm"
                        onClick={() => {
                          syncCriteriaToPlan();
                          if (picked) {
                            clearPackage();
                            showToast(`Removed "${pkg.name}"`, { variant: 'info' });
                          } else {
                            setPackage(pkg);
                            showToast(`Added "${pkg.name}" to your event plan`, { variant: 'success' });
                          }
                        }}
                      >
                        {picked ? 'Remove bundle' : 'Add bundle'}
                      </Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : null}
      </section>

      {/* 3. Recommended Event Services */}
      <section className="planner-section" aria-labelledby="planner-services-heading">
        <div className="planner-section-head">
          <div>
            <h2 id="planner-services-heading" className="planner-section-title">
              3. Pick individual event services
            </h2>
            <p className="plan-item-meta" style={{ margin: '0.2rem 0 0' }}>
              Catering, decoration, cakes, photography, music &amp; more
            </p>
          </div>
          <Link to="/services" className="btn btn-saffron btn-sm">
            Explore all services
          </Link>
        </div>

        {servicesLoading ? (
          <div className="planner-grid-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} variant="card" />
            ))}
          </div>
        ) : (
          <div className="planner-grid-3">
            {services.map((svc) => {
              const added = isServiceInPlan(svc.id);
              const meta = getServiceCategoryMeta(svc.category);
              return (
                <article key={svc.id} className={`planner-card ${added ? 'is-picked' : ''}`}>
                  <div className="planner-card-media">
                    <ResponsiveImage
                      src={svc.cover_image_url}
                      srcSet={svc.cover_image_srcset || null}
                      sizes="(max-width: 640px) 92vw, 380px"
                      width={480}
                      height={300}
                      alt={svc.title}
                      className="planner-card-img"
                    />
                  </div>
                  <div className="planner-card-body">
                    <div>
                      <Badge variant="saffron">{meta.shortLabel}</Badge>
                    </div>
                    <Link
                      to={`/services/${svc.id}`}
                      className="plan-item-title"
                      style={{ textDecoration: 'none' }}
                    >
                      {svc.title}
                    </Link>
                    <div className="plan-item-meta">
                      {svc.provider_business_name || 'Verified Nestly provider'}
                    </div>
                    <div className="planner-card-footer">
                      <Price
                        amountMinor={svc.price_minor}
                        suffix={svc.kind === 'capacity' ? '/ slot' : '/ day'}
                      />
                      <Button
                        variant={added ? 'secondary' : 'saffron'}
                        className="btn-sm"
                        onClick={() => {
                          syncCriteriaToPlan();
                          if (added) {
                            removeService(svc.id);
                            showToast(`Removed "${svc.title}"`, { variant: 'info' });
                          } else {
                            addService(svc, { slot: fromDate });
                            showToast(`Added "${svc.title}" to your event plan`, { variant: 'success' });
                          }
                        }}
                      >
                        {added ? 'Added' : 'Add'}
                      </Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
