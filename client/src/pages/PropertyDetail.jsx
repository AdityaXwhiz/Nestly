import { useState, useMemo, useId } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { DayPicker } from 'react-day-picker';
import { format, parseISO } from 'date-fns';
import {
  ArrowLeft,
  Heart,
  MapPin,
  Users,
  Building2,
  Check,
  Sparkles,
  Package,
  Images,
  Award,
  Plus,
  CheckCircle2,
  ArrowRight,
  MessageSquare,
} from 'lucide-react';
import { propertiesApi } from '../api/properties.js';
import { servicesApi } from '../api/services.js';
import { packagesApi } from '../api/packages.js';
import { usersApi } from '../api/users.js';
import { reviewsApi } from '../api/reviews.js';
import { ordersApi } from '../api/orders.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useFavorites } from '../context/FavoritesContext.jsx';
import { useEventPlan } from '../context/EventPlanContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { ResponsiveImage } from '../components/common/ResponsiveImage.jsx';
import { Lightbox } from '../components/common/Lightbox.jsx';
import { Modal } from '../components/common/Modal.jsx';
import { Avatar } from '../components/common/Avatar.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Rating } from '../components/common/Rating.jsx';
import { Button } from '../components/common/Button.jsx';
import { Spinner } from '../components/common/Spinner.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import { Carousel } from '../components/common/Carousel.jsx';
import { VenueCard } from '../components/common/VenueCard.jsx';
import { VenueLocationMap } from '../components/venue/VenueLocationMap.jsx';
import { VenueExperienceSection } from '../components/venue/VenueExperienceSection.jsx';
import { VenuePreselectedSetup } from '../components/venue/VenuePreselectedSetup.jsx';
import { MessageComposerModal } from '../components/messages/MessageComposerModal.jsx';
import { formatMoney } from '../utils/money.js';
import {
  buildDateGuestQuery,
  validateDateRange,
  formatSlugLabel,
  isGuestFavourite,
  getServiceCategoryMeta,
} from '../utils/catalog.js';
import {
  getUserTimeZone,
  formatDate,
  toInputDateFormat,
  toIsoWithLocalOffset,
} from '../utils/date.js';
import './PropertyDetail.css';

function toYmd(date) {
  if (!date || Number.isNaN(date.getTime())) return '';
  return format(date, 'yyyy-MM-dd');
}

export function PropertyDetail() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, isAuthenticated, openAuthModal } = useAuth();
  const { isFavorite, toggleFavorite } = useFavorites();
  const {
    plan,
    setVenue,
    addService,
    removeService,
    setPackage,
    clearPackage,
    isServiceInPlan,
    openDrawer,
  } = useEventPlan();
  const { showToast } = useToast();

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState(0);
  const [amenitiesModalOpen, setAmenitiesModalOpen] = useState(false);
  const [messageModalOpen, setMessageModalOpen] = useState(false);
  const [reviewPage, setReviewPage] = useState(1);

  const todayDate = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);
  const todayStr = useMemo(() => toInputDateFormat(todayDate), [todayDate]);
  const maxDateStr = useMemo(() => {
    const d = new Date(todayDate);
    d.setDate(d.getDate() + 90);
    return toInputDateFormat(d);
  }, [todayDate]);

  const [checkIn, setCheckIn] = useState(() => searchParams.get('from') || plan.startDate || '');
  const [checkOut, setCheckOut] = useState(() => searchParams.get('to') || plan.endDate || '');
  const [guestsCount, setGuestsCount] = useState(() => {
    const raw = Number(searchParams.get('guests') || plan.guestCount || 0);
    return Number.isFinite(raw) && raw > 0 ? String(Math.floor(raw)) : '';
  });

  const {
    data: property,
    isLoading: isPropertyLoading,
    isError: isPropertyError,
    error: propertyError,
  } = useQuery({
    queryKey: ['property', id],
    queryFn: () => propertiesApi.getPropertyById(id),
    enabled: Boolean(id),
  });

  useDocumentTitle(property?.title || 'Venue Details');

  const { data: hostProfile, isLoading: isHostLoading } = useQuery({
    queryKey: ['host', 'public', property?.host_id],
    queryFn: () => usersApi.getPublicHostProfile(property.host_id),
    enabled: Boolean(property?.host_id),
    retry: false,
  });

  const calendarWindow = useMemo(() => {
    const end = new Date(todayDate);
    end.setDate(end.getDate() + 60);
    return {
      fromIso: toIsoWithLocalOffset(todayStr, false),
      toIso: toIsoWithLocalOffset(toInputDateFormat(end), true),
    };
  }, [todayDate, todayStr]);

  const { data: calendarAvailability } = useQuery({
    queryKey: ['property-availability-calendar', id, calendarWindow.fromIso],
    queryFn: () =>
      propertiesApi.getPropertyAvailability(id, calendarWindow.fromIso, calendarWindow.toIso),
    enabled: Boolean(id && property),
    retry: false,
  });

  const dateValidation = useMemo(() => {
    if (!checkIn || !checkOut) {
      return { isValid: false, error: null };
    }
    const check = validateDateRange(checkIn, checkOut);
    if (!check.valid) {
      return { isValid: false, error: check.error };
    }
    return {
      isValid: true,
      error: null,
      fromIso: toIsoWithLocalOffset(checkIn, false),
      toIso: toIsoWithLocalOffset(checkOut, true),
      daysCount: check.days,
    };
  }, [checkIn, checkOut]);

  const {
    data: availability,
    isLoading: isAvailLoading,
    isError: isAvailError,
    error: availError,
  } = useQuery({
    queryKey: ['property-availability', id, dateValidation.fromIso, dateValidation.toIso],
    queryFn: () =>
      propertiesApi.getPropertyAvailability(id, dateValidation.fromIso, dateValidation.toIso),
    enabled: Boolean(id && dateValidation.isValid && dateValidation.fromIso && dateValidation.toIso),
  });

  const unavailableRanges = useMemo(
    () => availability?.unavailable_ranges || [],
    [availability?.unavailable_ranges],
  );
  const isAvailable = dateValidation.isValid && !isAvailLoading && unavailableRanges.length === 0;
  const hasConflict = dateValidation.isValid && !isAvailLoading && unavailableRanges.length > 0;

  const disabledCalendarMatchers = useMemo(() => {
    const matchers = [{ before: todayDate }];
    const ranges = [
      ...(calendarAvailability?.unavailable_ranges || []),
      ...unavailableRanges,
    ];
    for (const r of ranges) {
      if (r.start && r.end) {
        const from = new Date(r.start);
        const to = new Date(r.end);
        if (!Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime())) {
          matchers.push({ from, to });
        }
      }
    }
    return matchers;
  }, [todayDate, calendarAvailability, unavailableRanges]);

  const canPreviewVenue = Boolean(
    isAuthenticated &&
      user?.role === 'CUSTOMER' &&
      property?.id &&
      dateValidation.isValid &&
      !hasConflict &&
      dateValidation.daysCount <= 30,
  );

  const { data: venuePreview, isFetching: previewFetching } = useQuery({
    queryKey: [
      'orders',
      'preview',
      'venue-card',
      property?.id,
      dateValidation.fromIso,
      dateValidation.toIso,
      guestsCount || 1,
    ],
    queryFn: () =>
      ordersApi.previewOrder({
        property_id: property.id,
        during: { start: dateValidation.fromIso, end: dateValidation.toIso },
        guest_count: Math.min(
          property.capacity || 2000,
          Math.max(1, Number(guestsCount) || 1),
        ),
        services: [],
      }),
    enabled: canPreviewVenue,
    staleTime: 15_000,
    retry: false,
  });

  const { data: venueRecommendations } = useQuery({
    queryKey: ['property-recommendations', id],
    queryFn: () => propertiesApi.getPropertyRecommendations(id),
    enabled: Boolean(id && property),
    staleTime: 60_000,
    retry: false,
  });

  const { data: recServicesData } = useQuery({
    queryKey: ['services', 'recommended-for-venue'],
    queryFn: () => servicesApi.searchServices({ sort: 'rating_desc', limit: 6 }),
    enabled: Boolean(property),
    staleTime: 60_000,
    retry: false,
  });

  const { data: packagesData } = useQuery({
    queryKey: ['packages', 'public'],
    queryFn: () => packagesApi.listPackages({ limit: 4 }),
    enabled: Boolean(property),
    staleTime: 60_000,
    retry: false,
  });

  const { data: similarProperties } = useQuery({
    queryKey: ['property-similar', id],
    queryFn: () => propertiesApi.getSimilarProperties(id, 6),
    enabled: Boolean(id && property),
    staleTime: 60_000,
    retry: false,
  });

  const {
    data: reviewsData,
    isLoading: isReviewsLoading,
    isError: isReviewsError,
  } = useQuery({
    queryKey: ['property-reviews', id, reviewPage],
    queryFn: () => reviewsApi.getPropertyReviews(id, { page: reviewPage, limit: 6 }),
    enabled: Boolean(id && property),
    retry: false,
  });

  const checkInInputId = useId();
  const checkOutInputId = useId();
  const guestsInputId = useId();
  const timeZone = getUserTimeZone();

  if (isPropertyLoading) {
    return (
      <div className="container venue-page">
        <Skeleton variant="card" style={{ maxWidth: 680 }} />
      </div>
    );
  }

  if (isPropertyError || !property) {
    return (
      <div className="container venue-page" style={{ maxWidth: 620 }}>
        <ErrorMessage
          title="Venue not found"
          message={propertyError?.message || 'This venue is not available or does not exist.'}
          requestId={propertyError?.requestId}
        />
        <div style={{ marginTop: '1rem' }}>
          <Link to="/properties" className="btn btn-outline">
            Return to venues
          </Link>
        </div>
      </div>
    );
  }

  const images =
    Array.isArray(property.images) && property.images.length > 0
      ? property.images
      : property.cover_image_url
        ? [{ url: property.cover_image_url, srcset: property.cover_image_srcset || null }]
        : [];
  const mosaicImages = images.slice(0, 5);
  const mosaicClass =
    mosaicImages.length <= 1
      ? 'mosaic-single'
      : mosaicImages.length < 4
        ? 'mosaic-few'
        : '';

  const amenities = Array.isArray(property.amenities) ? property.amenities : [];
  const highlights = Array.isArray(property.highlights) ? property.highlights : [];
  const eventTypes = Array.isArray(property.supported_event_types)
    ? property.supported_event_types
    : [];
  const ratingCount = Number(reviewsData?.summary?.rating_count ?? property.rating_count ?? 0);
  const ratingAvg = Number(reviewsData?.summary?.rating_avg ?? property.rating_avg ?? 0);
  const reviewsList = reviewsData?.reviews || [];
  const reviewsPagination = reviewsData?.pagination || { page: 1, totalPages: 1 };
  const recServices = recServicesData?.services || [];
  const recPackages = packagesData?.packages || [];
  const fav = isFavorite('PROPERTY', property.id, property.is_favorite);
  const guestFav = isGuestFavourite({ rating_avg: ratingAvg, rating_count: ratingCount });

  const selectedCalendarRange = {
    from: checkIn ? parseISO(checkIn) : undefined,
    to: checkOut ? parseISO(checkOut) : undefined,
  };

  const syncVenueToPlan = () => {
    setVenue(property, {
      startDate: checkIn || plan.startDate,
      endDate: checkOut || plan.endDate,
      guestCount: guestsCount ? Number(guestsCount) : plan.guestCount,
    });
  };

  const handleAddToPlan = () => {
    syncVenueToPlan();
    showToast(`Added "${property.title}" to your event plan`, { variant: 'success' });
    openDrawer();
  };

  const handleStartBooking = () => {
    syncVenueToPlan();
    const qs = buildDateGuestQuery({
      from: checkIn && checkOut ? checkIn : '',
      to: checkIn && checkOut ? checkOut : '',
      guests: guestsCount ? Number(guestsCount) : undefined,
    });
    if (!isAuthenticated) {
      openAuthModal({
        mode: 'login',
        message: 'Log in as a customer to customize services and reserve this venue.',
        pendingAction: () => navigate(`/book/${property.id}${qs}`),
      });
      return;
    }
    navigate(`/book/${property.id}${qs}`);
  };

  const handleQuickToggleService = (svc) => {
    syncVenueToPlan();
    if (isServiceInPlan(svc.id)) {
      removeService(svc.id);
      showToast(`Removed "${svc.title}" from your event plan`, { variant: 'info' });
    } else {
      addService(svc, { slot: checkIn || plan.startDate || undefined });
      showToast(`Added "${svc.title}" to your event plan`, { variant: 'success' });
    }
  };

  const handleQuickTogglePackage = (pkg) => {
    syncVenueToPlan();
    if (plan.selectedPackage?.id === pkg.id) {
      clearPackage();
      showToast(`Removed package "${pkg.name}"`, { variant: 'info' });
    } else {
      setPackage(pkg);
      showToast(`Added package "${pkg.name}" to your event plan`, { variant: 'success' });
    }
  };

  const handleOpenMessageHost = () => {
    if (isAuthenticated && user?.id === property.host_id) {
      showToast('This is your own venue listing — view guest inquiries in Messages.', {
        variant: 'info',
      });
      return;
    }
    if (!isAuthenticated) {
      openAuthModal({
        mode: 'login',
        message: 'Log in to message this host directly about timings, tours, or setup.',
        pendingAction: () => setMessageModalOpen(true),
      });
      return;
    }
    setMessageModalOpen(true);
  };

  const handleAddSetupToPlan = (selectedServices, eventType) => {
    syncVenueToPlan();
    for (const svc of selectedServices) {
      if (!isServiceInPlan(svc.id)) {
        addService(svc, { slot: checkIn || plan.startDate || undefined });
      }
    }
    showToast(
      `Added ${selectedServices.length} recommended ${formatSlugLabel(eventType).toLowerCase()} service${selectedServices.length === 1 ? '' : 's'} to your event plan`,
      { variant: 'success' },
    );
    openDrawer();
  };

  const handleApplySetupAndBook = (selectedServices) => {
    syncVenueToPlan();
    for (const svc of selectedServices) {
      if (!isServiceInPlan(svc.id)) {
        addService(svc, { slot: checkIn || plan.startDate || undefined });
      }
    }
    handleStartBooking();
  };

  return (
    <div className="container venue-page">
      <div className="venue-breadcrumb-row">
        <Link to="/properties" className="venue-back-link">
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Back to all venues</span>
        </Link>
      </div>

      {/* Title & quick actions */}
      <div className="venue-header-block">
        <div>
          <h1 className="venue-title">{property.title}</h1>
          <div className="venue-sub-meta">
            <Rating avg={ratingAvg} count={ratingCount} />
            {guestFav && (
              <Badge variant="teal">
                <Award size={12} aria-hidden="true" />
                Guest favourite
              </Badge>
            )}
            <span>
              <MapPin size={14} style={{ verticalAlign: '-2px', marginRight: 3 }} aria-hidden="true" />
              {property.city || property.location}
              {property.state ? `, ${property.state}` : ''}
            </span>
            <span>·</span>
            <span>{property.capacity} guests</span>
          </div>
        </div>

        <div className="venue-header-actions">
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={handleOpenMessageHost}
          >
            <MessageSquare size={15} aria-hidden="true" />
            <span>Message host</span>
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() =>
              toggleFavorite('PROPERTY', property.id, {
                currentHint: property.is_favorite,
                label: property.title,
              })
            }
            aria-pressed={fav}
          >
            <Heart
              size={15}
              aria-hidden="true"
              style={fav ? { color: 'var(--color-coral)', fill: 'var(--color-coral)' } : undefined}
            />
            <span>{fav ? 'Saved' : 'Save'}</span>
          </button>
        </div>
      </div>

      {/* Photo Mosaic + Full-Screen Gallery trigger */}
      {mosaicImages.length > 0 && (
        <section className={`venue-mosaic ${mosaicClass}`} aria-label="Venue photos">
          {mosaicImages.map((img, idx) => (
            <button
              key={img.id || img.url || idx}
              type="button"
              className={`venue-mosaic-tile ${idx === 0 ? 'venue-mosaic-tile-main' : ''}`}
              onClick={() => {
                setLightboxIdx(idx);
                setLightboxOpen(true);
              }}
              aria-label={`Open photo ${idx + 1} of ${images.length}`}
            >
              <ResponsiveImage
                src={img.url}
                srcSet={img.srcset || null}
                sizes={idx === 0 ? '(max-width: 768px) 100vw, 60vw' : '25vw'}
                width={idx === 0 ? 960 : 480}
                height={idx === 0 ? 640 : 320}
                loading={idx === 0 ? 'eager' : 'lazy'}
                fetchPriority={idx === 0 ? 'high' : undefined}
                alt={idx === 0 ? property.title : `${property.title} view ${idx + 1}`}
                className="venue-mosaic-img"
              />
            </button>
          ))}

          {images.length > 1 && (
            <button
              type="button"
              className="venue-show-photos-btn"
              onClick={() => {
                setLightboxIdx(0);
                setLightboxOpen(true);
              }}
            >
              <Images size={15} aria-hidden="true" />
              <span>Show all {images.length} photos</span>
            </button>
          )}
        </section>
      )}

      {/* Main layout: Left details + Right sticky booking panel */}
      <div className="venue-layout">
        <div className="venue-main">
          {/* Host card linking to /hosts/:id (reserve height while host loads to prevent CLS) */}
          {hostProfile ? (
            <Link to={`/hosts/${hostProfile.id}`} className="venue-host-card">
              <div className="venue-host-left">
                <Avatar src={hostProfile.avatar_url} name={hostProfile.first_name} size="md" />
                <div>
                  <div className="venue-host-name">Hosted by {hostProfile.first_name}</div>
                  <div className="venue-host-meta">
                    {hostProfile.listing_count}{' '}
                    {hostProfile.listing_count === 1 ? 'venue' : 'venues'}
                    {hostProfile.member_since
                      ? ` · Hosting since ${formatDate(hostProfile.member_since, {
                          month: 'short',
                          year: 'numeric',
                        })}`
                      : ''}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Rating avg={hostProfile.rating_avg} count={hostProfile.rating_count} />
                <ArrowRight size={16} aria-hidden="true" />
              </div>
            </Link>
          ) : property?.host_id && isHostLoading ? (
            <div className="venue-host-card" aria-hidden="true" style={{ minHeight: '76px' }}>
              <Skeleton variant="text" height="1.25rem" width="45%" />
            </div>
          ) : null}

          {/* Key facts & Description */}
          <section className="venue-section" aria-labelledby="venue-about-heading">
            <h2 id="venue-about-heading" className="venue-section-title">
              About this property
            </h2>

            <div className="venue-facts-grid">
              <div className="venue-fact-pill">
                <Building2 size={17} color="var(--color-teal)" aria-hidden="true" />
                <span>{formatSlugLabel(property.property_type || 'villa')}</span>
              </div>
              <div className="venue-fact-pill">
                <Users size={17} color="var(--color-teal)" aria-hidden="true" />
                <span>Up to {property.capacity} guests</span>
              </div>
              <div className="venue-fact-pill">
                <MapPin size={17} color="var(--color-teal)" aria-hidden="true" />
                <span>{property.city || property.location}</span>
              </div>
            </div>

            <p style={{ margin: 0, lineHeight: 1.65, color: 'var(--color-ink-muted)' }}>
              {property.description}
            </p>

            {(highlights.length > 0 || eventTypes.length > 0) && (
              <div className="venue-highlights-list">
                {eventTypes.map((evt) => (
                  <Badge key={evt} variant="teal">
                    {formatSlugLabel(evt)}
                  </Badge>
                ))}
                {highlights.map((h) => (
                  <Badge key={h} variant="default">
                    {h}
                  </Badge>
                ))}
              </div>
            )}
          </section>

          {/* Interactive "Experience the Venue": Space Walkthrough, Sample Flow & Practical Logistics */}
          <VenueExperienceSection
            property={property}
            images={images}
            onOpenLightbox={(idx) => {
              setLightboxIdx(idx);
              setLightboxOpen(true);
            }}
            onMessageHost={handleOpenMessageHost}
          />

          {/* Saffron "Ready-to-book pre-selected setup" USP section (venue-curated) */}
          {venueRecommendations?.active_setup ? (
            <VenuePreselectedSetup
              property={property}
              recommendations={venueRecommendations}
              selectedPackageId={plan.selectedPackage?.id || null}
              onApplySetupAndBook={handleApplySetupAndBook}
              onAddSetupToPlan={handleAddSetupToPlan}
              onTogglePackage={handleQuickTogglePackage}
            />
          ) : (recServices.length > 0 || recPackages.length > 0) && (
            <section className="venue-section" aria-labelledby="venue-complete-heading">
              <div className="complete-event-box">
                <div className="complete-event-head">
                  <div>
                    <Badge variant="saffron-solid">
                      <Sparkles size={12} aria-hidden="true" />
                      One booking · Add verified event services
                    </Badge>
                    <h2 id="venue-complete-heading" className="complete-event-title">
                      Complete your event at {property.title}
                    </h2>
                  </div>
                  <Button variant="teal" className="btn-sm" onClick={handleStartBooking}>
                    Open full services builder
                  </Button>
                </div>

                {recPackages.length > 0 && (
                  <div className="complete-event-grid">
                    {recPackages.slice(0, 2).map((pkg) => {
                      const active = plan.selectedPackage?.id === pkg.id;
                      return (
                        <div key={pkg.id} className="complete-event-mini-card">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', marginBottom: 4 }}>
                              <Package size={14} aria-hidden="true" />
                              <span style={{ fontSize: 'var(--font-size-xs)', fontWeight: 600 }}>
                                {(pkg.services || []).length}-service package
                              </span>
                            </div>
                            <div className="plan-item-title">{pkg.name}</div>
                            <div className="plan-item-meta">
                              Bundle services: {formatMoney(pkg.total_amount_minor)}
                            </div>
                          </div>
                          <Button
                            variant={active ? 'secondary' : 'saffron'}
                            className="btn-sm"
                            onClick={() => handleQuickTogglePackage(pkg)}
                          >
                            {active ? (
                              <>
                                <CheckCircle2 size={14} aria-hidden="true" />
                                <span>Added</span>
                              </>
                            ) : (
                              <>
                                <Plus size={14} aria-hidden="true" />
                                <span>Add</span>
                              </>
                            )}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {recServices.length > 0 && (
                  <div className="complete-event-grid">
                    {recServices.slice(0, 4).map((svc) => {
                      const added = isServiceInPlan(svc.id);
                      const meta = getServiceCategoryMeta(svc.category);
                      return (
                        <div key={svc.id} className="complete-event-mini-card">
                          <div className="complete-event-mini-left">
                            {svc.cover_image_url && (
                              <ResponsiveImage
                                src={svc.cover_image_url}
                                srcSet={svc.cover_image_srcset || null}
                                sizes="48px"
                                width={48}
                                height={48}
                                alt={svc.title}
                                className="complete-event-thumb"
                              />
                            )}
                            <div style={{ minWidth: 0 }}>
                              <Link
                                to={`/services/${svc.id}`}
                                className="plan-item-title"
                                style={{ display: 'block', textDecoration: 'none' }}
                              >
                                {svc.title}
                              </Link>
                              <div className="plan-item-meta">
                                {meta.shortLabel} · {formatMoney(svc.price_minor)}
                              </div>
                            </div>
                          </div>
                          <Button
                            variant={added ? 'secondary' : 'saffron'}
                            className="btn-sm"
                            onClick={() => handleQuickToggleService(svc)}
                          >
                            {added ? 'Added' : 'Add'}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Amenities with "Show all amenities" modal */}
          {amenities.length > 0 && (
            <section className="venue-section" aria-labelledby="venue-amenities-heading">
              <h2 id="venue-amenities-heading" className="venue-section-title">
                What this venue offers
              </h2>
              <div className="venue-amenities-grid">
                {amenities.slice(0, 8).map((am) => (
                  <div key={am} className="venue-amenity-item">
                    <Check size={16} color="var(--color-teal)" aria-hidden="true" />
                    <span>{am}</span>
                  </div>
                ))}
              </div>
              {amenities.length > 6 && (
                <Button
                  variant="outline"
                  className="btn-sm"
                  onClick={() => setAmenitiesModalOpen(true)}
                >
                  Show all {amenities.length} amenities
                </Button>
              )}
            </section>
          )}

          {/* Availability month calendar */}
          <section className="venue-section" aria-labelledby="venue-calendar-heading">
            <h2 id="venue-calendar-heading" className="venue-section-title">
              Select event dates
            </h2>
            <p className="plan-item-meta" style={{ margin: '0 0 0.75rem' }}>
              Unavailable or booked days are disabled. Pick start and end dates to sync with your
              booking panel.
            </p>
            <div className="venue-calendar-box">
              <DayPicker
                mode="range"
                numberOfMonths={2}
                selected={selectedCalendarRange}
                disabled={disabledCalendarMatchers}
                onSelect={(range) => {
                  setCheckIn(range?.from ? toYmd(range.from) : '');
                  setCheckOut(range?.to ? toYmd(range.to) : '');
                }}
              />
            </div>
          </section>

          {/* Map */}
          {property.latitude !== null &&
            property.latitude !== undefined &&
            property.longitude !== null &&
            property.longitude !== undefined && (
              <section className="venue-section" aria-labelledby="venue-map-heading">
                <h2 id="venue-map-heading" className="venue-section-title">
                  Where you&rsquo;ll celebrate
                </h2>
                <p className="plan-item-meta" style={{ margin: '0 0 0.75rem' }}>
                  {property.city || property.location}
                  {property.state ? `, ${property.state}` : ''}
                </p>
                <VenueLocationMap
                  latitude={property.latitude}
                  longitude={property.longitude}
                  title={property.title}
                  city={property.city || property.location}
                />
              </section>
            )}

          {/* Verified Reviews */}
          <section className="venue-section" aria-labelledby="venue-reviews-heading">
            <h2 id="venue-reviews-heading" className="venue-section-title">
              Guest reviews
            </h2>
            <div className="venue-reviews-summary">
              <Rating avg={ratingAvg} count={ratingCount} />
              <span className="plan-item-meta">
                {ratingCount > 0
                  ? `${ratingCount} verified ${ratingCount === 1 ? 'review' : 'reviews'} from completed bookings`
                  : 'No reviews yet — be the first to celebrate here!'}
              </span>
            </div>

            {isReviewsLoading ? (
              <Spinner size="sm" />
            ) : isReviewsError ? (
              <p className="plan-item-meta">Reviews are temporarily unavailable.</p>
            ) : reviewsList.length > 0 ? (
              <>
                <div className="venue-reviews-list">
                  {reviewsList.map((rev) => (
                    <article key={rev.id} className="venue-review-card">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ fontSize: 'var(--font-size-sm)' }}>
                          {rev.reviewer_first_name || rev.author_first_name || 'Verified guest'}
                        </strong>
                        <Rating avg={rev.rating} count={1} showCount={false} />
                      </div>
                      <p style={{ margin: 0, fontSize: 'var(--font-size-sm)', color: 'var(--color-ink-muted)', lineHeight: 1.5 }}>
                        {rev.comment || 'Great experience.'}
                      </p>
                      <span className="plan-item-meta">{formatDate(rev.created_at)}</span>
                    </article>
                  ))}
                </div>

                {reviewsPagination.totalPages > 1 && (
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginTop: '1rem' }}>
                    <Button
                      variant="outline"
                      className="btn-sm"
                      disabled={reviewPage <= 1}
                      onClick={() => setReviewPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <span className="plan-item-meta">
                      Page {reviewPage} of {reviewsPagination.totalPages}
                    </span>
                    <Button
                      variant="outline"
                      className="btn-sm"
                      disabled={reviewPage >= reviewsPagination.totalPages}
                      onClick={() => setReviewPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                )}
              </>
            ) : null}
          </section>
        </div>

        {/* Sticky Right Rail: Booking Panel + Saffron Quick Services */}
        <aside className="venue-sidebar" aria-label="Booking and Availability">
          <div className="venue-booking-card">
            <div className="venue-price-head">
              <div>
                <span className="venue-price-big">{formatMoney(property.pricing_minor)}</span>
                <span style={{ color: 'var(--color-ink-muted)', fontSize: 'var(--font-size-sm)' }}>
                  {' '}
                  / day
                </span>
              </div>
              <Rating avg={ratingAvg} count={ratingCount} showCount={false} />
            </div>

            <div className="venue-date-inputs">
              <div className="auth-field">
                <label htmlFor={checkInInputId} className="auth-label">
                  Check-in
                </label>
                <input
                  id={checkInInputId}
                  type="date"
                  className="auth-input"
                  min={todayStr}
                  max={maxDateStr}
                  value={checkIn}
                  onChange={(e) => setCheckIn(e.target.value)}
                />
              </div>

              <div className="auth-field">
                <label htmlFor={checkOutInputId} className="auth-label">
                  Check-out
                </label>
                <input
                  id={checkOutInputId}
                  type="date"
                  className="auth-input"
                  min={checkIn || todayStr}
                  max={maxDateStr}
                  value={checkOut}
                  onChange={(e) => setCheckOut(e.target.value)}
                />
              </div>
            </div>

            <div className="auth-field">
              <label htmlFor={guestsInputId} className="auth-label">
                Guests
              </label>
              <input
                id={guestsInputId}
                type="number"
                min="1"
                max={property.capacity || 2000}
                className="auth-input"
                value={guestsCount}
                onChange={(e) => setGuestsCount(e.target.value)}
                placeholder={`Up to ${property.capacity} guests`}
              />
            </div>

            <p className="plan-item-meta" style={{ margin: 0 }}>
              All dates and times are shown in your local time zone ({timeZone}). Calendar
              availability is indicative and secured upon reservation hold.
            </p>

            {dateValidation.error && (
              <div className="venue-avail-pill venue-avail-conflict" role="alert">
                {dateValidation.error}
              </div>
            )}

            {isAvailLoading && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Spinner size="sm" />
                <span className="plan-item-meta">Checking availability…</span>
              </div>
            )}

            {isAvailError && (
              <ErrorMessage
                message={availError?.message || 'Could not verify dates.'}
                requestId={availError?.requestId}
              />
            )}

            {isAvailable && (
              <div className="venue-avail-pill venue-avail-ok" role="status">
                <strong>Available:</strong> Selected dates are open for booking.
              </div>
            )}

            {hasConflict && (
              <div className="venue-avail-pill venue-avail-conflict" role="status">
                <strong>Dates Unavailable:</strong> Conflict with existing reservation:
                <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.1rem' }}>
                  {unavailableRanges.map((range, i) => (
                    <li key={i}>
                      {formatDate(range.start)} – {formatDate(range.end)} ({range.reason})
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {previewFetching && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Spinner size="sm" />
                <span className="plan-item-meta">Fetching server price preview…</span>
              </div>
            )}
            {venuePreview && (
              <div className="plan-total-box" style={{ padding: '0.75rem' }}>
                {(venuePreview.items || []).map((it, idx) => (
                  <div key={idx} className="plan-total-line">
                    <span>{it.explanation || it.title}</span>
                    <strong>{formatMoney(it.line_total_minor)}</strong>
                  </div>
                ))}
                <div className="plan-total-grand">
                  <span>Venue total</span>
                  <span>{formatMoney(venuePreview.total_amount_minor)}</span>
                </div>
              </div>
            )}

            <Button
              variant="coral"
              fullWidth
              onClick={handleStartBooking}
              disabled={hasConflict}
            >
              Reserve &amp; add services
            </Button>

            <Button
              variant="outline"
              fullWidth
              onClick={handleAddToPlan}
              disabled={hasConflict}
            >
              Add venue to event plan
            </Button>

            {isAuthenticated && user?.role !== 'CUSTOMER' && (
              <p className="plan-item-meta" style={{ margin: 0 }}>
                Signed in as {user.role}. Checkout is restricted to Customer accounts.
              </p>
            )}
          </div>

          {recServices.length > 0 && (
            <div className="venue-sidebar-complete" aria-label="Recommended event services">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Badge variant="saffron-solid">
                  <Sparkles size={12} aria-hidden="true" />
                  Complete your event
                </Badge>
                <span className="plan-item-meta">1-click add</span>
              </div>
              {recServices.slice(0, 3).map((svc) => {
                const added = isServiceInPlan(svc.id);
                return (
                  <div key={svc.id} className="venue-sidebar-rec-row">
                    <div style={{ minWidth: 0 }}>
                      <Link
                        to={`/services/${svc.id}`}
                        className="plan-item-title"
                        style={{ display: 'block', textDecoration: 'none' }}
                      >
                        {svc.title}
                      </Link>
                      <div className="plan-item-meta">
                        {formatMoney(svc.price_minor)}
                      </div>
                    </div>
                    <Button
                      variant={added ? 'secondary' : 'saffron'}
                      className="btn-sm"
                      onClick={() => handleQuickToggleService(svc)}
                    >
                      {added ? 'Added' : 'Add'}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      </div>

      {/* Similar venues carousel */}
      {Array.isArray(similarProperties) && similarProperties.length > 0 && (
        <div style={{ marginTop: '3rem' }}>
          <Carousel
            title="Similar venues nearby"
            label="similar venues"
            slideVariant="venue"
          >
            {similarProperties.map((sim) => (
              <div key={sim.id} className="carousel-slide">
                <VenueCard
                  venue={sim}
                  showServicesHint
                  priceSuffix="/ day"
                  dateParams={
                    checkIn && checkOut
                      ? { from: checkIn, to: checkOut, guests: guestsCount }
                      : null
                  }
                />
              </div>
            ))}
          </Carousel>
        </div>
      )}

      <Lightbox
        isOpen={lightboxOpen}
        images={images}
        activeIndex={lightboxIdx}
        onChangeIndex={setLightboxIdx}
        onClose={() => setLightboxOpen(false)}
        title={property.title}
      />

      <Modal
        isOpen={amenitiesModalOpen}
        onClose={() => setAmenitiesModalOpen(false)}
        title={`Amenities at ${property.title}`}
        size="md"
      >
        <div className="venue-amenities-grid">
          {amenities.map((am) => (
            <div key={am} className="venue-amenity-item">
              <Check size={16} color="var(--color-teal)" aria-hidden="true" />
              <span>{am}</span>
            </div>
          ))}
        </div>
      </Modal>

      <MessageComposerModal
        isOpen={messageModalOpen}
        onClose={() => setMessageModalOpen(false)}
        contextType="PROPERTY"
        contextId={property.id}
        contextTitle={property.title}
        recipientName={hostProfile?.first_name || property.host_name || 'Venue Host'}
        recipientAvatar={hostProfile?.avatar_url || null}
      />
    </div>
  );
}
