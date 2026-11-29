import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { axe } from 'jest-axe';
import {
  EventPlanProvider,
  EVENT_PLAN_STORAGE_KEY,
  useEventPlan,
} from '../src/context/EventPlanContext.jsx';
import { EventPlanDrawer, EventPlanTrigger } from '../src/components/event-plan/EventPlanDrawer.jsx';
import { ToastProvider } from '../src/context/ToastContext.jsx';
import * as AuthContextModule from '../src/context/AuthContext.jsx';
import { BookingStepper } from '../src/pages/BookStepper/BookingStepper.jsx';
import { ServiceDetail } from '../src/pages/ServiceDetail.jsx';
import { HostProfile } from '../src/pages/HostProfile.jsx';
import { EventPlanner } from '../src/pages/EventPlanner.jsx';
import { ordersApi } from '../src/api/orders.js';
import { paymentsApi } from '../src/api/payments.js';
import { propertiesApi } from '../src/api/properties.js';
import { servicesApi } from '../src/api/services.js';
import { packagesApi } from '../src/api/packages.js';
import { usersApi } from '../src/api/users.js';
import { discoverApi } from '../src/api/discover.js';
import { reviewsApi } from '../src/api/reviews.js';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function PlanSeedHelper() {
  const { setVenue, addService } = useEventPlan();
  return (
    <button
      type="button"
      onClick={() => {
        setVenue(
          {
            id: 'prop-1',
            title: 'Sunset Courtyard Villa',
            city: 'Jaipur',
            capacity: 150,
            pricing_minor: 5000000,
            currency: 'INR',
          },
          { startDate: '2027-08-10', endDate: '2027-08-12', guestCount: 60 },
        );
        addService({
          id: 'svc-stale',
          title: 'Archived Fireworks Show',
          category: 'live_entertainment',
          kind: 'exclusive',
          price_minor: 900000,
          currency: 'INR',
        });
      }}
    >
      Seed Plan
    </button>
  );
}

describe('Frontend V2 · Phase 2 Services-First Booking UI & A11y', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { id: 'cust-1', email: 'customer@example.test', role: 'CUSTOMER', full_name: 'Aarav Sharma' },
      isAuthenticated: true,
      isLoading: false,
      openAuthModal: vi.fn(),
    });
  });

  it('EventPlanDrawer persists state in sessionStorage and flags stale/unavailable items without silently dropping them', async () => {
    const user = userEvent.setup();
    vi.spyOn(servicesApi, 'getServicesAvailability').mockResolvedValue({
      indicative: true,
      services: [],
    });
    vi.spyOn(ordersApi, 'previewOrder').mockRejectedValue(
      Object.assign(new Error('One or more items in the order are invalid'), {
        status: 422,
        code: 'ITEM_INVALID',
        details: {
          issues: [
            {
              resource_type: 'SERVICE',
              resource_id: 'svc-stale',
              title: 'Archived Fireworks Show',
              message: 'Service "Archived Fireworks Show" is inactive and unavailable',
            },
          ],
        },
      }),
    );

    const { container } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/']}>
            <EventPlanProvider>
              <PlanSeedHelper />
              <EventPlanTrigger />
              <EventPlanDrawer />
            </EventPlanProvider>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Seed Plan' }));

    // Stored cleanly in sessionStorage (zero JWTs)
    const rawStored = window.sessionStorage.getItem(EVENT_PLAN_STORAGE_KEY);
    expect(rawStored).toContain('Sunset Courtyard Villa');
    expect(rawStored).toContain('Archived Fireworks Show');

    // Open Event Plan Drawer
    await user.click(screen.getByTestId('event-plan-trigger'));
    await screen.findByTestId('event-plan-drawer-content');

    // Stale item stays visible and is explicitly flagged (never silently dropped!)
    expect(screen.getByText('Archived Fireworks Show')).toBeInTheDocument();
    expect(
      await screen.findByText(/Service "Archived Fireworks Show" is inactive and unavailable/i),
    ).toBeInTheDocument();

    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();
  });

  it('BookingBuilder disables unavailable exclusive services with explicit reason and groups preview by provider', async () => {
    const user = userEvent.setup();
    vi.spyOn(propertiesApi, 'getPropertyById').mockResolvedValue({
      id: 'prop-1',
      title: 'Royal Palm Estate',
      city: 'Goa',
      capacity: 150,
      pricing_minor: 4000000,
      currency: 'INR',
    });
    vi.spyOn(propertiesApi, 'getPropertyAvailability').mockResolvedValue({
      indicative: true,
      unavailable_ranges: [],
    });
    vi.spyOn(packagesApi, 'listPackages').mockResolvedValue({ packages: [] });
    vi.spyOn(servicesApi, 'searchServices').mockResolvedValue({
      services: [
        {
          id: 'svc-booked',
          title: 'Booked Out DJ Crew',
          category: 'music_and_dj',
          kind: 'exclusive',
          price_minor: 800000,
          currency: 'INR',
          provider_business_name: 'Pulse Audio',
        },
        {
          id: 'svc-open',
          title: 'Artisanal Floral Decor',
          category: 'decoration',
          kind: 'exclusive',
          price_minor: 1500000,
          currency: 'INR',
          provider_business_name: 'Bloom Studio',
        },
      ],
    });
    vi.spyOn(servicesApi, 'getServicesAvailability').mockResolvedValue({
      indicative: true,
      services: [
        {
          id: 'svc-booked',
          title: 'Booked Out DJ Crew',
          kind: 'exclusive',
          days: [{ date: '2027-07-11', available: false, remaining: 0, reason: 'RESERVED' }],
        },
      ],
    });
    vi.spyOn(ordersApi, 'previewOrder').mockResolvedValue({
      indicative: true,
      duration_days: 2,
      currency: 'INR',
      total_amount_minor: 9500000,
      items: [
        {
          resource_type: 'PROPERTY',
          resource_id: 'prop-1',
          title: 'Royal Palm Estate',
          quantity: 2,
          unit_price_minor: 4000000,
          line_total_minor: 8000000,
          explanation: '2 days × ₹40,000',
        },
        {
          resource_type: 'SERVICE',
          resource_id: 'svc-open',
          title: 'Artisanal Floral Decor',
          quantity: 1,
          unit_price_minor: 1500000,
          line_total_minor: 1500000,
          provider_business_name: 'Bloom Studio',
          explanation: '1 × ₹15,000',
        },
      ],
    });
    vi.spyOn(ordersApi, 'createOrder').mockResolvedValue({
      id: 'ord-pay-1',
      currency: 'INR',
      total_amount_minor: 9500000,
      items: [
        { id: 'i1', resource_type: 'PROPERTY', resource_id: 'prop-1', title: 'Royal Palm Estate', quantity: 2, unit_price_minor: 4000000 },
        { id: 'i2', resource_type: 'SERVICE', resource_id: 'svc-open', title: 'Artisanal Floral Decor', quantity: 1, unit_price_minor: 1500000 },
      ],
    });
    vi.spyOn(ordersApi, 'holdOrder').mockResolvedValue({
      order_id: 'ord-pay-1',
      status: 'HELD',
      hold_expires_at: new Date(Date.now() + 600_000).toISOString(),
      server_time: new Date().toISOString(),
    });
    const paySpy = vi.spyOn(paymentsApi, 'createPayment').mockResolvedValue({ status: 'PROCESSING' });

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/book/prop-1?from=2027-07-10&to=2027-07-12']}>
            <Routes>
              <Route path="/book/:id" element={<BookingStepper />} />
              <Route path="/orders/:id" element={<div>Order Status Route</div>} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    const bookedCard = (await screen.findByText('Booked Out DJ Crew')).closest('.service-select-card');
    await waitFor(() => {
      expect(within(bookedCard).getByText(/Fully booked on 11 Jul/i)).toBeInTheDocument();
    });
    expect(within(bookedCard).getByRole('button', { name: 'Add' })).toBeDisabled();

    // Right summary displays provider grouping & authoritative server total
    const summary = screen.getByTestId('builder-summary');
    await waitFor(() => {
      expect(within(summary).getByText('Bloom Studio')).toBeInTheDocument();
    });
    expect(screen.getByTestId('builder-server-total')).toHaveTextContent(/95,000/);

    // Reserve & Hold -> Test Mode Pay with Idempotency-Key
    await user.click(screen.getByRole('button', { name: 'Reserve and hold' }));
    const payBtn = await screen.findByRole('button', { name: /Pay .* \(Test Mode\)/i });
    await user.click(payBtn);

    await waitFor(() => {
      expect(paySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: 'ord-pay-1',
          idempotencyKey: expect.any(String),
        }),
      );
    });
  });

  it('ServiceDetail renders included items, provider card, availability by day and passes jest-axe', async () => {
    vi.spyOn(servicesApi, 'getServiceById').mockResolvedValue({
      id: 'svc-1',
      title: 'Royal Thali Banquet Catering',
      description: 'Full-service live culinary stations.',
      category: 'catering',
      kind: 'capacity',
      capacity: 4,
      price_minor: 2500000,
      currency: 'INR',
      provider_business_name: 'Saffron Feast Co.',
      provider_bio: 'Award-winning wedding caterers across India.',
      included_items: ['Live chaat counter', '8-course banquet', 'Uniformed service staff'],
      images: [{ id: 'si-1', url: 'https://cdn.example.com/svc1.webp' }],
      rating_avg: 4.9,
      rating_count: 10,
    });
    vi.spyOn(servicesApi, 'getServicesAvailability').mockResolvedValue({
      indicative: true,
      services: [{ id: 'svc-1', kind: 'capacity', days: [] }],
    });
    vi.spyOn(reviewsApi, 'getServiceReviews').mockResolvedValue({
      reviews: [
        {
          id: 'sr-1',
          rating: 5,
          reviewer_first_name: 'Neha',
          comment: 'Incredible presentation and flavours!',
          created_at: '2026-11-15T10:00:00Z',
        },
      ],
      summary: { rating_avg: 4.9, rating_count: 10 },
      pagination: { page: 1, totalPages: 1 },
    });
    vi.spyOn(servicesApi, 'getSimilarServices').mockResolvedValue([]);

    const { container } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/services/svc-1']}>
            <EventPlanProvider>
              <Routes>
                <Route path="/services/:id" element={<ServiceDetail />} />
              </Routes>
            </EventPlanProvider>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Royal Thali Banquet Catering')).toBeInTheDocument();
    expect(screen.getByText('Live chaat counter')).toBeInTheDocument();
    expect(screen.getByText('Saffron Feast Co.')).toBeInTheDocument();
    expect(await screen.findByText('Neha')).toBeInTheDocument();

    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();
  });

  it('HostProfile renders public host stats & listings and passes jest-axe', async () => {
    vi.spyOn(usersApi, 'getPublicHostDetail').mockResolvedValue({
      host: {
        id: 'host-1',
        first_name: 'Vikram',
        avatar_url: null,
        member_since: '2025-05-01T00:00:00Z',
        listing_count: 2,
        rating_avg: 4.85,
        rating_count: 14,
      },
      listings: [
        {
          id: 'p-1',
          title: 'Heritage Courtyard Haveli',
          city: 'Udaipur',
          property_type: 'heritage',
          capacity: 150,
          pricing_minor: 5500000,
          currency: 'INR',
          rating_avg: 4.9,
          rating_count: 8,
        },
      ],
    });

    const { container } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/hosts/host-1']}>
          <Routes>
            <Route path="/hosts/:id" element={<HostProfile />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Hosted by Vikram')).toBeInTheDocument();
    expect(screen.getByText('Heritage Courtyard Haveli')).toBeInTheDocument();

    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();
  });

  it('EventPlanner (/plan) renders guided planner inputs, venues, packages & services and passes jest-axe', async () => {
    vi.spyOn(discoverApi, 'getHome').mockResolvedValue({
      cities: [{ name: 'Goa', count: 8 }, { name: 'Jaipur', count: 8 }],
    });
    vi.spyOn(propertiesApi, 'searchProperties').mockResolvedValue({
      properties: [
        {
          id: 'p-plan-1',
          title: 'Goa Beachfront Lawn',
          city: 'Goa',
          capacity: 200,
          pricing_minor: 4500000,
          currency: 'INR',
          rating_avg: 4.8,
          rating_count: 6,
        },
      ],
    });
    vi.spyOn(packagesApi, 'listPackages').mockResolvedValue({
      packages: [
        {
          id: 'pkg-1',
          name: 'Signature Wedding Bundle',
          event_type: 'wedding',
          total_amount_minor: 12000000,
          services: [{ service_id: 's1', title: 'Floral Mandap', kind: 'exclusive', quantity: 1, price_minor: 12000000 }],
        },
      ],
    });
    vi.spyOn(servicesApi, 'searchServices').mockResolvedValue({
      services: [
        {
          id: 's1',
          title: 'Floral Mandap Decor',
          category: 'decoration',
          kind: 'exclusive',
          price_minor: 1200000,
          currency: 'INR',
          provider_business_name: 'Petals & Co.',
        },
      ],
    });

    const { container } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/plan']}>
            <EventPlanProvider>
              <EventPlanner />
            </EventPlanProvider>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Goa Beachfront Lawn')).toBeInTheDocument();
    expect(screen.getByText('Signature Wedding Bundle')).toBeInTheDocument();
    expect(screen.getByText('Floral Mandap Decor')).toBeInTheDocument();

    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();
  });
});
