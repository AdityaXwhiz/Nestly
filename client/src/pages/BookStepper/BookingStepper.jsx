import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  Calendar,
  Users,
  Sparkles,
  Package,
  AlertTriangle,
  ShieldCheck,
  Clock,
  Minus,
  Plus,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { propertiesApi } from '../../api/properties.js';
import { servicesApi } from '../../api/services.js';
import { packagesApi } from '../../api/packages.js';
import { ordersApi } from '../../api/orders.js';
import { paymentsApi } from '../../api/payments.js';
import { useEventPlan } from '../../context/EventPlanContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatMoney } from '../../utils/money.js';
import {
  formatDate,
  toInputDateFormat,
  toIsoWithLocalOffset,
  getDatesInRange,
} from '../../utils/date.js';
import {
  computeTargetPerformanceNow,
  getRemainingSeconds,
  formatRemainingTime,
} from '../../utils/countdown.js';
import { getFriendlyErrorMessage } from '../../utils/errors.js';
import {
  EVENT_TYPES,
  SERVICE_CATEGORIES,
  getServiceCategoryMeta,
  formatSlugLabel,
} from '../../utils/catalog.js';
import {
  validateBookingDetails,
  validateBookingServices,
  computeOrderPayloadHash,
  getOrCreatePaymentIdempotencyKey,
} from './BookingState.js';
import { ResponsiveImage } from '../../components/common/ResponsiveImage.jsx';
import { Button } from '../../components/common/Button.jsx';
import { Badge } from '../../components/common/Badge.jsx';
import { Chip } from '../../components/common/Chip.jsx';
import { Rating } from '../../components/common/Rating.jsx';
import { Spinner } from '../../components/common/Spinner.jsx';
import { ErrorMessage } from '../../components/common/ErrorMessage.jsx';
import './BookingStepper.css';

function formatShortDay(ymd) {
  if (!ymd) return '';
  return formatDate(`${ymd}T00:00:00`, { day: 'numeric', month: 'short' });
}

/**
 * Services-First 3-Area Booking Builder + Post-Hold Idempotent Test-Mode Checkout.
 * Exported as both BookingBuilder and BookingStepper.
 */
export function BookingStepper() {
  const { id: propertyId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { plan, clearPlan } = useEventPlan();
  const { showToast } = useToast();

  // 1. Load venue details
  const {
    data: property,
    isLoading: isPropertyLoading,
    error: propertyError,
  } = useQuery({
    queryKey: ['property', propertyId],
    queryFn: () => propertiesApi.getPropertyById(propertyId),
    enabled: Boolean(propertyId),
  });

  useDocumentTitle(property ? `Book ${property.title}` : 'Booking Builder');

  // 2. Load active event services & curated packages
  const {
    data: servicesData,
    isLoading: isServicesLoading,
    isError: isServicesError,
    error: servicesError,
  } = useQuery({
    queryKey: ['services', 'builder-catalog'],
    queryFn: () => servicesApi.searchServices({ limit: 50, sort: 'rating_desc' }),
  });

  const { data: packagesData } = useQuery({
    queryKey: ['packages', 'builder-list'],
    queryFn: () => packagesApi.listPackages({ limit: 12 }),
    retry: false,
  });

  const availableServices = useMemo(
    () => servicesData?.services || servicesData?.items || [],
    [servicesData],
  );
  const packagesList = useMemo(() => packagesData?.packages || [], [packagesData]);

  // 3. Builder state (prefilled from URL params OR existing Event Plan)
  const defaultStart = toInputDateFormat(new Date(Date.now() + 2 * 86400000));
  const defaultEnd = toInputDateFormat(new Date(Date.now() + 4 * 86400000));

  const [phase, setPhase] = useState('build'); // 'build' | 'checkout'
  const [startDate, setStartDate] = useState(
    () => searchParams.get('from') || plan.startDate || defaultStart,
  );
  const [endDate, setEndDate] = useState(
    () => searchParams.get('to') || plan.endDate || defaultEnd,
  );
  const [guestCount, setGuestCount] = useState(() => {
    const raw = Number(searchParams.get('guests') || plan.guestCount || 25);
    return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 25;
  });
  const [eventType, setEventType] = useState(
    () => searchParams.get('event_type') || plan.eventType || 'wedding',
  );

  // Pre-seed selected services & package from Event Plan context
  const [selectedServices, setSelectedServices] = useState(() =>
    (plan.services || []).map((s) => ({
      serviceId: s.serviceId,
      title: s.title,
      category: s.category,
      kind: s.kind,
      capacity: s.capacity || null,
      price_minor: s.price_minor,
      currency: s.currency || 'INR',
      provider_business_name: s.provider_business_name || null,
      quantity: s.quantity || 1,
      slot: s.kind === 'capacity' ? s.slot || searchParams.get('from') || plan.startDate || defaultStart : null,
    })),
  );
  const [selectedPackage, setSelectedPackage] = useState(() => plan.selectedPackage || null);
  const [packageServiceSlots, setPackageServiceSlots] = useState(
    () => plan.packageServiceSlots || {},
  );

  // Services marketplace filters (centre area)
  const [activeCategory, setActiveCategory] = useState('');
  const [serviceSearch, setServiceSearch] = useState('');
  const [kindFilter, setKindFilter] = useState('');

  // Order, Hold & Payment state
  const [order, setOrder] = useState(null);
  const [lastOrderPayloadHash, setLastOrderPayloadHash] = useState(null);
  const [targetPerfNow, setTargetPerfNow] = useState(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const [isPaying, setIsPaying] = useState(false);
  const [isSyncingTab, setIsSyncingTab] = useState(false);
  const [submittingError, setSubmittingError] = useState(null);
  const [fieldIssues, setFieldIssues] = useState([]);
  const [statusAnnouncement, setStatusAnnouncement] = useState('');

  const dateOptions = useMemo(() => {
    if (!startDate || !endDate || startDate > endDate) return [];
    return getDatesInRange(startDate, endDate);
  }, [startDate, endDate]);

  // Clamp guest count if property loads with lower capacity
  useEffect(() => {
    if (property?.capacity && guestCount > Number(property.capacity)) {
      setGuestCount(Number(property.capacity));
    }
  }, [property?.capacity, guestCount]);

  // Keep capacity service slots inside [startDate, endDate] when user edits dates
  useEffect(() => {
    if (dateOptions.length === 0) return;
    const validSet = new Set(dateOptions);
    setSelectedServices((prev) =>
      prev.map((s) => {
        if (s.kind !== 'capacity') return s;
        if (!s.slot || !validSet.has(s.slot)) {
          return { ...s, slot: dateOptions[0] };
        }
        return s;
      }),
    );
    if (selectedPackage) {
      setPackageServiceSlots((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const s of selectedPackage.services || []) {
          const sid = s.service_id || s.id;
          if (s.kind === 'capacity' && (!next[sid] || !validSet.has(next[sid]))) {
            next[sid] = dateOptions[0];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [dateOptions, selectedPackage]);

  // 4. Venue availability check for selected dates
  const { data: propAvailData, isFetching: isCheckingPropAvail } = useQuery({
    queryKey: ['property-avail', propertyId, startDate, endDate],
    queryFn: () =>
      propertiesApi.getPropertyAvailability(
        propertyId,
        toIsoWithLocalOffset(startDate, false),
        toIsoWithLocalOffset(endDate, true),
      ),
    enabled: Boolean(propertyId && startDate && endDate && startDate <= endDate),
  });

  const isPropertyAvailable = Array.isArray(propAvailData?.unavailable_ranges)
    ? propAvailData.unavailable_ranges.length === 0
    : propAvailData?.available_slots !== undefined
      ? propAvailData.available_slots > 0
      : true;

  // 5. Batch service availability check for all visible services over [startDate, endDate]
  const catalogServiceIds = useMemo(
    () => availableServices.map((s) => s.id).slice(0, 50),
    [availableServices],
  );

  const { data: svcAvailData } = useQuery({
    queryKey: ['services', 'availability', 'builder', catalogServiceIds.join(','), startDate, endDate],
    queryFn: () =>
      servicesApi.getServicesAvailability({
        ids: catalogServiceIds,
        from: startDate,
        to: endDate,
      }),
    enabled: Boolean(
      catalogServiceIds.length > 0 &&
        startDate &&
        endDate &&
        startDate <= endDate &&
        dateOptions.length <= 60,
    ),
    staleTime: 15_000,
    retry: false,
  });

  const serviceAvailMap = useMemo(() => {
    const map = new Map();
    for (const s of svcAvailData?.services || []) {
      map.set(s.id, s);
    }
    return map;
  }, [svcAvailData]);

  // 6. Build strict server payload (used by BOTH POST /orders/preview and POST /orders)
  const pkgServiceIdSet = useMemo(
    () => new Set((selectedPackage?.services || []).map((s) => s.service_id || s.id)),
    [selectedPackage],
  );

  const normalizedStandaloneServices = useMemo(
    () =>
      selectedServices
        .filter((s) => !pkgServiceIdSet.has(s.serviceId))
        .map((s) => ({
          service_id: s.serviceId,
          quantity: Math.max(1, parseInt(s.quantity, 10) || 1),
          ...(s.kind === 'capacity' ? { slot: s.slot || startDate } : {}),
        })),
    [selectedServices, pkgServiceIdSet, startDate],
  );

  const orderPayload = useMemo(() => {
    if (!propertyId || !startDate || !endDate || startDate > endDate) return null;
    const startIso = toIsoWithLocalOffset(startDate, false);
    const endIso = toIsoWithLocalOffset(endDate, true);
    if (!startIso || !endIso) return null;

    const payload = {
      property_id: propertyId,
      during: { start: startIso, end: endIso },
      guest_count: Math.max(1, parseInt(guestCount, 10) || 1),
      services: normalizedStandaloneServices,
    };

    if (selectedPackage?.id) {
      payload.package_id = selectedPackage.id;
      const capSlots = {};
      for (const s of selectedPackage.services || []) {
        const sid = s.service_id || s.id;
        if (s.kind === 'capacity') {
          capSlots[sid] = packageServiceSlots[sid] || startDate;
        }
      }
      if (Object.keys(capSlots).length > 0) {
        payload.package_service_slots = capSlots;
      }
    }

    return payload;
  }, [
    propertyId,
    startDate,
    endDate,
    guestCount,
    normalizedStandaloneServices,
    selectedPackage,
    packageServiceSlots,
  ]);

  const previewKey = useMemo(
    () => (orderPayload ? JSON.stringify(orderPayload) : null),
    [orderPayload],
  );

  // 7. Live authoritative SERVER price preview (POST /api/v1/orders/preview)
  const detailsCheck = useMemo(
    () =>
      validateBookingDetails({
        startDate,
        endDate,
        guestCount,
        propertyCapacity: property?.capacity,
      }),
    [startDate, endDate, guestCount, property?.capacity],
  );

  const {
    data: previewData,
    isFetching: isPreviewLoading,
    error: previewError,
  } = useQuery({
    queryKey: ['orders', 'preview', 'builder', previewKey],
    queryFn: () => ordersApi.previewOrder(orderPayload),
    enabled: Boolean(phase === 'build' && property && orderPayload && detailsCheck.isValid),
    staleTime: 10_000,
    retry: false,
  });

  // Group server preview service lines by provider
  const groupedPreviewServices = useMemo(() => {
    const groups = new Map();
    for (const item of previewData?.items || []) {
      if (item.resource_type !== 'SERVICE') continue;
      const providerLabel = item.provider_business_name || 'Nestly Event Services';
      if (!groups.has(providerLabel)) groups.set(providerLabel, []);
      groups.get(providerLabel).push(item);
    }
    return Array.from(groups.entries());
  }, [previewData]);

  const venuePreviewLine = useMemo(
    () => (previewData?.items || []).find((it) => it.resource_type === 'PROPERTY') || null,
    [previewData],
  );

  // 8. Monotonic countdown timer after Hold
  useEffect(() => {
    if (!targetPerfNow) return undefined;
    const tick = () => {
      const sec = getRemainingSeconds(targetPerfNow);
      setRemainingSeconds(sec);
      if (sec <= 0) {
        setStatusAnnouncement('Your reservation hold has expired.');
      }
    };
    tick();
    const interval = setInterval(tick, 500);
    return () => clearInterval(interval);
  }, [targetPerfNow]);

  // 9. Second-tab sync on window focus while on checkout screen
  const syncOrderFromServer = async () => {
    if (!order?.id) return;
    setIsSyncingTab(true);
    try {
      const fresh = await ordersApi.getOrderById(order.id);
      const freshOrder = fresh.order || fresh;
      setOrder(freshOrder);
      if (['CONFIRMED', 'PAYMENT_PENDING', 'FAILED'].includes(freshOrder.status)) {
        clearPlan();
        navigate(`/orders/${freshOrder.id}`);
      }
    } catch {
      // keep current UI
    } finally {
      setIsSyncingTab(false);
    }
  };

  // Service selection handlers
  const handleToggleService = (svc) => {
    setSelectedServices((prev) => {
      const exists = prev.find((s) => s.serviceId === svc.id);
      if (exists) {
        return prev.filter((s) => s.serviceId !== svc.id);
      }
      return [
        ...prev,
        {
          serviceId: svc.id,
          title: svc.title,
          category: svc.category,
          kind: svc.kind,
          capacity: svc.capacity || null,
          price_minor: svc.price_minor,
          currency: svc.currency || 'INR',
          provider_business_name: svc.provider_business_name || null,
          quantity: 1,
          slot: svc.kind === 'capacity' ? dateOptions[0] || startDate : null,
        },
      ];
    });
  };

  const handleUpdateQty = (serviceId, nextVal, maxCap = 100) => {
    const parsed = parseInt(nextVal, 10);
    const maxAllowed = Math.max(1, Number(maxCap) || 100);
    const qty = Number.isNaN(parsed) ? 1 : Math.min(maxAllowed, Math.max(1, parsed));
    setSelectedServices((prev) =>
      prev.map((s) => (s.serviceId === serviceId ? { ...s, quantity: qty } : s)),
    );
  };

  const handleUpdateSlot = (serviceId, slot) => {
    setSelectedServices((prev) =>
      prev.map((s) => (s.serviceId === serviceId ? { ...s, slot } : s)),
    );
  };

  const handleTogglePackage = (pkg) => {
    if (selectedPackage?.id === pkg.id) {
      setSelectedPackage(null);
      setPackageServiceSlots({});
      return;
    }
    const nextSlots = {};
    for (const s of pkg.services || []) {
      const sid = s.service_id || s.id;
      if (s.kind === 'capacity') {
        nextSlots[sid] = dateOptions[0] || startDate;
      }
    }
    setSelectedPackage(pkg);
    setPackageServiceSlots(nextSlots);
    showToast(`Applied "${pkg.name}" bundle`, { variant: 'success' });
  };

  // Reserve & Hold: Create Order (reusing unchanged hash) -> Hold Order -> Checkout screen
  const executeHold = async (orderObj, retryCount = 0) => {
    try {
      const holdRes = await ordersApi.holdOrder(orderObj.id);
      const targetPerf = computeTargetPerformanceNow(holdRes.hold_expires_at, holdRes.server_time);
      setTargetPerfNow(targetPerf);
      setRemainingSeconds(getRemainingSeconds(targetPerf));
      setOrder(orderObj);
      setPhase('checkout');
      setStatusAnnouncement('Reservation hold active. Complete test-mode payment before the timer expires.');
    } catch (err) {
      if (err.code === 'ORDER_NOT_HOLDABLE' && retryCount < 3) {
        setTimeout(async () => {
          try {
            const fresh = await ordersApi.getOrderById(orderObj.id);
            const freshOrder = fresh.order || fresh;
            setOrder(freshOrder);
            await executeHold(freshOrder, retryCount + 1);
          } catch {
            setSubmittingError(getFriendlyErrorMessage(err));
            setIsHolding(false);
          }
        }, 1000);
        return;
      }
      setSubmittingError(getFriendlyErrorMessage(err));
    } finally {
      setIsHolding(false);
    }
  };

  const handleReserveAndHold = async () => {
    setSubmittingError(null);
    setFieldIssues([]);

    if (!detailsCheck.isValid) {
      setSubmittingError(detailsCheck.errors[0]);
      return;
    }
    if (!isPropertyAvailable) {
      setSubmittingError('This venue is not available for the selected dates.');
      return;
    }

    const svcCheck = validateBookingServices({
      selectedServices: selectedServices.filter((s) => !pkgServiceIdSet.has(s.serviceId)),
      startDate,
      endDate,
    });
    if (!svcCheck.isValid) {
      setSubmittingError(svcCheck.errors[0]);
      return;
    }

    if (!orderPayload) {
      setSubmittingError('Please pick valid event dates to continue.');
      return;
    }

    setIsHolding(true);
    try {
      const currentHash = computeOrderPayloadHash({
        propertyId,
        startDate,
        endDate,
        guestCount,
        selectedServices: selectedServices.filter((s) => !pkgServiceIdSet.has(s.serviceId)),
        packageId: selectedPackage?.id || null,
        packageServiceSlots: selectedPackage?.id ? packageServiceSlots : null,
      });

      let activeOrder = order;
      if (!activeOrder || lastOrderPayloadHash !== currentHash) {
        const res = await ordersApi.createOrder(orderPayload);
        activeOrder = res.order || res;
        setOrder(activeOrder);
        setLastOrderPayloadHash(currentHash);
      }

      await executeHold(activeOrder, 0);
    } catch (err) {
      if ((err.code === 'ITEM_INVALID' || err.code === 'VALIDATION_ERROR') && err.details?.issues) {
        setFieldIssues(err.details.issues);
      }
      setSubmittingError(getFriendlyErrorMessage(err));
      setIsHolding(false);
    }
  };

  // Post-Hold Idempotent Test-Mode Payment (zero card data collected)
  const handlePayOrder = async () => {
    if (!order?.id || isPaying) return;
    if (remainingSeconds <= 0) {
      setSubmittingError('Reservation hold has expired. Return to the builder to create a fresh hold.');
      return;
    }

    setSubmittingError(null);
    setIsPaying(true);
    const idempotencyKey = getOrCreatePaymentIdempotencyKey(order.id);

    try {
      await paymentsApi.createPayment({
        orderId: order.id,
        idempotencyKey,
      });
      clearPlan();
      navigate(`/orders/${order.id}`);
    } catch (err) {
      if (err.code === 'PAYMENT_ALREADY_EXISTS' || err.status === 409) {
        clearPlan();
        navigate(`/orders/${order.id}`);
        return;
      }
      setSubmittingError(getFriendlyErrorMessage(err));
      setIsPaying(false);
    }
  };

  // Filter services in centre marketplace
  const filteredServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    return availableServices.filter((svc) => {
      if (activeCategory) {
        const cat = svc.category === 'music' ? 'music_and_dj' : svc.category;
        if (cat !== activeCategory) return false;
      }
      if (kindFilter && svc.kind !== kindFilter) return false;
      if (q) {
        const hay = `${svc.title || ''} ${svc.description || ''} ${svc.provider_business_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [availableServices, activeCategory, kindFilter, serviceSearch]);

  // Sort curated packages so ones matching selected eventType appear first
  const sortedPackages = useMemo(() => {
    return [...packagesList].sort((a, b) => {
      const aMatch = a.event_type === eventType ? 0 : 1;
      const bMatch = b.event_type === eventType ? 0 : 1;
      return aMatch - bMatch;
    });
  }, [packagesList, eventType]);

  if (isPropertyLoading) {
    return (
      <div className="container builder-page" style={{ textAlign: 'center', padding: '4rem 0' }}>
        <Spinner size="lg" />
        <p className="plan-item-meta" style={{ marginTop: '0.75rem' }}>
          Loading booking builder…
        </p>
      </div>
    );
  }

  if (propertyError || !property) {
    return (
      <div className="container builder-page" style={{ maxWidth: 640 }}>
        <ErrorMessage
          title="Venue not found"
          message={propertyError?.message || 'Unable to load venue details for booking.'}
        />
        <div style={{ marginTop: '1rem' }}>
          <Link to="/properties" className="btn btn-outline">
            Browse venues
          </Link>
        </div>
      </div>
    );
  }

  const todayStr = toInputDateFormat(new Date());

  return (
    <div className="container builder-page">
      {/* Screen-reader live region for hold & error announcements */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {statusAnnouncement}
      </div>

      {/* Header & progress indicator */}
      <div className="builder-header">
        <div>
          <Link to={`/properties/${property.id}`} className="venue-back-link">
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Back to {property.title}</span>
          </Link>
          <h1 className="builder-title">Book {property.title}</h1>
        </div>

        <ol className="builder-steps" aria-label="Booking progress">
          <li
            className={`builder-step-pill ${phase === 'checkout' ? 'is-done' : ''}`}
            aria-current={phase === 'build' ? 'step' : undefined}
          >
            <span>1. Build venue &amp; event services</span>
          </li>
          <li
            className="builder-step-pill"
            aria-current={phase === 'checkout' ? 'step' : undefined}
          >
            <span>2. Hold &amp; Pay (Test Mode)</span>
          </li>
        </ol>
      </div>

      {submittingError && (
        <div className="auth-banner auth-banner-error" role="alert" style={{ marginBottom: '1rem' }}>
          <strong>{submittingError}</strong>
          {fieldIssues.length > 0 && (
            <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.15rem' }}>
              {fieldIssues.map((iss, i) => (
                <li key={i}>{iss.message}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {phase === 'build' ? (
        <div className="builder-grid">
          {/* AREA 1 (LEFT): Venue, Dates & Guests */}
          <section className="builder-panel builder-panel-sticky" aria-label="Venue, dates and guests">
            <h2 className="builder-panel-title">
              <Calendar size={17} color="var(--color-teal)" aria-hidden="true" />
              Venue &amp; event details
            </h2>

            {property.cover_image_url && (
              <ResponsiveImage
                src={property.cover_image_url}
                srcSet={property.cover_image_srcset || null}
                sizes="320px"
                width={320}
                height={200}
                alt={property.title}
                className="builder-venue-thumb"
              />
            )}

            <div>
              <h3 className="builder-venue-name">{property.title}</h3>
              <p className="plan-item-meta" style={{ margin: '0.2rem 0 0' }}>
                {property.city || property.location} · {formatMoney(property.pricing_minor)} / day
              </p>
            </div>

            <div className="auth-field">
              <label htmlFor="builder-start" className="auth-label">
                Start Date
              </label>
              <input
                id="builder-start"
                type="date"
                min={todayStr}
                className="auth-input"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>

            <div className="auth-field">
              <label htmlFor="builder-end" className="auth-label">
                End Date
              </label>
              <input
                id="builder-end"
                type="date"
                min={startDate || todayStr}
                className="auth-input"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>

            {isCheckingPropAvail ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                <Spinner size="sm" />
                <span className="plan-item-meta">Checking venue availability…</span>
              </div>
            ) : !isPropertyAvailable ? (
              <div className="venue-avail-pill venue-avail-conflict" role="alert">
                Venue is unavailable for these dates. Choose another range.
              </div>
            ) : (
              <div className="venue-avail-pill venue-avail-ok">
                Venue available ({dateOptions.length}{' '}
                {dateOptions.length === 1 ? 'day' : 'days'})
              </div>
            )}

            <div className="auth-field">
              <label htmlFor="builder-guests" className="auth-label">
                <Users size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} aria-hidden="true" />
                Number of Guests (max {property.capacity})
              </label>
              <div className="builder-stepper-row">
                <button
                  type="button"
                  className="builder-qty-btn"
                  onClick={() => setGuestCount((g) => Math.max(1, g - 5))}
                  disabled={guestCount <= 1}
                  aria-label="Decrease guests"
                >
                  <Minus size={15} aria-hidden="true" />
                </button>
                <input
                  id="builder-guests"
                  type="number"
                  min="1"
                  max={property.capacity || 2000}
                  className="auth-input"
                  style={{ textAlign: 'center', width: '96px' }}
                  value={guestCount}
                  onChange={(e) => setGuestCount(Math.max(1, Number(e.target.value) || 1))}
                />
                <button
                  type="button"
                  className="builder-qty-btn"
                  onClick={() =>
                    setGuestCount((g) => Math.min(property.capacity || 2000, g + 5))
                  }
                  disabled={property.capacity && guestCount >= Number(property.capacity)}
                  aria-label="Increase guests"
                >
                  <Plus size={15} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="auth-field">
              <label htmlFor="builder-event-type" className="auth-label">
                Event type
              </label>
              <select
                id="builder-event-type"
                className="auth-input"
                value={eventType}
                onChange={(e) => setEventType(e.target.value)}
              >
                {EVENT_TYPES.map((evt) => (
                  <option key={evt.value} value={evt.value}>
                    {evt.label}
                  </option>
                ))}
              </select>
            </div>
          </section>

          {/* AREA 2 (CENTRE): Services Marketplace (USP Front & Centre) */}
          <section className="builder-services-area" aria-label="Add event services">
            <div className="builder-saffron-banner">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div>
                  <Badge variant="saffron-solid">
                    <Sparkles size={12} aria-hidden="true" />
                    Nestly USP · Add Event Services
                  </Badge>
                  <h2 style={{ margin: '0.35rem 0 0.15rem', fontSize: 'var(--font-size-xl)', fontWeight: 600 }}>
                    Recommended for a {formatSlugLabel(eventType).toLowerCase()}
                  </h2>
                  <p className="plan-item-meta" style={{ margin: 0 }}>
                    Add curated bundles or individual catering, decor, photography and DJ teams to
                    the exact same checkout.
                  </p>
                </div>
              </div>

              {/* One-click Curated Package Bundles */}
              {sortedPackages.length > 0 && (
                <div className="builder-packages-grid">
                  {sortedPackages.slice(0, 4).map((pkg) => {
                    const isSelected = selectedPackage?.id === pkg.id;
                    return (
                      <div
                        key={pkg.id}
                        className={`builder-package-card ${isSelected ? 'is-selected' : ''}`}
                        data-testid="builder-package-card"
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.4rem', alignItems: 'center' }}>
                          <Badge variant="saffron">
                            <Package size={12} aria-hidden="true" />
                            {(pkg.services || []).length} services
                          </Badge>
                          {pkg.event_type && (
                            <Badge variant="teal">{formatSlugLabel(pkg.event_type)}</Badge>
                          )}
                        </div>
                        <strong style={{ fontSize: 'var(--font-size-sm)' }}>{pkg.name}</strong>
                        <span className="plan-item-meta">
                          {(pkg.services || []).map((s) => s.title).join(' · ')}
                        </span>

                        {isSelected &&
                          (pkg.services || [])
                            .filter((s) => s.kind === 'capacity')
                            .map((s) => {
                              const sid = s.service_id || s.id;
                              return (
                                <div key={sid}>
                                  <label htmlFor={`builder-pkg-slot-${sid}`} className="plan-item-meta" style={{ display: 'block' }}>
                                    Day for {s.title}:
                                  </label>
                                  <select
                                    id={`builder-pkg-slot-${sid}`}
                                    className="plan-input-sm"
                                    value={packageServiceSlots[sid] || dateOptions[0] || ''}
                                    onChange={(e) =>
                                      setPackageServiceSlots((prev) => ({
                                        ...prev,
                                        [sid]: e.target.value,
                                      }))
                                    }
                                  >
                                    {dateOptions.map((d) => (
                                      <option key={d} value={d}>
                                        {d}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              );
                            })}

                        <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '0.4rem' }}>
                          <strong style={{ fontSize: 'var(--font-size-sm)' }}>
                            {formatMoney(pkg.total_amount_minor)}
                          </strong>
                          <Button
                            variant={isSelected ? 'secondary' : 'saffron'}
                            className="btn-sm"
                            onClick={() => handleTogglePackage(pkg)}
                          >
                            {isSelected ? 'Remove bundle' : 'Add bundle'}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Category Tabs & Search */}
            <div className="builder-panel" style={{ gap: '0.85rem' }}>
              <div className="builder-cat-bar" role="group" aria-label="Service category filter">
                <Chip
                  variant="saffron"
                  selected={!activeCategory}
                  onClick={() => setActiveCategory('')}
                >
                  All categories
                </Chip>
                {SERVICE_CATEGORIES.map((cat) => (
                  <Chip
                    key={cat.value}
                    variant="saffron"
                    selected={activeCategory === cat.value}
                    onClick={() =>
                      setActiveCategory(activeCategory === cat.value ? '' : cat.value)
                    }
                  >
                    {cat.shortLabel}
                  </Chip>
                ))}
              </div>

              <div className="builder-search-row">
                <label htmlFor="builder-svc-search" className="sr-only">
                  Search services
                </label>
                <input
                  id="builder-svc-search"
                  type="search"
                  className="services-search-input"
                  placeholder="Search catering, floral decor, photography, DJ…"
                  value={serviceSearch}
                  onChange={(e) => setServiceSearch(e.target.value)}
                />
                <label htmlFor="builder-svc-kind" className="sr-only">
                  Filter by service booking type
                </label>
                <select
                  id="builder-svc-kind"
                  className="services-filter-select"
                  value={kindFilter}
                  onChange={(e) => setKindFilter(e.target.value)}
                >
                  <option value="">All types</option>
                  <option value="exclusive">Exclusive</option>
                  <option value="capacity">Capacity / slot</option>
                </select>
              </div>

              {isServicesLoading ? (
                <Spinner size="md" />
              ) : isServicesError ? (
                <ErrorMessage
                  message={servicesError?.message || 'Unable to load services catalog.'}
                />
              ) : filteredServices.length === 0 ? (
                <p className="plan-item-meta" style={{ margin: 0 }}>
                  No services match that filter. Try clearing search or choosing another category.
                </p>
              ) : (
                <div className="builder-service-list">
                  {filteredServices.map((svc) => {
                    const selectedEntry = selectedServices.find((s) => s.serviceId === svc.id);
                    const inPackage = pkgServiceIdSet.has(svc.id);
                    const meta = getServiceCategoryMeta(svc.category);

                    // Check indicative day-by-day availability from GET /services/availability
                    const availInfo = serviceAvailMap.get(svc.id);
                    const restrictedDays = availInfo?.days || [];
                    const restrictedByDate = new Map(restrictedDays.map((d) => [d.date, d]));

                    const exclusiveBlockedDay =
                      svc.kind === 'exclusive'
                        ? restrictedDays.find((d) => d.available === false)
                        : null;

                    const allCapacityDaysFull =
                      svc.kind === 'capacity' &&
                      dateOptions.length > 0 &&
                      dateOptions.every((d) => restrictedByDate.get(d)?.available === false);

                    const currentSlot = selectedEntry?.slot || dateOptions[0] || startDate;
                    const currentSlotInfo =
                      svc.kind === 'capacity' ? restrictedByDate.get(currentSlot) : null;

                    const isBlocked = Boolean(exclusiveBlockedDay || allCapacityDaysFull);
                    const blockedReason = exclusiveBlockedDay
                      ? `Fully booked on ${formatShortDay(exclusiveBlockedDay.date)}`
                      : allCapacityDaysFull
                        ? 'Fully booked on all selected event days'
                        : null;

                    return (
                      <article
                        key={svc.id}
                        className={`service-select-card ${
                          selectedEntry || inPackage ? 'is-selected' : ''
                        } ${isBlocked ? 'is-unavailable' : ''}`}
                        data-testid="builder-service-card"
                      >
                        <div className="service-select-top">
                          <div className="service-select-left">
                            {svc.cover_image_url && (
                              <ResponsiveImage
                                src={svc.cover_image_url}
                                srcSet={svc.cover_image_srcset || null}
                                sizes="68px"
                                width={68}
                                height={54}
                                alt={svc.title}
                                className="service-select-thumb"
                              />
                            )}
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                                <Badge variant="saffron">{meta.shortLabel}</Badge>
                                <Badge variant="default">
                                  {svc.kind === 'capacity'
                                    ? `Capacity: ${svc.capacity}/day`
                                    : 'Exclusive'}
                                </Badge>
                                <Rating avg={svc.rating_avg} count={svc.rating_count} showCount={false} />
                              </div>
                              <h3 className="service-select-title">
                                <Link
                                  to={`/services/${svc.id}`}
                                  style={{ color: 'inherit', textDecoration: 'none' }}
                                >
                                  {svc.title}
                                </Link>
                              </h3>
                              <div className="plan-item-meta">
                                {svc.provider_business_name || 'Verified Nestly provider'} ·{' '}
                                <strong>{formatMoney(svc.price_minor)}</strong>
                                {svc.kind === 'capacity' ? ' / slot' : ' / day'}
                              </div>
                            </div>
                          </div>

                          <div style={{ flexShrink: 0 }}>
                            {inPackage ? (
                              <Badge variant="teal">
                                <CheckCircle2 size={12} aria-hidden="true" />
                                In bundle
                              </Badge>
                            ) : (
                              <Button
                                variant={selectedEntry ? 'secondary' : 'saffron'}
                                className="btn-sm"
                                disabled={isBlocked && !selectedEntry}
                                onClick={() => handleToggleService(svc)}
                              >
                                {selectedEntry ? 'Remove' : 'Add'}
                              </Button>
                            )}
                          </div>
                        </div>

                        {blockedReason && (
                          <div className="service-avail-warn" role="status">
                            <AlertTriangle size={14} aria-hidden="true" />
                            <span>{blockedReason}</span>
                          </div>
                        )}

                        {!blockedReason &&
                          svc.kind === 'capacity' &&
                          currentSlotInfo &&
                          (currentSlotInfo.available === false ? (
                            <div className="service-avail-warn" role="status">
                              <AlertTriangle size={14} aria-hidden="true" />
                              <span>Fully booked on {formatShortDay(currentSlot)} — pick another day</span>
                            </div>
                          ) : (
                            <div className="service-avail-low">
                              <span>
                                Only {currentSlotInfo.remaining} slot(s) remaining on{' '}
                                {formatShortDay(currentSlot)}
                              </span>
                            </div>
                          ))}

                        {selectedEntry && !inPackage && svc.kind === 'capacity' && (
                          <div className="service-select-controls">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <label htmlFor={`qty-${svc.id}`} className="plan-item-meta">
                                Quantity:
                              </label>
                              <button
                                type="button"
                                className="builder-qty-btn"
                                onClick={() =>
                                  handleUpdateQty(svc.id, Number(selectedEntry.quantity) - 1, svc.capacity)
                                }
                                disabled={Number(selectedEntry.quantity) <= 1}
                                aria-label={`Decrease quantity for ${svc.title}`}
                              >
                                <Minus size={14} aria-hidden="true" />
                              </button>
                              <input
                                id={`qty-${svc.id}`}
                                type="number"
                                min="1"
                                max={currentSlotInfo?.remaining ?? svc.capacity ?? 100}
                                value={selectedEntry.quantity}
                                onChange={(e) =>
                                  handleUpdateQty(
                                    svc.id,
                                    e.target.value,
                                    currentSlotInfo?.remaining ?? svc.capacity ?? 100,
                                  )
                                }
                                className="plan-input-sm"
                                style={{ width: '64px', textAlign: 'center' }}
                              />
                              <button
                                type="button"
                                className="builder-qty-btn"
                                onClick={() =>
                                  handleUpdateQty(
                                    svc.id,
                                    Number(selectedEntry.quantity) + 1,
                                    currentSlotInfo?.remaining ?? svc.capacity ?? 100,
                                  )
                                }
                                disabled={
                                  Number(selectedEntry.quantity) >=
                                  Number(currentSlotInfo?.remaining ?? svc.capacity ?? 100)
                                }
                                aria-label={`Increase quantity for ${svc.title}`}
                              >
                                <Plus size={14} aria-hidden="true" />
                              </button>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <label htmlFor={`slot-${svc.id}`} className="plan-item-meta">
                                Slot Date:
                              </label>
                              <select
                                id={`slot-${svc.id}`}
                                className="plan-input-sm"
                                style={{ width: 'auto' }}
                                value={selectedEntry.slot || dateOptions[0] || ''}
                                onChange={(e) => handleUpdateSlot(svc.id, e.target.value)}
                              >
                                {dateOptions.map((d) => {
                                  const dInfo = restrictedByDate.get(d);
                                  const dayFull = dInfo && dInfo.available === false;
                                  return (
                                    <option key={d} value={d} disabled={dayFull}>
                                      {d}
                                      {dayFull
                                        ? ' (Fully booked)'
                                        : dInfo
                                          ? ` (${dInfo.remaining} left)`
                                          : ''}
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* AREA 3 (RIGHT): Sticky Authoritative Server Summary */}
          <aside
            className="builder-panel builder-panel-sticky builder-summary-col"
            aria-label="Live server price summary"
            data-testid="builder-summary"
          >
            <h2 className="builder-panel-title">Price breakdown</h2>

            {isPreviewLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Spinner size="sm" />
                <span className="plan-item-meta">Calculating authoritative server total…</span>
              </div>
            ) : previewError ? (
              <div className="auth-banner auth-banner-error" role="alert">
                {previewError.details?.issues?.length > 0 ? (
                  previewError.details.issues.map((iss, i) => <div key={i}>{iss.message}</div>)
                ) : (
                  <div>{previewError.message || 'Could not calculate preview.'}</div>
                )}
              </div>
            ) : previewData ? (
              <>
                {/* Venue line */}
                {venuePreviewLine && (
                  <div>
                    <div className="builder-provider-label">Venue</div>
                    <div className="builder-summary-row" style={{ marginTop: '0.25rem' }}>
                      <div>
                        <strong>{venuePreviewLine.title}</strong>
                        <div className="builder-summary-explain">
                          {venuePreviewLine.explanation}
                        </div>
                      </div>
                      <strong>{formatMoney(venuePreviewLine.line_total_minor)}</strong>
                    </div>
                  </div>
                )}

                {/* Services grouped by provider */}
                {groupedPreviewServices.length > 0 ? (
                  groupedPreviewServices.map(([providerName, lines]) => (
                    <div key={providerName} className="builder-provider-group">
                      <div className="builder-provider-label">{providerName}</div>
                      {lines.map((line, idx) => (
                        <div key={`${line.resource_id}-${idx}`} className="builder-summary-row">
                          <div style={{ minWidth: 0 }}>
                            <div>
                              {line.title}{' '}
                              {line.from_package && (
                                <Badge variant="saffron">Package</Badge>
                              )}
                            </div>
                            <div className="builder-summary-explain">
                              {line.explanation}
                              {line.slot ? ` · ${line.slot}` : ''}
                            </div>
                          </div>
                          <strong>{formatMoney(line.line_total_minor)}</strong>
                        </div>
                      ))}
                    </div>
                  ))
                ) : (
                  <p className="plan-item-meta" style={{ margin: 0 }}>
                    No event services added yet — add catering, decor, photography or a package from
                    the centre column.
                  </p>
                )}

                <div className="builder-summary-total">
                  <span>Server total</span>
                  <span data-testid="builder-server-total">
                    {formatMoney(previewData.total_amount_minor)}
                  </span>
                </div>
                <span className="plan-item-meta">
                  Authoritative server price in {previewData.currency || 'INR'}. Locked upon
                  reservation hold.
                </span>
              </>
            ) : (
              <p className="plan-item-meta" style={{ margin: 0 }}>
                Select valid event dates to view the server-computed price breakdown.
              </p>
            )}

            <Button
              variant="coral"
              fullWidth
              loading={isHolding}
              disabled={!detailsCheck.isValid || !isPropertyAvailable || Boolean(previewError)}
              onClick={handleReserveAndHold}
            >
              Reserve and hold
            </Button>

            <p className="plan-item-meta" style={{ margin: 0, textAlign: 'center' }}>
              Places a temporary inventory hold before Test Mode payment.
            </p>
          </aside>
        </div>
      ) : (
        /* POST-HOLD CHECKOUT: Countdown Banner + Order Table + Idempotent Test-Mode Payment */
        <div className="checkout-panel-wrap" data-testid="post-hold-checkout">
          <div
            className={`hold-countdown-banner ${
              remainingSeconds <= 0
                ? 'is-expired'
                : remainingSeconds <= 120
                  ? 'is-urgent'
                  : ''
            }`}
            role="status"
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
              <Clock size={20} aria-hidden="true" />
              <div>
                <strong>
                  {remainingSeconds > 0
                    ? 'Inventory reserved & held for you'
                    : 'Your reservation hold has expired'}
                </strong>
                <div className="plan-item-meta" style={{ color: 'inherit' }}>
                  {remainingSeconds > 0
                    ? 'Complete payment before the timer runs out to confirm your venue and services.'
                    : 'Return to the builder to create a fresh hold.'}
                </div>
              </div>
            </div>
            <div className="hold-timer-digits" data-testid="hold-countdown">
              {formatRemainingTime(remainingSeconds)}
            </div>
          </div>

          <div className="builder-panel">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
              <h2 className="builder-panel-title">Order summary (locked price snapshot)</h2>
              <Button
                variant="ghost"
                className="btn-sm"
                loading={isSyncingTab}
                onClick={syncOrderFromServer}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>Refresh status</span>
              </Button>
            </div>

            <table className="checkout-order-table" aria-label="Order summary">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Details</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {(order?.items || []).map((item, idx) => (
                  <tr key={item.id || `${item.resource_id}-${idx}`}>
                    <td>
                      <strong>{item.title}</strong>
                      <div className="plan-item-meta">
                        {item.resource_type === 'PROPERTY' ? 'Venue' : 'Event Service'}
                      </div>
                    </td>
                    <td>
                      {item.resource_type === 'PROPERTY'
                        ? `${item.quantity} ${item.quantity === 1 ? 'day' : 'days'}`
                        : `Qty: ${item.quantity}${item.slot ? ` | Slot: ${item.slot}` : ''}`}
                    </td>
                    <td>
                      <strong>
                        {item.line_total_minor !== undefined
                          ? formatMoney(Number(item.line_total_minor))
                          : `${formatMoney(Number(item.unit_price_minor))} × ${item.quantity}`}
                      </strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="builder-summary-total">
              <span>Total payable</span>
              <span>
                {formatMoney(Number(order?.total_amount_minor ?? order?.total_minor ?? 0))}
              </span>
            </div>
          </div>

          <div className="test-mode-pay-box">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <ShieldCheck size={20} color="var(--color-teal)" aria-hidden="true" />
              <strong>Test Mode Payment</strong>
              <Badge variant="saffron-solid">No real card charged</Badge>
            </div>
            <p className="plan-item-meta" style={{ margin: 0, color: 'var(--color-ink)' }}>
              Nestly runs against a local HMAC-signed mock payment provider in test mode. No real
              card numbers are collected or charged. Retries automatically reuse your order&rsquo;s
              idempotency key so double-clicks can never double-charge.
            </p>

            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              {remainingSeconds > 0 ? (
                <Button
                  variant="coral"
                  loading={isPaying}
                  disabled={isPaying}
                  onClick={handlePayOrder}
                >
                  Pay{' '}
                  {formatMoney(Number(order?.total_amount_minor ?? order?.total_minor ?? 0))}{' '}
                  (Test Mode)
                </Button>
              ) : (
                <Button
                  variant="teal"
                  onClick={() => {
                    setOrder(null);
                    setLastOrderPayloadHash(null);
                    setTargetPerfNow(null);
                    setPhase('build');
                  }}
                >
                  Return to builder &amp; refresh hold
                </Button>
              )}

              <Button
                variant="outline"
                disabled={isPaying}
                onClick={() => setPhase('build')}
              >
                Edit event plan
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export { BookingStepper as BookingBuilder };
