import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OrderStatus } from '../src/pages/OrderStatus.jsx';
import { ordersApi } from '../src/api/orders.js';
import { ApiError } from '../src/api/client.js';

expect.extend(toHaveNoViolations);

function renderOrderStatus(orderId = '11111111-1111-4111-8111-111111111111') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/orders/${orderId}`]}>
        <Routes>
          <Route path="/orders/:id" element={<OrderStatus />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Step 14A Order Cancellation UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const baseConfirmedOrder = {
    id: '11111111-1111-4111-8111-111111111111',
    status: 'CONFIRMED',
    total_amount_minor: 100000,
    currency: 'INR',
    guest_count: 2,
    created_at: '2026-11-24T10:00:00Z',
    during: '["2026-12-20T00:00:00Z","2026-12-22T00:00:00Z")',
    items: [
      {
        id: 'item-1',
        resource_type: 'PROPERTY',
        resource_id: 'prop-1',
        title: 'Sunrise Villa',
        quantity: 2,
        unit_price_minor: 50000,
      },
    ],
    payment: {
      id: 'pay-1',
      status: 'SUCCESS',
      amount_minor: 100000,
      currency: 'INR',
      refunded_amount_minor: 0,
      refunds: [],
    },
  };

  it('loads server preview, submits expected_refund_amount_minor, shows CANCELLED banner, and passes axe audit', async () => {
    const getOrderSpy = vi
      .spyOn(ordersApi, 'getOrderById')
      .mockResolvedValueOnce(baseConfirmedOrder)
      .mockResolvedValueOnce({
        ...baseConfirmedOrder,
        status: 'CANCELLED',
        cancellation_tier: 'FULL_7D',
        cancellation_reason: 'CUSTOMER_REQUESTED',
        payment: {
          ...baseConfirmedOrder.payment,
          status: 'REFUNDED',
          refunded_amount_minor: 100000,
          refunds: [{ id: 'ref-1', status: 'SUCCEEDED', amount_minor: 100000 }],
        },
      });

    const previewSpy = vi.spyOn(ordersApi, 'getCancellationPreview').mockResolvedValue({
      order_id: baseConfirmedOrder.id,
      cancellable: true,
      reason_code: null,
      tier: 'FULL_7D',
      refund_percentage: 100,
      refundable_amount_minor: 100000,
      currency: 'INR',
    });

    const cancelSpy = vi.spyOn(ordersApi, 'cancelOrder').mockResolvedValue({
      order_id: baseConfirmedOrder.id,
      status: 'CANCELLED',
      cancellation_tier: 'FULL_7D',
      refundable_amount_minor: 100000,
      refund_percentage: 100,
      refund: { id: 'ref-1', status: 'SUCCEEDED', amount_minor: 100000 },
    });

    const { container } = renderOrderStatus(baseConfirmedOrder.id);

    await screen.findByText(/Reservation Confirmed!/i);
    fireEvent.click(screen.getByRole('button', { name: /Cancel Order/i }));

    await screen.findByText(/Confirm Order Cancellation/i);
    expect(previewSpy).toHaveBeenCalledWith(baseConfirmedOrder.id);
    expect(screen.getByText(/At least 7 days before start \(100% refund\)/i)).toBeInTheDocument();

    const previewAxe = await axe(container);
    expect(previewAxe).toHaveNoViolations();

    fireEvent.click(screen.getByRole('button', { name: /Confirm Cancellation/i }));

    await waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledWith(baseConfirmedOrder.id, {
        expected_refund_amount_minor: 100000,
      });
    });

    await screen.findByText(/Order Cancelled/i);
    expect(getOrderSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Refund processed:/i)).toBeInTheDocument();

    const finalAxe = await axe(container);
    expect(finalAxe).toHaveNoViolations();
  });

  it('re-shows updated confirmation when backend returns 409 POLICY_CHANGED (Change #5)', async () => {
    vi.spyOn(ordersApi, 'getOrderById')
      .mockResolvedValueOnce(baseConfirmedOrder)
      .mockResolvedValueOnce({
        ...baseConfirmedOrder,
        status: 'CANCELLED',
        cancellation_tier: 'PARTIAL_2D',
        payment: {
          ...baseConfirmedOrder.payment,
          status: 'PARTIALLY_REFUNDED',
          refunded_amount_minor: 50000,
          refunds: [{ id: 'ref-2', status: 'SUCCEEDED', amount_minor: 50000 }],
        },
      });

    vi.spyOn(ordersApi, 'getCancellationPreview').mockResolvedValue({
      order_id: baseConfirmedOrder.id,
      cancellable: true,
      reason_code: null,
      tier: 'FULL_7D',
      refund_percentage: 100,
      refundable_amount_minor: 100000,
      currency: 'INR',
    });

    const cancelSpy = vi
      .spyOn(ordersApi, 'cancelOrder')
      .mockRejectedValueOnce(
        new ApiError(409, 'POLICY_CHANGED', 'Tier changed', {
          details: {
            preview: {
              order_id: baseConfirmedOrder.id,
              cancellable: true,
              reason_code: null,
              tier: 'PARTIAL_2D',
              refund_percentage: 50,
              refundable_amount_minor: 50000,
              currency: 'INR',
            },
          },
        }),
      )
      .mockResolvedValueOnce({
        order_id: baseConfirmedOrder.id,
        status: 'CANCELLED',
        cancellation_tier: 'PARTIAL_2D',
        refundable_amount_minor: 50000,
        refund_percentage: 50,
        refund: { id: 'ref-2', status: 'SUCCEEDED', amount_minor: 50000 },
      });

    renderOrderStatus(baseConfirmedOrder.id);

    await screen.findByText(/Reservation Confirmed!/i);
    fireEvent.click(screen.getByRole('button', { name: /Cancel Order/i }));
    await screen.findByText(/Confirm Order Cancellation/i);

    fireEvent.click(screen.getByRole('button', { name: /Confirm Cancellation/i }));

    await screen.findByRole('alert');
    expect(screen.getByRole('alert')).toHaveTextContent(/policy tier changed/i);
    expect(screen.getByText(/Between 2 and 7 days before start \(50% refund\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirm Cancellation/i }));

    await waitFor(() => {
      expect(cancelSpy).toHaveBeenNthCalledWith(2, baseConfirmedOrder.id, {
        expected_refund_amount_minor: 50000,
      });
    });

    await screen.findByText(/Order Cancelled/i);
  });

  it('displays server non-cancellable explanation when PAST_START_TIME', async () => {
    vi.spyOn(ordersApi, 'getOrderById').mockResolvedValue(baseConfirmedOrder);
    vi.spyOn(ordersApi, 'getCancellationPreview').mockResolvedValue({
      order_id: baseConfirmedOrder.id,
      cancellable: false,
      reason_code: 'PAST_START_TIME',
      tier: null,
      refund_percentage: 0,
      refundable_amount_minor: 0,
      currency: 'INR',
    });

    renderOrderStatus(baseConfirmedOrder.id);

    await screen.findByText(/Reservation Confirmed!/i);
    fireEvent.click(screen.getByRole('button', { name: /Cancel Order/i }));

    await screen.findByText(/Cancellation Unavailable/i);
    expect(screen.getByText(/already started and can no longer be cancelled/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirm Cancellation/i })).not.toBeInTheDocument();
  });
});
