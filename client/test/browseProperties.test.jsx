import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { axe } from 'jest-axe';
import { BrowseProperties } from '../src/pages/BrowseProperties.jsx';
import { propertiesApi } from '../src/api/properties.js';

describe('BrowseProperties Component', () => {
  let queryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
    });
    vi.restoreAllMocks();
  });

  const mockProperties = [
    {
      id: 'prop-1',
      title: 'Serene Villa in Bangalore',
      description: 'Spacious private villa for weekend retreats',
      location: 'Bangalore',
      city: 'Bangalore',
      property_type: 'villa',
      capacity: 12,
      pricing_minor: 2500000,
      currency: 'INR',
      amenities: ['wifi', 'parking', 'pool'],
      cover_image_url: 'https://cdn.example.com/properties/prop-1/cover.webp',
      cover_image_srcset:
        'https://cdn.example.com/properties/prop-1/cover_w480.webp 480w, https://cdn.example.com/properties/prop-1/cover_w960.webp 960w',
      rating_avg: 4.9,
      rating_count: 8,
    },
    {
      id: 'prop-2',
      title: 'Cozy Heritage Home',
      description: 'Charming vintage house for small family gatherings',
      location: 'Mysore',
      city: 'Mysore',
      property_type: 'heritage',
      capacity: 6,
      pricing_minor: 850000,
      currency: 'INR',
      amenities: ['wifi', 'kitchen'],
      cover_image_url: null,
      rating_avg: 4.6,
      rating_count: 3,
    },
  ];

  it('renders venue results with per-day pricing, WebP srcset, Guest favourite rule and fallback image', async () => {
    vi.spyOn(propertiesApi, 'searchProperties').mockResolvedValueOnce({
      indicative: true,
      degraded: false,
      properties: [
        ...mockProperties,
        {
          id: 'prop-3',
          title: 'Sunset Courtyard Garden',
          city: 'Jaipur',
          property_type: 'garden',
          capacity: 80,
          pricing_minor: 1400000,
          currency: 'INR',
          rating_avg: 4.5,
          rating_count: 2,
          cover_image_url: 'https://cdn.example.com/properties/prop-3/cover.webp',
          cover_image_srcset: 'https://cdn.example.com/properties/prop-3/cover_w480.webp 480w',
        },
      ],
      pagination: { page: 1, limit: 16, total: 3, has_more: false },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/properties']}>
          <BrowseProperties />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Serene Villa in Bangalore')).toBeInTheDocument();
    });

    expect(screen.getByText('3 venues across India')).toBeInTheDocument();
    expect(screen.getByText('Cozy Heritage Home')).toBeInTheDocument();

    // Per-day money formatting (no "per night" copy)
    expect(screen.getAllByText(/₹\s?25,000/).length).toBeGreaterThan(0);
    expect(screen.getByText(/₹\s?8,500/)).toBeInTheDocument();
    expect(screen.queryByText(/per night/i)).not.toBeInTheDocument();

    // Capacity
    expect(screen.getByText('Up to 12 guests')).toBeInTheDocument();
    expect(screen.getByText('Up to 6 guests')).toBeInTheDocument();

    // Guest favourite appears only on prop-1 (4.9, 8 reviews), NOT on prop-2 (4.6, 3 reviews)
    expect(screen.getAllByText('Guest favourite')).toHaveLength(1);

    // Responsive WebP srcset + eager LCP priority on card 0 + lazy loading below the fold
    const firstImage = screen.getByAltText('Serene Villa in Bangalore');
    expect(firstImage).toHaveAttribute('loading', 'eager');
    expect(firstImage).toHaveAttribute('fetchpriority', 'high');
    expect(firstImage).toHaveAttribute('decoding', 'async');
    expect(firstImage).toHaveAttribute('srcset', expect.stringContaining('480w'));
    expect(firstImage).toHaveAttribute('src', 'https://cdn.example.com/properties/prop-1/cover.webp');

    const thirdImage = screen.getByAltText('Sunset Courtyard Garden');
    expect(thirdImage).toHaveAttribute('loading', 'lazy');
    expect(thirdImage).toHaveAttribute('decoding', 'async');

    // Accessible fallback for missing image
    expect(screen.getByLabelText('Cozy Heritage Home')).toBeInTheDocument();
  });

  it('displays degraded notice when search is in degraded fallback mode', async () => {
    vi.spyOn(propertiesApi, 'searchProperties').mockResolvedValueOnce({
      indicative: true,
      degraded: true,
      properties: mockProperties,
      pagination: { page: 1, limit: 16, total: 2, has_more: false },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/properties']}>
          <BrowseProperties />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/simplified fallback mode/i)).toBeInTheDocument();
    });
  });

  it('displays helpful empty state when no venues match', async () => {
    vi.spyOn(propertiesApi, 'searchProperties').mockResolvedValueOnce({
      indicative: true,
      degraded: false,
      properties: [],
      pagination: { page: 1, limit: 16, total: 0, has_more: false },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/properties']}>
          <BrowseProperties />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('No venues match those filters')).toBeInTheDocument();
    });
  });

  it('passes jest-axe accessibility checks', async () => {
    vi.spyOn(propertiesApi, 'searchProperties').mockResolvedValueOnce({
      indicative: true,
      degraded: false,
      properties: mockProperties,
      pagination: { page: 1, limit: 16, total: 2, has_more: false },
    });

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/properties']}>
          <BrowseProperties />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Serene Villa in Bangalore')).toBeInTheDocument();
    });

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});
