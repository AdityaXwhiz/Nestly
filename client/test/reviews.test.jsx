import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PropertyDetail } from '../src/pages/PropertyDetail.jsx';
import { OrderStatus } from '../src/pages/OrderStatus.jsx';
import { BrowseProperties } from '../src/pages/BrowseProperties.jsx';
import { propertiesApi } from '../src/api/properties.js';
import { ordersApi } from '../src/api/orders.js';
import { reviewsApi } from '../src/api/reviews.js';
import * as AuthContextModule from '../src/context/AuthContext.jsx';

expect.extend(toHaveNoViolations);

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

describe('Step 14C Reviews Client UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { id: 'cust-1', email: 'guest@example.com', role: 'CUSTOMER' },
      isAuthenticated: true,
      isLoading: false,
    });
  });

  it('displays paginated property reviews and safely escapes HTML/script comments', async () => {
    vi.spyOn(propertiesApi, 'getPropertyById').mockResolvedValueOnce({
      id: 'prop-1',
      title: 'Coastal Sanctuary',
      description: 'Quiet home near the beach',
      location: 'Alibaug',
      capacity: 10,
      pricing_minor: 1500000,
      currency: 'INR',
      amenities: ['wifi'],
      rating_count: 2,
      rating_avg: 4.5,
      images: [],
    });

    const getReviewsSpy = vi
      .spyOn(reviewsApi, 'getPropertyReviews')
      .mockResolvedValueOnce({
        reviews: [
          {
            id: 'rev-1',
            rating: 5,
            reviewer_first_name: 'Aarav',
            comment: '<script>window.__xss = true;</script> Clean rooms & friendly host!',
            created_at: '2026-11-20T10:00:00.000Z',
          },
        ],
        summary: { rating_avg: 4.5, rating_count: 2 },
        pagination: { page: 1, limit: 10, total: 2, totalPages: 2 },
      })
      .mockResolvedValueOnce({
        reviews: [
          {
            id: 'rev-2',
            rating: 4,
            reviewer_first_name: 'Verified Guest',
            comment: 'Great pool access.',
            created_at: '2026-11-18T10:00:00.000Z',
          },
        ],
        summary: { rating_avg: 4.5, rating_count: 2 },
        pagination: { page: 2, limit: 10, total: 2, totalPages: 2 },
      });

    const { container } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/properties/prop-1']}>
          <Routes>
            <Route path="/properties/:id" element={<PropertyDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Aarav')).toBeInTheDocument();
    });

    // Literal escaped script text is shown; zero <script> element is injected into DOM
    expect(screen.getByText(/<script>window.__xss = true;<\/script>/)).toBeInTheDocument();
    expect(container.querySelectorAll('script').length).toBe(0);
    expect(screen.getAllByText(/4\.5/).length).toBeGreaterThan(0);

    // Pagination Next button loads page 2
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(screen.getByText('Great pool access.')).toBeInTheDocument();
    });
    expect(getReviewsSpy).toHaveBeenCalledTimes(2);

    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();
  });

  it('allows reviewing, editing, and deleting a review on a completed CONFIRMED order', async () => {
    const pastCompletedOrder = {
      id: '11111111-1111-4111-8111-111111111111',
      status: 'CONFIRMED',
      total_amount_minor: 200000,
      currency: 'INR',
      guest_count: 2,
      created_at: '2026-10-01T10:00:00Z',
      during: '["2026-10-10T00:00:00Z","2026-10-12T00:00:00Z")',
      server_time: '2026-11-27T10:00:00Z',
      items: [
        {
          id: 'item-1',
          resource_type: 'PROPERTY',
          resource_id: 'prop-1',
          title: 'Sunset Pavilion',
          quantity: 2,
          unit_price_minor: 100000,
          review: null,
        },
      ],
      payment: {
        id: 'pay-1',
        status: 'SUCCESS',
        amount_minor: 200000,
        currency: 'INR',
      },
    };

    vi.spyOn(ordersApi, 'getOrderById').mockResolvedValue(pastCompletedOrder);

    const createSpy = vi.spyOn(reviewsApi, 'createReview').mockResolvedValueOnce({
      review: { id: 'rev-new', rating: 5, comment: 'Lovely lawn' },
      owner_review: {
        id: 'rev-new',
        order_item_id: 'item-1',
        rating: 5,
        comment: 'Lovely lawn',
        status: 'VISIBLE',
        editable_until: '2099-01-01T00:00:00Z',
      },
    });

    const updateSpy = vi.spyOn(reviewsApi, 'updateReview').mockResolvedValueOnce({
      review: { id: 'rev-new', rating: 4, comment: 'Updated comment' },
      owner_review: {
        id: 'rev-new',
        order_item_id: 'item-1',
        rating: 4,
        comment: 'Updated comment',
        status: 'VISIBLE',
        editable_until: '2099-01-01T00:00:00Z',
      },
    });

    const deleteSpy = vi.spyOn(reviewsApi, 'deleteReview').mockResolvedValueOnce({
      review: { id: 'rev-new', status: 'DELETED' },
      rating_summary: { rating_sum: 0, rating_count: 0, rating_avg: 0 },
    });

    const { container } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={[`/orders/${pastCompletedOrder.id}`]}>
          <Routes>
            <Route path="/orders/:id" element={<OrderStatus />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Write a Review' })).toBeInTheDocument();
    });

    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();

    // Open & submit review
    fireEvent.click(screen.getByRole('button', { name: 'Write a Review' }));
    fireEvent.change(screen.getByLabelText('Rating'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Comment (optional)'), { target: { value: 'Lovely lawn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Review' }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({
        order_item_id: 'item-1',
        rating: 5,
        comment: 'Lovely lawn',
      });
    });

    await waitFor(() => {
      expect(screen.getByText('Lovely lawn')).toBeInTheDocument();
    });

    // Edit review
    fireEvent.click(screen.getByRole('button', { name: 'Edit Review' }));
    fireEvent.change(screen.getByLabelText('Rating'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Comment (optional)'), { target: { value: 'Updated comment' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Review Changes' }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('rev-new', {
        rating: 4,
        comment: 'Updated comment',
      });
    });

    await waitFor(() => {
      expect(screen.getByText('Updated comment')).toBeInTheDocument();
    });

    // Delete review (protected by ConfirmModal)
    fireEvent.click(screen.getByRole('button', { name: 'Delete Review' }));
    const confirmBtn = await screen.findByRole('button', { name: 'Confirm Delete' });
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith('rev-new');
    });

    await waitFor(() => {
      expect(screen.getByText(/Your review for this item has been removed/i)).toBeInTheDocument();
    });
  });

  it('passes min_rating and sort query filters from BrowseProperties to search API', async () => {
    const searchSpy = vi.spyOn(propertiesApi, 'searchProperties').mockResolvedValue({
      indicative: true,
      degraded: false,
      properties: [
        {
          id: 'prop-top',
          title: 'Five Star Villa',
          location: 'Coorg',
          capacity: 8,
          pricing_minor: 1800000,
          rating_avg: 4.8,
          rating_count: 5,
          amenities: [],
        },
      ],
      pagination: { page: 1, limit: 12, total: 1, has_more: false },
    });

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/properties']}>
          <BrowseProperties />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Five Star Villa')).toBeInTheDocument();
    });
    expect(screen.getByText('4.8')).toBeInTheDocument();
    expect(screen.getByText('Guest favourite')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Rated 4.5+' }));
    fireEvent.change(screen.getByLabelText('Sort venues'), { target: { value: 'rating_desc' } });

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          min_rating: 4.5,
          sort: 'rating_desc',
        }),
      );
    });
  });
});
