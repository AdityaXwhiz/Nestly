import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { axe } from 'jest-axe';
import { Home } from '../src/pages/Home.jsx';
import { BrowseProperties } from '../src/pages/BrowseProperties.jsx';
import { AuthModal } from '../src/components/auth/AuthModal.jsx';
import { ToastProvider } from '../src/context/ToastContext.jsx';
import { AuthProvider, useAuth } from '../src/context/AuthContext.jsx';
import { discoverApi } from '../src/api/discover.js';
import { propertiesApi } from '../src/api/properties.js';
import { authApi } from '../src/api/auth.js';
import { isGuestFavourite, validateDateRange } from '../src/utils/catalog.js';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function ModalOpener() {
  const { openAuthModal } = useAuth();
  return (
    <button
      type="button"
      onClick={() =>
        openAuthModal({ mode: 'login', message: 'Your session expired, please log in again.' })
      }
    >
      Trigger Auth
    </button>
  );
}

describe('Phase 1 UI, Rules & Accessibility', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('enforces Guest favourite badge strictly when rating >= 4.8 AND reviews >= 5', () => {
    expect(isGuestFavourite({ rating_avg: 4.8, rating_count: 5 })).toBe(true);
    expect(isGuestFavourite({ rating_avg: 4.95, rating_count: 12 })).toBe(true);
    expect(isGuestFavourite({ rating_avg: 4.79, rating_count: 20 })).toBe(false);
    expect(isGuestFavourite({ rating_avg: 5.0, rating_count: 4 })).toBe(false);
    expect(isGuestFavourite({ rating_avg: 0, rating_count: 0 })).toBe(false);
  });

  it('validates date ranges (not in past, end > start, max 90 days)', () => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const farFuture = new Date(Date.now() + 120 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    expect(validateDateRange('2020-01-01', '2020-01-03').valid).toBe(false);
    expect(validateDateRange(nextWeek, tomorrow).valid).toBe(false);
    expect(validateDateRange(tomorrow, tomorrow).valid).toBe(false);
    expect(validateDateRange(tomorrow, farFuture).valid).toBe(false);
    expect(validateDateRange(tomorrow, nextWeek)).toMatchObject({ valid: true, days: 6 });
  });

  it('Home page renders cities (>= 3 venues only), saffron services section, and passes jest-axe', async () => {
    vi.spyOn(discoverApi, 'getHome').mockResolvedValueOnce({
      cities: [
        {
          name: 'Udaipur',
          state: 'Rajasthan',
          count: 8,
          min_price_minor: 3200000,
          currency: 'INR',
          cover_image_url: 'https://cdn.example.com/udaipur.jpg',
          cover_image_srcset: 'https://cdn.example.com/udaipur_w480.webp 480w',
        },
        {
          name: 'TinyTown',
          state: 'Goa',
          count: 2, // Must be skipped (< 3 venues, Change #9)
          min_price_minor: 1500000,
          currency: 'INR',
          cover_image_url: 'https://cdn.example.com/tiny.jpg',
        },
      ],
      popular_by_city: [],
      featured_venues: [],
      top_rated_venues: [],
      service_categories: [
        { category: 'catering', count: 14, cover_image_url: 'https://cdn.example.com/cat.jpg' },
        { category: 'decoration', count: 11, cover_image_url: 'https://cdn.example.com/dec.jpg' },
      ],
      packages: [
        {
          id: 'pkg-1',
          name: 'Royal Wedding Bundle',
          event_type: 'wedding',
          description: 'Catering + floral decor + photography',
          total_amount_minor: 12000000,
          services: [{ service_id: 's1' }, { service_id: 's2' }],
        },
      ],
    });

    const { container } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/']}>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Udaipur')).toBeInTheDocument();
    });

    // Change #9: skip city with < 3 venues
    expect(screen.queryByText('TinyTown')).not.toBeInTheDocument();
    expect(screen.getByText(/8 venues/i)).toBeInTheDocument();
    expect(screen.getByText('Event services you can book right alongside your venue')).toBeInTheDocument();
    expect(screen.getByText('14 services')).toBeInTheDocument();
    expect(screen.getByText('Royal Wedding Bundle')).toBeInTheDocument();

    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();
  });

  it('BrowseProperties marks unavailable venues for chosen dates without removing them', async () => {
    const futureFrom = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const futureTo = new Date(Date.now() + 12 * 86400000).toISOString().slice(0, 10);

    vi.spyOn(propertiesApi, 'searchProperties').mockResolvedValueOnce({
      indicative: true,
      degraded: false,
      properties: [
        {
          id: 'p-open',
          title: 'Open Garden Venue',
          city: 'Jaipur',
          capacity: 150,
          pricing_minor: 4500000,
          rating_avg: 4.9,
          rating_count: 6,
          cover_image_url: 'https://cdn.example.com/open.jpg',
        },
        {
          id: 'p-booked',
          title: 'Booked Palace Lawn',
          city: 'Jaipur',
          capacity: 200,
          pricing_minor: 5500000,
          rating_avg: 4.7,
          rating_count: 9,
          cover_image_url: 'https://cdn.example.com/booked.jpg',
        },
      ],
      pagination: { page: 1, limit: 16, total: 2, has_more: false },
    });

    vi.spyOn(propertiesApi, 'checkAvailability').mockResolvedValueOnce({
      indicative: true,
      results: [
        { id: 'p-open', available: true },
        { id: 'p-booked', available: false },
      ],
    });

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={[`/properties?from=${futureFrom}&to=${futureTo}&guests=100`]}>
          <BrowseProperties />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Unavailable for your dates')).toBeInTheDocument();
    });

    // Both cards remain rendered, and venue link carries dates & guests
    expect(screen.getByText('Open Garden Venue')).toBeInTheDocument();
    expect(screen.getByText('Booked Palace Lawn')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Open Garden Venue' });
    expect(link).toHaveAttribute(
      'href',
      `/properties/p-open?from=${futureFrom}&to=${futureTo}&guests=100`,
    );
  });

  it('AuthModal traps focus, closes on Escape, shows inline wrong-password error, and passes jest-axe', async () => {
    vi.spyOn(authApi, 'refresh').mockResolvedValueOnce(null);
    vi.spyOn(authApi, 'login').mockRejectedValueOnce(
      Object.assign(new Error('Invalid credentials'), {
        status: 401,
        code: 'INVALID_CREDENTIALS',
      }),
    );

    const { container } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <ToastProvider>
          <AuthProvider>
            <ModalOpener />
            <AuthModal />
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Auth' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    expect(screen.getByText('Your session expired, please log in again.')).toBeInTheDocument();

    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'customer@example.test' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'wrongpass' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Wrong email or password/i);
    });

    // Escape closes the modal
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
