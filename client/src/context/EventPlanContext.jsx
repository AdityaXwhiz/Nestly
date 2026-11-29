import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ordersApi } from '../api/orders.js';
import { servicesApi } from '../api/services.js';
import { useAuth } from './AuthContext.jsx';
import { toIsoWithLocalOffset, getDatesInRange } from '../utils/date.js';

export const EVENT_PLAN_STORAGE_KEY = 'nestly_event_plan_v1';

const EMPTY_PLAN = {
  venue: null,
  startDate: '',
  endDate: '',
  guestCount: 25,
  eventType: 'wedding',
  services: [],
  selectedPackage: null,
  packageServiceSlots: {},
};

function loadStoredPlan() {
  if (typeof window === 'undefined') return EMPTY_PLAN;
  try {
    const raw = window.sessionStorage.getItem(EVENT_PLAN_STORAGE_KEY);
    if (!raw) return EMPTY_PLAN;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return EMPTY_PLAN;
    return {
      venue: parsed.venue || null,
      startDate: typeof parsed.startDate === 'string' ? parsed.startDate : '',
      endDate: typeof parsed.endDate === 'string' ? parsed.endDate : '',
      guestCount: Math.max(1, Number(parsed.guestCount) || 25),
      eventType: typeof parsed.eventType === 'string' && parsed.eventType ? parsed.eventType : 'wedding',
      services: Array.isArray(parsed.services) ? parsed.services : [],
      selectedPackage: parsed.selectedPackage || null,
      packageServiceSlots:
        parsed.packageServiceSlots && typeof parsed.packageServiceSlots === 'object'
          ? parsed.packageServiceSlots
          : {},
    };
  } catch {
    return EMPTY_PLAN;
  }
}

function saveStoredPlan(plan) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(EVENT_PLAN_STORAGE_KEY, JSON.stringify(plan));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Builds the strict POST /api/v1/orders/preview (and /orders) payload from an EventPlan.
 * Returns null if dates are missing/invalid or the plan has no items.
 */
export function buildPlanOrderPayload(plan) {
  if (!plan) return null;
  const hasAnyItem = Boolean(
    plan.venue?.id || plan.selectedPackage?.id || (plan.services && plan.services.length > 0),
  );
  if (!hasAnyItem || !plan.startDate || !plan.endDate || plan.startDate > plan.endDate) {
    return null;
  }

  const startIso = toIsoWithLocalOffset(plan.startDate, false);
  const endIso = toIsoWithLocalOffset(plan.endDate, true);
  if (!startIso || !endIso) return null;

  const pkgServiceIds = new Set(
    (plan.selectedPackage?.services || []).map((s) => s.service_id || s.id),
  );

  // Exclude standalone services already included in the active package so server never flags duplicate lines
  const standaloneServices = (plan.services || [])
    .filter((s) => !pkgServiceIds.has(s.serviceId))
    .map((s) => {
      const line = {
        service_id: s.serviceId,
        quantity: Math.max(1, Math.floor(Number(s.quantity) || 1)),
      };
      if (s.kind === 'capacity') {
        line.slot = s.slot || plan.startDate;
      }
      return line;
    });

  const payload = {
    during: { start: startIso, end: endIso },
    guest_count: Math.max(1, Math.floor(Number(plan.guestCount) || 1)),
    services: standaloneServices,
  };

  if (plan.venue?.id) {
    payload.property_id = plan.venue.id;
  }

  if (plan.selectedPackage?.id) {
    payload.package_id = plan.selectedPackage.id;
    const capSlots = {};
    for (const s of plan.selectedPackage.services || []) {
      const sid = s.service_id || s.id;
      if (s.kind === 'capacity') {
        capSlots[sid] = plan.packageServiceSlots?.[sid] || plan.startDate;
      }
    }
    if (Object.keys(capSlots).length > 0) {
      payload.package_service_slots = capSlots;
    }
  }

  return payload;
}

const EventPlanContext = createContext(null);

export function EventPlanProvider({ children }) {
  const { isAuthenticated, user } = useAuth();
  const [plan, setPlan] = useState(() => loadStoredPlan());
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // Persist to sessionStorage on every change (UI cart state only, zero auth tokens)
  useEffect(() => {
    saveStoredPlan(plan);
  }, [plan]);

  const setVenue = useCallback((venueObj, overrides = {}) => {
    if (!venueObj?.id) return;
    setPlan((prev) => {
      const nextStart = overrides.startDate !== undefined ? overrides.startDate : prev.startDate;
      const nextEnd = overrides.endDate !== undefined ? overrides.endDate : prev.endDate;
      const rawGuests =
        overrides.guestCount !== undefined ? Number(overrides.guestCount) : prev.guestCount;
      const cappedGuests =
        venueObj.capacity && rawGuests > Number(venueObj.capacity)
          ? Number(venueObj.capacity)
          : Math.max(1, rawGuests || 25);

      return {
        ...prev,
        venue: {
          id: venueObj.id,
          title: venueObj.title,
          city: venueObj.city || venueObj.location || '',
          location: venueObj.location || venueObj.city || '',
          capacity: Number(venueObj.capacity || 0),
          pricing_minor: Number(venueObj.pricing_minor || 0),
          currency: venueObj.currency || 'INR',
          cover_image_url:
            venueObj.cover_image_url || venueObj.images?.[0]?.url || null,
          cover_image_srcset:
            venueObj.cover_image_srcset || venueObj.images?.[0]?.srcset || null,
        },
        startDate: nextStart,
        endDate: nextEnd,
        guestCount: cappedGuests,
        eventType: overrides.eventType || prev.eventType,
      };
    });
  }, []);

  const clearVenue = useCallback(() => {
    setPlan((prev) => ({ ...prev, venue: null }));
  }, []);

  const setDates = useCallback((startDate, endDate) => {
    setPlan((prev) => ({
      ...prev,
      startDate: startDate || '',
      endDate: endDate || '',
    }));
  }, []);

  const setGuestCount = useCallback((count) => {
    const parsed = Math.max(1, Math.floor(Number(count) || 1));
    setPlan((prev) => ({ ...prev, guestCount: parsed }));
  }, []);

  const setEventType = useCallback((eventType) => {
    setPlan((prev) => ({ ...prev, eventType: eventType || 'wedding' }));
  }, []);

  const addService = useCallback((svc, { quantity = 1, slot } = {}) => {
    const sid = svc?.id || svc?.serviceId;
    if (!sid) return;
    setPlan((prev) => {
      const existingIdx = prev.services.findIndex((s) => s.serviceId === sid);
      const resolvedSlot =
        svc.kind === 'capacity'
          ? slot || prev.services[existingIdx]?.slot || prev.startDate || ''
          : null;

      const entry = {
        serviceId: sid,
        title: svc.title,
        category: svc.category || 'other',
        kind: svc.kind || 'exclusive',
        capacity: svc.capacity ? Number(svc.capacity) : null,
        price_minor: Number(svc.price_minor || 0),
        currency: svc.currency || 'INR',
        provider_id: svc.provider_id || null,
        provider_business_name: svc.provider_business_name || null,
        cover_image_url: svc.cover_image_url || svc.images?.[0]?.url || null,
        quantity: svc.kind === 'capacity' ? Math.max(1, Math.floor(Number(quantity) || 1)) : 1,
        slot: resolvedSlot,
      };

      if (existingIdx >= 0) {
        const next = [...prev.services];
        next[existingIdx] = { ...next[existingIdx], ...entry };
        return { ...prev, services: next };
      }
      return { ...prev, services: [...prev.services, entry] };
    });
  }, []);

  const removeService = useCallback((serviceId) => {
    setPlan((prev) => ({
      ...prev,
      services: prev.services.filter((s) => s.serviceId !== serviceId),
    }));
  }, []);

  const updateService = useCallback((serviceId, updates) => {
    setPlan((prev) => ({
      ...prev,
      services: prev.services.map((s) => {
        if (s.serviceId !== serviceId) return s;
        return {
          ...s,
          ...(updates.quantity !== undefined
            ? { quantity: Math.max(1, Math.floor(Number(updates.quantity) || 1)) }
            : {}),
          ...(updates.slot !== undefined ? { slot: updates.slot } : {}),
        };
      }),
    }));
  }, []);

  const setPackage = useCallback((pkg) => {
    if (!pkg?.id) return;
    setPlan((prev) => {
      const nextSlots = { ...prev.packageServiceSlots };
      for (const s of pkg.services || []) {
        const sid = s.service_id || s.id;
        if (s.kind === 'capacity' && !nextSlots[sid] && prev.startDate) {
          nextSlots[sid] = prev.startDate;
        }
      }
      return {
        ...prev,
        selectedPackage: {
          id: pkg.id,
          name: pkg.name,
          event_type: pkg.event_type || prev.eventType,
          description: pkg.description || '',
          total_amount_minor: Number(pkg.total_amount_minor || 0),
          services: (pkg.services || []).map((s) => ({
            service_id: s.service_id || s.id,
            title: s.title,
            category: s.category,
            kind: s.kind,
            quantity: Number(s.quantity || 1),
            price_minor: Number(s.price_minor || 0),
            currency: s.currency || 'INR',
          })),
        },
        packageServiceSlots: nextSlots,
      };
    });
  }, []);

  const clearPackage = useCallback(() => {
    setPlan((prev) => ({
      ...prev,
      selectedPackage: null,
      packageServiceSlots: {},
    }));
  }, []);

  const setPackageServiceSlot = useCallback((serviceId, slot) => {
    setPlan((prev) => ({
      ...prev,
      packageServiceSlots: {
        ...prev.packageServiceSlots,
        [serviceId]: slot,
      },
    }));
  }, []);

  const clearPlan = useCallback(() => {
    setPlan(EMPTY_PLAN);
  }, []);

  const isServiceInPlan = useCallback(
    (serviceId) => {
      if (plan.services.some((s) => s.serviceId === serviceId)) return true;
      if ((plan.selectedPackage?.services || []).some((s) => (s.service_id || s.id) === serviceId)) {
        return true;
      }
      return false;
    },
    [plan.services, plan.selectedPackage],
  );

  const itemCount = useMemo(() => {
    let count = 0;
    if (plan.venue?.id) count += 1;
    count += plan.services.length;
    if (plan.selectedPackage?.id) count += 1;
    return count;
  }, [plan.venue, plan.services, plan.selectedPackage]);

  // All service IDs in the plan (for public availability revalidation)
  const allPlanServiceIds = useMemo(() => {
    const ids = new Set(plan.services.map((s) => s.serviceId));
    for (const s of plan.selectedPackage?.services || []) {
      ids.add(s.service_id || s.id);
    }
    return Array.from(ids);
  }, [plan.services, plan.selectedPackage]);

  const previewPayload = useMemo(() => buildPlanOrderPayload(plan), [plan]);
  const previewKey = useMemo(
    () => (previewPayload ? JSON.stringify(previewPayload) : null),
    [previewPayload],
  );

  // Authoritative server price preview & item revalidation (CUSTOMER only)
  const canFetchServerPreview = Boolean(
    isAuthenticated && user?.role === 'CUSTOMER' && previewPayload,
  );

  const previewQuery = useQuery({
    queryKey: ['orders', 'preview', previewKey],
    queryFn: () => ordersApi.previewOrder(previewPayload),
    enabled: canFetchServerPreview,
    staleTime: 10_000,
    retry: false,
  });

  // Public indicative day-by-day service availability revalidation (works for guests & customers)
  const canCheckServiceAvail = Boolean(
    plan.startDate &&
      plan.endDate &&
      plan.startDate <= plan.endDate &&
      allPlanServiceIds.length > 0,
  );

  const serviceAvailQuery = useQuery({
    queryKey: [
      'services',
      'availability',
      'event-plan',
      allPlanServiceIds.join(','),
      plan.startDate,
      plan.endDate,
    ],
    queryFn: () =>
      servicesApi.getServicesAvailability({
        ids: allPlanServiceIds,
        from: plan.startDate,
        to: plan.endDate,
      }),
    enabled: canCheckServiceAvail,
    staleTime: 15_000,
    retry: false,
  });

  // Build map of flagged issues by resource (items are ALWAYS flagged in place, never silently dropped!)
  const flaggedIssues = useMemo(() => {
    const list = [];

    // 1. Server preview validation / 422 ITEM_INVALID issues
    if (previewQuery.error) {
      const err = previewQuery.error;
      const serverIssues = err.details?.issues || [];
      if (Array.isArray(serverIssues) && serverIssues.length > 0) {
        for (const issue of serverIssues) {
          list.push({
            resource_type: issue.resource_type || 'GENERAL',
            resource_id: issue.resource_id || null,
            title: issue.title || null,
            message: issue.message || err.message,
          });
        }
      } else if (err.status !== 401 && err.status !== 403) {
        list.push({
          resource_type: 'GENERAL',
          resource_id: null,
          title: null,
          message: err.message || 'Could not revalidate event plan with server.',
        });
      }
    }

    // 2. Client-visible slot-range checks when dates change
    if (plan.startDate && plan.endDate && plan.startDate <= plan.endDate) {
      const validDates = new Set(getDatesInRange(plan.startDate, plan.endDate));
      for (const s of plan.services) {
        if (s.kind === 'capacity' && s.slot && !validDates.has(s.slot)) {
          list.push({
            resource_type: 'SERVICE',
            resource_id: s.serviceId,
            title: s.title,
            message: `Selected date (${s.slot}) is outside your event dates (${plan.startDate} to ${plan.endDate}).`,
          });
        }
      }
    }

    // 3. Public indicative service availability warnings
    for (const svcAvail of serviceAvailQuery.data?.services || []) {
      const restricted = svcAvail.days || [];
      if (restricted.length === 0) continue;

      const planSvc = plan.services.find((s) => s.serviceId === svcAvail.id);
      if (svcAvail.kind === 'exclusive') {
        const unavailDay = restricted.find((d) => d.available === false);
        if (unavailDay) {
          list.push({
            resource_type: 'SERVICE',
            resource_id: svcAvail.id,
            title: svcAvail.title,
            message: `Unavailable on ${unavailDay.date} (${unavailDay.reason || 'already booked'}).`,
          });
        }
      } else if (planSvc) {
        const targetSlot = planSvc.slot || plan.startDate;
        const dayInfo = restricted.find((d) => d.date === targetSlot);
        if (dayInfo && (dayInfo.available === false || Number(dayInfo.remaining) < Number(planSvc.quantity))) {
          list.push({
            resource_type: 'SERVICE',
            resource_id: svcAvail.id,
            title: svcAvail.title,
            message:
              dayInfo.available === false
                ? `Fully booked on ${targetSlot}.`
                : `Only ${dayInfo.remaining} slot(s) remaining on ${targetSlot}.`,
          });
        }
      }
    }

    return list;
  }, [previewQuery.error, serviceAvailQuery.data, plan.startDate, plan.endDate, plan.services]);

  const value = useMemo(
    () => ({
      plan,
      itemCount,
      isDrawerOpen,
      openDrawer: () => setIsDrawerOpen(true),
      closeDrawer: () => setIsDrawerOpen(false),
      toggleDrawer: () => setIsDrawerOpen((o) => !o),
      setVenue,
      clearVenue,
      setDates,
      setGuestCount,
      setEventType,
      addService,
      removeService,
      updateService,
      setPackage,
      clearPackage,
      setPackageServiceSlot,
      clearPlan,
      isServiceInPlan,
      preview: previewQuery.data || null,
      isPreviewLoading: previewQuery.isFetching,
      previewError: previewQuery.error || null,
      serviceAvailability: serviceAvailQuery.data?.services || [],
      flaggedIssues,
      canFetchServerPreview,
    }),
    [
      plan,
      itemCount,
      isDrawerOpen,
      setVenue,
      clearVenue,
      setDates,
      setGuestCount,
      setEventType,
      addService,
      removeService,
      updateService,
      setPackage,
      clearPackage,
      setPackageServiceSlot,
      clearPlan,
      isServiceInPlan,
      previewQuery.data,
      previewQuery.isFetching,
      previewQuery.error,
      serviceAvailQuery.data,
      flaggedIssues,
      canFetchServerPreview,
    ],
  );

  return <EventPlanContext.Provider value={value}>{children}</EventPlanContext.Provider>;
}

export function useEventPlan() {
  const ctx = useContext(EventPlanContext);
  if (!ctx) {
    return {
      plan: EMPTY_PLAN,
      itemCount: 0,
      isDrawerOpen: false,
      openDrawer: () => {},
      closeDrawer: () => {},
      toggleDrawer: () => {},
      setVenue: () => {},
      clearVenue: () => {},
      setDates: () => {},
      setGuestCount: () => {},
      setEventType: () => {},
      addService: () => {},
      removeService: () => {},
      updateService: () => {},
      setPackage: () => {},
      clearPackage: () => {},
      setPackageServiceSlot: () => {},
      clearPlan: () => {},
      isServiceInPlan: () => false,
      preview: null,
      isPreviewLoading: false,
      previewError: null,
      serviceAvailability: [],
      flaggedIssues: [],
      canFetchServerPreview: false,
    };
  }
  return ctx;
}
