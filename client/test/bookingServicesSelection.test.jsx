import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BookingStepper } from '../src/pages/BookStepper/BookingStepper.jsx';
import { toIsoWithLocalOffset } from '../src/utils/date.js';
import { propertiesApi } from '../src/api/properties.js';
import { servicesApi } from '../src/api/services.js';
import { packagesApi } from '../src/api/packages.js';
import { ordersApi } from '../src/api/orders.js';

vi.mock('../src/api/properties.js', () => ({
  propertiesApi: {
    getPropertyById: vi.fn(),
    getPropertyAvailability: vi.fn(),
  },
}));

vi.mock('../src/api/services.js', () => ({
  servicesApi: {
    searchServices: vi.fn(),
    getServicesAvailability: vi.fn(),
  },
}));

vi.mock('../src/api/packages.js', () => ({
  packagesApi: {
    listPackages: vi.fn(),
  },
}));

vi.mock('../src/api/orders.js', () => ({
  ordersApi: {
    previewOrder: vi.fn(),
    createOrder: vi.fn(),
    holdOrder: vi.fn(),
  },
}));

describe('BookingBuilder service selection & date offset regression tests (Phase 0.3 + Phase 2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    propertiesApi.getPropertyById.mockResolvedValue({
      id: 'prop-1',
      title: 'Emerald Lakeside Villa',
      city: 'Udaipur',
      capacity: 100,
      pricing_minor: 4000000,
      currency: 'INR',
    });
    propertiesApi.getPropertyAvailability.mockResolvedValue({
      property_id: 'prop-1',
      indicative: true,
      unavailable_ranges: [],
    });
    servicesApi.searchServices.mockResolvedValue({
      indicative: true,
      services: [
        {
          id: 'svc-ex-1',
          title: 'Editorial Photography Team',
          description: 'Full-day exclusive wedding photography.',
          category: 'photography',
          kind: 'exclusive',
          price_minor: 1500000,
          currency: 'INR',
          provider_business_name: 'Lumiere Studio',
        },
        {
          id: 'svc-cap-1',
          title: 'Royal Heritage Catering',
          description: 'Multi-course catering up to 5 events per day.',
          category: 'catering',
          kind: 'capacity',
          capacity: 5,
          price_minor: 1200000,
          currency: 'INR',
          provider_business_name: 'Saffron Feast Co.',
        },
      ],
      pagination: { page: 1, limit: 50, total: 2, has_more: false },
    });
    servicesApi.getServicesAvailability.mockResolvedValue({
      indicative: true,
      services: [],
    });
    packagesApi.listPackages.mockResolvedValue({ packages: [] });
    ordersApi.previewOrder.mockResolvedValue({
      indicative: true,
      duration_days: 3,
      currency: 'INR',
      total_amount_minor: 15900000,
      items: [
        {
          resource_type: 'PROPERTY',
          resource_id: 'prop-1',
          title: 'Emerald Lakeside Villa',
          quantity: 3,
          unit_price_minor: 4000000,
          line_total_minor: 12000000,
          explanation: '3 days × ₹40,000',
        },
      ],
    });
    ordersApi.createOrder.mockResolvedValue({
      id: 'ord-1',
      currency: 'INR',
      total_amount_minor: 15900000,
      items: [
        { id: 'oi-1', resource_type: 'PROPERTY', resource_id: 'prop-1', title: 'Emerald Lakeside Villa', quantity: 3, unit_price_minor: 4000000 },
        { id: 'oi-2', resource_type: 'SERVICE', resource_id: 'svc-ex-1', title: 'Editorial Photography Team', quantity: 1, unit_price_minor: 1500000, slot: null },
        { id: 'oi-3', resource_type: 'SERVICE', resource_id: 'svc-cap-1', title: 'Royal Heritage Catering', quantity: 2, unit_price_minor: 1200000, slot: '2027-06-11' },
      ],
    });
    ordersApi.holdOrder.mockResolvedValue({
      order_id: 'ord-1',
      status: 'HELD',
      hold_expires_at: new Date(Date.now() + 600_000).toISOString(),
      server_time: new Date().toISOString(),
    });
  });

  it('toIsoWithLocalOffset preserves calendar date prefix and includes an explicit ISO timezone offset', () => {
    const startIso = toIsoWithLocalOffset('2027-06-10', false);
    const endIso = toIsoWithLocalOffset('2027-06-12', true);
    expect(startIso).toMatch(/^2027-06-10T00:00:00\.000[+-]\d{2}:\d{2}$/);
    expect(endIso).toMatch(/^2027-06-12T23:59:59\.999[+-]\d{2}:\d{2}$/);
  });

  it('renders services directly in the 3-area builder, selects exclusive + capacity services, and creates/holds order', async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/book/prop-1?from=2027-06-10&to=2027-06-12']}>
          <Routes>
            <Route path="/book/:id" element={<BookingStepper />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const exHeading = await screen.findByText('Editorial Photography Team');
    const capHeading = await screen.findByText('Royal Heritage Catering');
    const exCard = exHeading.closest('.service-select-card');
    const capCard = capHeading.closest('.service-select-card');

    await user.click(within(exCard).getByRole('button', { name: 'Add' }));
    await user.click(within(capCard).getByRole('button', { name: 'Add' }));

    // Increase capacity service quantity to 2 and pick middle day slot
    await user.click(within(capCard).getByRole('button', { name: /Increase quantity/i }));
    const slotSelect = within(capCard).getByLabelText('Slot Date:');
    await user.selectOptions(slotSelect, '2027-06-11');

    // Reserve and hold
    await user.click(screen.getByRole('button', { name: 'Reserve and hold' }));

    await waitFor(() => {
      expect(ordersApi.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          property_id: 'prop-1',
          services: expect.arrayContaining([
            expect.objectContaining({ service_id: 'svc-ex-1', quantity: 1 }),
            expect.objectContaining({ service_id: 'svc-cap-1', quantity: 2, slot: '2027-06-11' }),
          ]),
        }),
      );
    });

    await waitFor(() => {
      expect(ordersApi.holdOrder).toHaveBeenCalledWith('ord-1');
    });

    // Post-hold checkout renders authoritative order summary table
    const summaryTable = await screen.findByRole('table', { name: 'Order summary' });
    expect(summaryTable).toHaveTextContent('Editorial Photography Team');
    expect(summaryTable).toHaveTextContent('Royal Heritage Catering');
    expect(summaryTable).toHaveTextContent('Qty: 2 | Slot: 2027-06-11');
  });
});
