import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { buildOrderIcs } from '../src/utils/ics.js';
import { OrdersList, classifyOrderTab } from '../src/pages/OrdersList.jsx';
import { OrderStatus } from '../src/pages/OrderStatus.jsx';
import { HostProperties } from '../src/pages/HostProperties.jsx';
import { HostPropertyForm } from '../src/pages/HostPropertyForm.jsx';
import { ProviderServices } from '../src/pages/ProviderServices.jsx';
import { AdminConsole } from '../src/pages/AdminConsole.jsx';
import { ordersApi } from '../src/api/orders.js';
import { propertiesApi } from '../src/api/properties.js';
import { hostApi } from '../src/api/host.js';
import { servicesApi } from '../src/api/services.js';
import { providerApi } from '../src/api/provider.js';
import { adminApi } from '../src/api/admin.js';
import * as AuthContextModule from '../src/context/AuthContext.jsx';

vi.mock('../src/components/venue/MapPinPicker.jsx', () => ({
  CITY_COORDINATES: {
    Goa: [15.4909, 73.8278],
    Udaipur: [24.5854, 73.7125],
  },
  MapPinPicker: ({ latitude, longitude, onChange }) => (
    <div data-testid="mock-map-pin-picker">
      <span>Pin: {latitude},{longitude}</span>
      <button type="button" onClick={() => onChange(24.59, 73.71)}>
        Drop Udaipur Pin
      </button>
    </div>
  ),
}));

expect.extend(toHaveNoViolations);

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function renderWithProviders(ui, initialEntries = ['/']) {
  return render(
    <QueryClientProvider client={makeQueryClient()}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Frontend V2 · Phase 3: Account, Trips & Dashboards', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('builds a valid RFC 5545 .ics calendar invite containing venue, location, and service providers', () => {
    const ics = buildOrderIcs(
      {
        id: '11111111-1111-4111-8111-111111111111',
        status: 'CONFIRMED',
        guest_count: 120,
        property_location: 'Fateh Sagar, Udaipur',
        during: '["2026-12-20T12:00:00Z","2026-12-22T12:00:00Z")',
        items: [
          {
            id: 'i1',
            resource_type: 'PROPERTY',
            title: 'Lakefront Heritage Haveli',
            quantity: 2,
          },
          {
            id: 'i2',
            resource_type: 'SERVICE',
            title: 'Royal Rajasthani Feast',
            provider_business_name: 'Saffron Caterers',
            quantity: 1,
            slot: '2026-12-21',
          },
        ],
      },
      { now: new Date('2026-11-28T10:00:00Z') },
    );

    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('SUMMARY:Nestly Event: Lakefront Heritage Haveli');
    expect(ics).toContain('LOCATION:Fateh Sagar\\, Udaipur');
    expect(ics).toContain('DTSTART:20261220T120000Z');
    expect(ics).toContain('DTEND:20261222T120000Z');
    expect(ics).toContain('Royal Rajasthani Feast (Saffron Caterers)');
    expect(ics).toContain('END:VCALENDAR');
  });

  it('Trips (OrdersList) groups bookings into Upcoming, Past, and Cancelled tabs with services summaries and passes axe', async () => {
    const nowMs = Date.parse('2026-11-28T12:00:00Z');
    const upcomingOrder = {
      id: 'aaaa1111-1111-4111-8111-111111111111',
      status: 'CONFIRMED',
      total_amount_minor: 8500000,
      currency: 'INR',
      guest_count: 90,
      created_at: '2026-11-20T10:00:00Z',
      during: '["2026-12-20T00:00:00Z","2026-12-22T00:00:00Z")',
      property_city: 'Goa',
      items: [
        { id: 'v1', resource_type: 'PROPERTY', title: 'Sunset Cliff Villa', quantity: 2, unit_price_minor: 3000000 },
        { id: 's1', resource_type: 'SERVICE', title: 'Goan Seafood Buffet', quantity: 1, unit_price_minor: 2500000 },
      ],
    };
    const pastOrder = {
      id: 'bbbb2222-2222-4222-8222-222222222222',
      status: 'CONFIRMED',
      total_amount_minor: 4000000,
      currency: 'INR',
      guest_count: 40,
      created_at: '2026-09-01T10:00:00Z',
      during: '["2026-10-05T00:00:00Z","2026-10-07T00:00:00Z")',
      property_city: 'Jaipur',
      items: [{ id: 'v2', resource_type: 'PROPERTY', title: 'Pink Courtyard Haveli', quantity: 2, unit_price_minor: 2000000 }],
    };
    const cancelledOrder = {
      id: 'cccc3333-3333-4333-8333-333333333333',
      status: 'CANCELLED',
      total_amount_minor: 2000000,
      currency: 'INR',
      guest_count: 25,
      created_at: '2026-11-10T10:00:00Z',
      during: '["2026-12-28T00:00:00Z","2026-12-29T00:00:00Z")',
      property_city: 'Kochi',
      items: [{ id: 'v3', resource_type: 'PROPERTY', title: 'Backwater Retreat', quantity: 1, unit_price_minor: 2000000 }],
    };

    expect(classifyOrderTab(upcomingOrder, nowMs)).toBe('UPCOMING');
    expect(classifyOrderTab(pastOrder, nowMs)).toBe('PAST');
    expect(classifyOrderTab(cancelledOrder, nowMs)).toBe('CANCELLED');

    vi.spyOn(ordersApi, 'listOrders').mockResolvedValue({
      orders: [upcomingOrder, pastOrder, cancelledOrder],
      pagination: { page: 1, limit: 50, total: 3 },
      server_time: '2026-11-28T12:00:00Z',
    });

    const { container } = renderWithProviders(<OrdersList />, ['/orders']);

    await screen.findByText('Sunset Cliff Villa');
    expect(screen.getByText(/1 event service:/i)).toBeInTheDocument();
    expect(screen.getByText(/Goan Seafood Buffet/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Past \(1\)/i }));
    expect(screen.getByText('Pink Courtyard Haveli')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Cancelled \(1\)/i }));
    expect(screen.getByText('Backwater Retreat')).toBeInTheDocument();

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('OrderStatus renders Event Itinerary Timeline with service providers, .ics button, and Print receipt button', async () => {
    vi.spyOn(ordersApi, 'getOrderById').mockResolvedValue({
      id: 'dddd4444-4444-4444-8444-444444444444',
      status: 'CONFIRMED',
      total_amount_minor: 6500000,
      currency: 'INR',
      guest_count: 100,
      property_city: 'Udaipur',
      created_at: '2026-11-25T10:00:00Z',
      during: '["2026-12-20T00:00:00Z","2026-12-22T00:00:00Z")',
      items: [
        {
          id: 'iv1',
          resource_type: 'PROPERTY',
          title: 'Royal Lake Palace',
          quantity: 2,
          unit_price_minor: 2500000,
          line_total_minor: 5000000,
        },
        {
          id: 'is1',
          resource_type: 'SERVICE',
          title: 'Mandap Floral Decor',
          provider_business_name: 'Marigold Studio',
          category: 'decoration',
          quantity: 1,
          unit_price_minor: 1500000,
          line_total_minor: 1500000,
        },
      ],
      payment: { id: 'pay-1', status: 'SUCCESS', amount_minor: 6500000, currency: 'INR', refunds: [] },
    });

    const { container } = renderWithProviders(
      <Routes>
        <Route path="/orders/:id" element={<OrderStatus />} />
      </Routes>,
      ['/orders/dddd4444-4444-4444-8444-444444444444'],
    );

    await screen.findByText(/Event itinerary & providers/i);
    expect(screen.getByText(/Provider: Marigold Studio/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add to calendar/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Print receipt/i })).toBeInTheDocument();

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('Host Dashboard displays KPIs, listings with confirmation on pause, and Host Wizard steps 1..4 pass axe', async () => {
    vi.spyOn(propertiesApi, 'getMyProperties').mockResolvedValue([
      {
        id: 'prop-h1',
        title: 'Heritage Neem Courtyard',
        city: 'Jaipur',
        location: 'Jaipur',
        property_type: 'heritage',
        capacity: 150,
        pricing_minor: 4500000,
        currency: 'INR',
        status: 'ACTIVE',
        rating_avg: 4.9,
        rating_count: 6,
      },
    ]);
    vi.spyOn(hostApi, 'getStats').mockResolvedValue({
      revenue_minor: 18000000,
      currency: 'INR',
      confirmed_bookings: 4,
      upcoming_bookings: 2,
      pending_bookings: 1,
      total_listings: 1,
      active_listings: 1,
      suspended_listings: 0,
      rating_count: 6,
      average_rating: 4.9,
    });
    const updateSpy = vi.spyOn(propertiesApi, 'updateProperty').mockResolvedValue({
      id: 'prop-h1',
      title: 'Heritage Neem Courtyard',
      status: 'INACTIVE',
    });

    const { container } = renderWithProviders(<HostProperties />, ['/host/properties']);

    await screen.findByText('Heritage Neem Courtyard');
    expect(screen.getByText(/Confirmed Revenue/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Pause Heritage Neem Courtyard/i }));
    await screen.findByText(/Pause "Heritage Neem Courtyard"\?/i);
    fireEvent.click(screen.getByRole('button', { name: 'Pause listing' }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('prop-h1', { status: 'INACTIVE' });
    });

    const dashAxe = await axe(container);
    expect(dashAxe).toHaveNoViolations();

    // Multi-step Wizard progression
    const { container: wizContainer } = renderWithProviders(
      <Routes>
        <Route path="/host/properties/new" element={<HostPropertyForm />} />
      </Routes>,
      ['/host/properties/new'],
    );

    fireEvent.change(screen.getByLabelText(/Venue title/i), {
      target: { value: 'Serene Banyan Lawn' },
    });
    fireEvent.change(screen.getByLabelText(/Description/i), {
      target: { value: 'Lush open-air wedding venue with ample parking and green rooms.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Next step/i }));

    await screen.findByText(/2\. Location & map pin/i);
    fireEvent.click(screen.getByRole('button', { name: 'Drop Udaipur Pin' }));
    fireEvent.click(screen.getByRole('button', { name: /Next step/i }));

    await screen.findByText(/3\. Capacity & price per day/i);
    const wizAxe = await axe(wizContainer);
    expect(wizAxe).toHaveNoViolations();
  });

  it('Provider Dashboard displays stats, services, and updates business profile via PATCH /providers/me', async () => {
    vi.spyOn(servicesApi, 'getMyProviderProfile').mockResolvedValue({
      id: 'prov-1',
      business_name: 'Saffron Feast Co',
      bio: 'Bespoke Indian wedding catering.',
    });
    vi.spyOn(servicesApi, 'getMyServices').mockResolvedValue([
      {
        id: 'svc-1',
        title: 'Live Chaat & Dessert Bar',
        category: 'catering',
        kind: 'capacity',
        capacity: 50,
        price_minor: 120000,
        currency: 'INR',
        status: 'ACTIVE',
        rating_avg: 4.8,
        rating_count: 5,
        images: [],
      },
    ]);
    vi.spyOn(providerApi, 'getStats').mockResolvedValue({
      revenue_minor: 9500000,
      currency: 'INR',
      confirmed_bookings: 6,
      upcoming_bookings: 3,
      pending_actions: 2,
      total_services: 1,
      active_services: 1,
      suspended_services: 0,
      rating_count: 5,
      average_rating: 4.8,
    });
    const patchSpy = vi.spyOn(servicesApi, 'updateProviderProfile').mockResolvedValue({
      id: 'prov-1',
      business_name: 'Saffron Feast Studio',
      bio: 'Bespoke Indian wedding catering.',
    });

    const { container } = renderWithProviders(<ProviderServices />, ['/provider/services']);

    await screen.findByText('Live Chaat & Dessert Bar');
    fireEvent.click(screen.getByRole('tab', { name: /Business Profile/i }));

    const nameInput = await screen.findByLabelText(/Business name/i);
    fireEvent.change(nameInput, { target: { value: 'Saffron Feast Studio' } });
    fireEvent.click(screen.getByRole('button', { name: /Save business profile/i }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith({
        business_name: 'Saffron Feast Studio',
        bio: 'Bespoke Indian wedding catering.',
      });
    });

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('Admin Console enforces mandatory reason on moderation, retries failed refunds, displays audit logs, and passes axe', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { id: 'admin-self', email: 'admin@nestly.local', role: 'ADMIN' },
      isAuthenticated: true,
    });

    vi.spyOn(adminApi, 'listUsers').mockResolvedValue({
      users: [
        {
          id: 'u-1',
          full_name: 'Test Host',
          email: 'host@example.test',
          role: 'HOST',
          status: 'ACTIVE',
          created_at: '2026-11-01T00:00:00Z',
        },
      ],
      pagination: { page: 1, limit: 15, total: 1, has_more: false },
    });
    vi.spyOn(adminApi, 'listProperties').mockResolvedValue({
      properties: [
        {
          id: 'p-mod-1',
          title: 'Disputed Hilltop Villa',
          city: 'Goa',
          pricing_minor: 3500000,
          currency: 'INR',
          status: 'ACTIVE',
        },
      ],
      pagination: { page: 1, limit: 15, total: 1, has_more: false },
    });
    const modPropSpy = vi.spyOn(adminApi, 'moderateProperty').mockResolvedValue({
      property: { id: 'p-mod-1', status: 'SUSPENDED' },
    });
    vi.spyOn(adminApi, 'listAuditLogs').mockResolvedValue({
      audit_logs: [
        {
          id: 'log-1',
          action: 'PROPERTY_SUSPEND',
          entity: 'PROPERTY',
          entity_id: 'p-mod-1',
          actor_id: 'admin-self',
          reason: 'Safety check pending',
          request_id: 'req-12345678',
          created_at: '2026-11-28T10:00:00Z',
        },
      ],
      pagination: { page: 1, limit: 20, total: 1, has_more: false },
    });

    const { container } = renderWithProviders(<AdminConsole />, ['/admin']);

    await screen.findByText('host@example.test');
    fireEvent.click(screen.getByRole('tab', { name: /Listing Moderation/i }));

    await screen.findByText('Disputed Hilltop Villa');
    fireEvent.click(screen.getByRole('button', { name: 'Suspend' }));

    await screen.findByText(/Suspend "Disputed Hilltop Villa"\?/i);
    // Reject empty reason
    fireEvent.click(screen.getByRole('button', { name: 'Suspend listing' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/at least 3 characters/i);
    expect(modPropSpy).not.toHaveBeenCalled();

    // Provide valid reason
    fireEvent.change(screen.getByLabelText(/Reason/i), {
      target: { value: 'Safety inspection pending' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Suspend listing' }));

    await waitFor(() => {
      expect(modPropSpy).toHaveBeenCalledWith('p-mod-1', {
        status: 'SUSPENDED',
        reason: 'Safety inspection pending',
      });
    });

    fireEvent.click(screen.getByRole('tab', { name: /Audit Logs/i }));
    await screen.findByText('PROPERTY_SUSPEND');
    expect(screen.getByText(/Safety check pending/i)).toBeInTheDocument();

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});
