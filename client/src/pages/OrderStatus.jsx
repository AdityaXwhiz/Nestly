import { useState, useEffect, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ordersApi } from '../api/orders.js';
import { paymentsApi } from '../api/payments.js';
import { reviewsApi } from '../api/reviews.js';
import { formatMoney } from '../utils/money.js';
import { formatDate, formatDateRange } from '../utils/date.js';
import { getFriendlyErrorMessage } from '../utils/errors.js';
import { getOrCreatePaymentIdempotencyKey } from './BookStepper/BookingState.js';
import { Button } from '../components/common/Button.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Spinner } from '../components/common/Spinner.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import './OrderStatus.css';

const TERMINAL_ORDER_STATUSES = new Set(['CONFIRMED', 'FAILED', 'EXPIRED', 'CANCELLED']);

const TIER_LABELS = {
  FULL_7D: 'At least 7 days before start (100% refund)',
  PARTIAL_2D: 'Between 2 and 7 days before start (50% refund)',
  NO_REFUND: 'Less than 2 days before start (0% refund)',
  UNPAID: 'Unpaid booking (no charge made)',
  ADMIN: 'Admin cancellation (100% refund)',
};

const NON_CANCELLABLE_MESSAGES = {
  PAST_START_TIME: 'This booking has already started and can no longer be cancelled.',
  PAYMENT_IN_PROGRESS: 'A payment is currently processing for this order. Wait for payment completion before cancelling.',
  ALREADY_CANCELLED: 'This order has already been cancelled.',
  CANCELLATION_IN_PROGRESS: 'A cancellation is already in progress for this order.',
  NOT_CANCELLABLE: 'This order cannot be cancelled in its current state.',
};

function formatTierLabel(tier) {
  if (!tier) return 'Standard policy';
  return TIER_LABELS[tier] || tier;
}

function parseBookingEndTime(during) {
  if (!during || typeof during !== 'string') return null;
  const parts = during.slice(1, -1).split(',');
  if (parts.length < 2) return null;
  const rawEnd = parts[1].replace(/^"|"$/g, '').trim();
  const parsed = new Date(rawEnd);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function OrderStatus() {
  const { id: orderId } = useParams();
  const queryClient = useQueryClient();

  const [statusAnnouncement, setStatusAnnouncement] = useState('');
  const prevStatusRef = useRef(null);
  const startTimeRef = useRef(Date.now());
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelPreview, setCancelPreview] = useState(null);
  const [policyChangedNotice, setPolicyChangedNotice] = useState(null);
  const [lastCancelResponse, setLastCancelResponse] = useState(null);
  const [localReviews, setLocalReviews] = useState({});
  const [activeReviewDraft, setActiveReviewDraft] = useState(null);
  const [isReviewSubmitting, setIsReviewSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState(null);

  // Fetch order data with controlled polling for non-terminal states
  const {
    data: orderData,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => ordersApi.getOrderById(orderId),
    refetchInterval: (query) => {
      const o = query.state.data?.order || query.state.data;
      if (!o) return 2000;

      // Stop polling on terminal states
      if (TERMINAL_ORDER_STATUSES.has(o.status)) {
        return false;
      }

      // Stop polling after 60 seconds (max duration)
      if (Date.now() - startTimeRef.current > 60000) {
        return false;
      }

      // If payment is PROCESSING or order is HELD, poll every 2s
      return 2000;
    },
  });

  const order = orderData?.order || orderData;
  const payment = order?.payment;
  const latestRefund = payment?.refunds?.[0] || lastCancelResponse?.refund || null;

  // Accessibility: Announce status change to screen readers only when status changes (Change #11)
  useEffect(() => {
    if (order?.status && order.status !== prevStatusRef.current) {
      prevStatusRef.current = order.status;
      setStatusAnnouncement(`Order status changed to ${order.status}`);
    }
  }, [order?.status]);

  // Handle Pay / Retry Payment
  const handlePayNow = async () => {
    if (!orderId || isActionLoading) return;
    setActionError(null);
    setIsActionLoading(true);

    try {
      const idempotencyKey = getOrCreatePaymentIdempotencyKey(orderId);
      await paymentsApi.createPayment({ orderId, idempotencyKey });
      queryClient.invalidateQueries({ queryKey: ['order', orderId] });
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setIsActionLoading(false);
    }
  };

  // Load server-authoritative cancellation preview before asking confirmation
  const handleOpenCancelPreview = async () => {
    if (!orderId || isPreviewLoading || isCancelling) return;
    setActionError(null);
    setPolicyChangedNotice(null);
    setIsPreviewLoading(true);

    try {
      const preview = await ordersApi.getCancellationPreview(orderId);
      setCancelPreview(preview);
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setIsPreviewLoading(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!orderId || !cancelPreview?.cancellable || isCancelling) return;
    setActionError(null);
    setPolicyChangedNotice(null);
    setIsCancelling(true);

    try {
      const result = await ordersApi.cancelOrder(orderId, {
        expected_refund_amount_minor: cancelPreview.refundable_amount_minor,
      });
      setCancelPreview(null);
      setLastCancelResponse(result);
      startTimeRef.current = Date.now();
      await queryClient.invalidateQueries({ queryKey: ['order', orderId] });
    } catch (err) {
      if (err.code === 'POLICY_CHANGED') {
        try {
          const freshPreview = err.details?.preview || (await ordersApi.getCancellationPreview(orderId));
          setCancelPreview(freshPreview);
          setPolicyChangedNotice(
            'The refund policy tier changed since your preview was loaded. Review the updated refund amount below and confirm to cancel.',
          );
        } catch (refreshErr) {
          setActionError(getFriendlyErrorMessage(refreshErr));
        }
      } else {
        setActionError(getFriendlyErrorMessage(err));
      }
    } finally {
      setIsCancelling(false);
    }
  };

  const handleDismissCancel = () => {
    if (isCancelling) return;
    setCancelPreview(null);
    setPolicyChangedNotice(null);
  };

  if (isLoading) {
    return (
      <div className="container" style={{ padding: '4rem 0', textAlign: 'center' }}>
        <Spinner size="lg" message="Loading order details..." />
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="container" style={{ padding: '4rem 0' }}>
        <ErrorMessage
          title="Order Not Found"
          message={error?.message || 'Unable to retrieve order details.'}
        />
        <div style={{ marginTop: '1.5rem', textAlign: 'center' }}>
          <Link to="/orders" className="btn btn-outline">
            View My Orders
          </Link>
        </div>
      </div>
    );
  }

  const getStatusBadgeVariant = (status) => {
    switch (status) {
      case 'CONFIRMED':
        return 'accent';
      case 'CANCELLING':
        return 'warning';
      case 'CANCELLED':
        return 'default';
      case 'HELD':
        return 'default';
      case 'FAILED':
      case 'EXPIRED':
        return 'danger';
      default:
        return 'default';
    }
  };

  const canShowCancelAction =
    (order.status === 'PENDING' ||
      order.status === 'CONFIRMED' ||
      (order.status === 'HELD' && payment?.status !== 'PROCESSING')) &&
    !cancelPreview;

  const cancelledRefundMinor = Number(
    payment?.refunded_amount_minor ??
      lastCancelResponse?.refundable_amount_minor ??
      0,
  );

  const bookingEndDate = parseBookingEndTime(order?.during);
  const referenceNowMs = order?.server_time ? new Date(order.server_time).getTime() : Date.now();
  const isBookingCompleted = Boolean(
    order?.status === 'CONFIRMED' &&
      bookingEndDate &&
      bookingEndDate.getTime() <= referenceNowMs,
  );

  const handleOpenReviewForm = (item, existingReview = null) => {
    setReviewError(null);
    setActiveReviewDraft({
      orderItemId: item.id,
      reviewId: existingReview?.id || null,
      mode: existingReview ? 'edit' : 'create',
      rating: existingReview ? Number(existingReview.rating) : 5,
      comment: existingReview?.comment || '',
    });
  };

  const handleSubmitReview = async (e) => {
    e.preventDefault();
    if (!activeReviewDraft || isReviewSubmitting) return;
    setReviewError(null);
    setIsReviewSubmitting(true);

    try {
      const result =
        activeReviewDraft.mode === 'edit' && activeReviewDraft.reviewId
          ? await reviewsApi.updateReview(activeReviewDraft.reviewId, {
              rating: Number(activeReviewDraft.rating),
              comment: activeReviewDraft.comment,
            })
          : await reviewsApi.createReview({
              order_item_id: activeReviewDraft.orderItemId,
              rating: Number(activeReviewDraft.rating),
              comment: activeReviewDraft.comment,
            });

      const saved = result.owner_review || result.review;
      setLocalReviews((prev) => ({
        ...prev,
        [activeReviewDraft.orderItemId]: {
          ...saved,
          status: saved.status || 'VISIBLE',
        },
      }));
      setActiveReviewDraft(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['order', orderId] }),
        queryClient.invalidateQueries({ queryKey: ['property-reviews'] }),
        queryClient.invalidateQueries({ queryKey: ['property'] }),
      ]);
    } catch (err) {
      setReviewError(getFriendlyErrorMessage(err));
    } finally {
      setIsReviewSubmitting(false);
    }
  };

  const handleDeleteReview = async (itemId, reviewId) => {
    if (!reviewId || isReviewSubmitting) return;
    setReviewError(null);
    setIsReviewSubmitting(true);

    try {
      await reviewsApi.deleteReview(reviewId);
      setLocalReviews((prev) => ({
        ...prev,
        [itemId]: { id: reviewId, status: 'DELETED' },
      }));
      if (activeReviewDraft?.orderItemId === itemId) {
        setActiveReviewDraft(null);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['order', orderId] }),
        queryClient.invalidateQueries({ queryKey: ['property-reviews'] }),
        queryClient.invalidateQueries({ queryKey: ['property'] }),
      ]);
    } catch (err) {
      setReviewError(getFriendlyErrorMessage(err));
    } finally {
      setIsReviewSubmitting(false);
    }
  };

  return (
    <div className="container order-status-page">
      {/* Polite live region for screen readers (Change #11) */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {statusAnnouncement}
      </div>

      <div className="order-status-card">
        <div className="order-header-row">
          <div>
            <span className="order-id-label">Order #{order.id.slice(0, 8)}</span>
            <h1 className="order-title">Order Status</h1>
          </div>
          <Badge variant={getStatusBadgeVariant(order.status)}>{order.status}</Badge>
        </div>

        {actionError && <ErrorMessage message={actionError} />}

        {/* Action Branching based on Order Status + Payment Status (Change #2) */}
        {order.status === 'CONFIRMED' && (
          <div className="order-action-banner confirmed">
            <h2 style={{ margin: 0, fontSize: 'var(--font-size-lg)', fontWeight: 'bold' }}>✓ Reservation Confirmed!</h2>
            <p style={{ margin: 0, fontSize: 'var(--font-size-sm)' }}>
              Your reservation has been confirmed and payment was completed. Thank you for booking with Nestly.
            </p>
          </div>
        )}

        {order.status === 'CANCELLING' && (
          <div className="order-action-banner cancelling">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <Spinner size="sm" />
              <div>
                <h2 style={{ margin: 0, fontSize: 'var(--font-size-lg)', fontWeight: 'bold' }}>Cancellation in Progress</h2>
                <p style={{ margin: 0, fontSize: 'var(--font-size-sm)' }}>
                  {latestRefund?.status === 'FAILED'
                    ? 'Your booking dates are released, but the refund could not be completed automatically. Please contact support with your order ID.'
                    : 'Your booking dates are released and we are finalizing your refund with the payment provider.'}
                </p>
              </div>
            </div>
          </div>
        )}

        {order.status === 'CANCELLED' && (
          <div className="order-action-banner cancelled">
            <h2 style={{ margin: 0, fontSize: 'var(--font-size-lg)', fontWeight: 'bold' }}>Order Cancelled</h2>
            <p style={{ margin: 0, fontSize: 'var(--font-size-sm)' }}>
              {payment
                ? cancelledRefundMinor > 0
                  ? `Refund processed: ${formatMoney(cancelledRefundMinor, order.currency)}${latestRefund?.status ? ` (${latestRefund.status})` : ''}.`
                  : 'No refund applies under the cancellation policy tier.'
                : 'Cancelled prior to payment. No charge was made.'}
            </p>
            {(order.cancellation_tier || lastCancelResponse?.cancellation_tier) && (
              <p style={{ margin: 0, fontSize: 'var(--font-size-xs)' }}>
                Policy applied: {formatTierLabel(order.cancellation_tier || lastCancelResponse?.cancellation_tier)}
                {(order.cancellation_reason || lastCancelResponse?.cancellation_reason) === 'ADMIN'
                  ? ' • Cancelled by Admin'
                  : ''}
              </p>
            )}
            <div style={{ marginTop: '0.5rem' }}>
              <Link to="/properties" className="btn btn-outline">
                Browse Properties
              </Link>
            </div>
          </div>
        )}

        {order.status === 'HELD' && payment?.status === 'PROCESSING' && (
          <div className="order-action-banner processing">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <Spinner size="sm" />
              <div>
                <h2 style={{ margin: 0, fontSize: 'var(--font-size-lg)', fontWeight: 'bold' }}>Payment Processing</h2>
                <p style={{ margin: 0, fontSize: 'var(--font-size-sm)' }}>
                  We are finalizing your payment with the provider. This page will update automatically.
                </p>
              </div>
            </div>
          </div>
        )}

        {order.status === 'HELD' && (!payment || payment.status === 'FAILED') && (
          <div className="order-action-banner processing">
            <div>
              <h2 style={{ margin: 0, fontSize: 'var(--font-size-lg)', fontWeight: 'bold' }}>Reservation Held</h2>
              <p style={{ margin: 0, fontSize: 'var(--font-size-sm)' }}>
                Your inventory is held. Please complete payment to confirm your booking.
              </p>
            </div>
            <div style={{ marginTop: '0.5rem' }}>
              <Button
                variant="primary"
                onClick={handlePayNow}
                disabled={isActionLoading || isCancelling}
              >
                {isActionLoading ? 'Processing...' : 'Pay Now'}
              </Button>
            </div>
          </div>
        )}

        {(order.status === 'FAILED' || order.status === 'EXPIRED') && (
          <div className="order-action-banner failed">
            <h2 style={{ margin: 0, fontSize: 'var(--font-size-lg)', fontWeight: 'bold' }}>Order Not Completed</h2>
            <p style={{ margin: 0, fontSize: 'var(--font-size-sm)' }}>
              This reservation was {order.status.toLowerCase()}. You can start a new booking at any time.
            </p>
            <div style={{ marginTop: '0.5rem' }}>
              <Link to="/properties" className="btn btn-outline">
                Browse Properties
              </Link>
            </div>
          </div>
        )}

        {canShowCancelAction && (
          <div className="cancel-action-row">
            <span className="cancel-helper-text">
              Plans changed? Preview your eligible refund before cancelling.
            </span>
            <Button
              variant="outline"
              onClick={handleOpenCancelPreview}
              loading={isPreviewLoading}
              disabled={isActionLoading}
              className="btn-cancel-outline"
            >
              Cancel Order
            </Button>
          </div>
        )}

        {cancelPreview && (
          <section className="cancel-preview-panel" aria-label="Cancellation confirmation">
            <h2 style={{ margin: 0, fontSize: 'var(--font-size-base)', fontWeight: 'bold' }}>
              {cancelPreview.cancellable ? 'Confirm Order Cancellation' : 'Cancellation Unavailable'}
            </h2>

            {policyChangedNotice && (
              <div className="cancel-policy-alert" role="alert">
                {policyChangedNotice}
              </div>
            )}

            {cancelPreview.cancellable ? (
              <>
                <div className="cancel-preview-details">
                  <div>
                    <span className="detail-item-label">Policy Tier</span>
                    <div className="detail-item-value">{formatTierLabel(cancelPreview.tier)}</div>
                  </div>
                  <div>
                    <span className="detail-item-label">Estimated Refund</span>
                    <div className="detail-item-value cancel-refund-amount">
                      {formatMoney(
                        cancelPreview.refundable_amount_minor,
                        cancelPreview.currency || order.currency,
                      )}{' '}
                      ({cancelPreview.refund_percentage}%)
                    </div>
                  </div>
                </div>
                <p className="cancel-fee-note">
                  {cancelPreview.refundable_amount_minor > 0
                    ? 'Nestly absorbs payment processing fees; you receive the full policy percentage above, rounded down to the nearest minor unit.'
                    : 'Your dates and inventory will be released immediately upon cancellation.'}
                </p>
                <div className="cancel-confirm-actions">
                  <Button
                    variant="primary"
                    onClick={handleConfirmCancel}
                    loading={isCancelling}
                    className="btn-cancel-confirm"
                  >
                    {isCancelling ? 'Cancelling...' : 'Confirm Cancellation'}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={handleDismissCancel}
                    disabled={isCancelling}
                  >
                    Keep Booking
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p style={{ margin: 0, fontSize: 'var(--font-size-sm)' }}>
                  {NON_CANCELLABLE_MESSAGES[cancelPreview.reason_code] ||
                    NON_CANCELLABLE_MESSAGES.NOT_CANCELLABLE}
                </p>
                <div className="cancel-confirm-actions">
                  <Button variant="secondary" onClick={handleDismissCancel}>
                    Dismiss
                  </Button>
                </div>
              </>
            )}
          </section>
        )}

        {/* Order Details Grid */}
        <div className="order-details-grid">
          <div>
            <span className="detail-item-label">Created Date</span>
            <div className="detail-item-value">{formatDate(order.created_at)}</div>
          </div>
          <div>
            <span className="detail-item-label">Guest Count</span>
            <div className="detail-item-value">{order.guest_count || 1} Guests</div>
          </div>
          <div>
            <span className="detail-item-label">Reservation Dates</span>
            <div className="detail-item-value">
              {formatDateRange(order.during)}
            </div>
          </div>
          <div>
            <span className="detail-item-label">Payment ID</span>
            <div className="detail-item-value">
              {payment?.id ? `${payment.id.slice(0, 8)} (${payment.status})` : 'None'}
            </div>
          </div>
        </div>

        {/* Line Items Table */}
        <div>
          <h2 style={{ fontSize: 'var(--font-size-base)', fontWeight: 'bold', marginBottom: '1rem' }}>
            Booked Items
          </h2>
          <table className="order-items-table" aria-label="Booked items">
            <thead>
              <tr>
                <th scope="col" style={{ textAlign: 'left' }}>Item</th>
                <th scope="col" style={{ textAlign: 'center' }}>Qty</th>
                <th scope="col" style={{ textAlign: 'right' }}>Unit Price</th>
              </tr>
            </thead>
            <tbody>
              {order.items?.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div style={{ fontWeight: '500' }}>
                      {item.title || (item.resource_type === 'PROPERTY' ? 'Property Rental' : `Service (${item.resource_type})`)}
                    </div>
                    {item.slot && (
                      <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                        Slot: {item.slot}
                      </div>
                    )}
                  </td>
                  <td style={{ textAlign: 'center' }}>{item.quantity}</td>
                  <td style={{ textAlign: 'right' }}>{formatMoney(item.unit_price_minor ?? item.price_minor, order.currency)}</td>
                </tr>
              ))}
              <tr className="order-footer-total">
                <th scope="row" colSpan={2} style={{ textAlign: 'left' }}>Total Paid / Due</th>
                <td style={{ textAlign: 'right' }}>{formatMoney(order.total_amount_minor ?? order.total_minor, order.currency)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {isBookingCompleted && order.items?.length > 0 && (
          <section
            style={{
              borderTop: '1px solid var(--color-border-subtle)',
              paddingTop: '1.25rem',
              marginTop: '0.5rem',
            }}
            aria-label="Reviews for your completed booking"
          >
            <h2 style={{ fontSize: 'var(--font-size-base)', fontWeight: 'bold', margin: '0 0 0.75rem' }}>
              Reviews for Your Booking
            </h2>

            {reviewError && <ErrorMessage message={reviewError} />}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {order.items.map((item) => {
                const currentReview =
                  localReviews[item.id] !== undefined ? localReviews[item.id] : item.review || null;
                const isEditingThisItem = activeReviewDraft?.orderItemId === item.id;
                const canEdit =
                  currentReview?.status === 'VISIBLE' &&
                  (!currentReview.editable_until ||
                    new Date(currentReview.editable_until).getTime() > referenceNowMs);

                return (
                  <div
                    key={item.id}
                    style={{
                      border: '1px solid var(--color-border-subtle)',
                      borderRadius: 'var(--radius-md)',
                      padding: '1rem',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <strong>
                        {item.title || (item.resource_type === 'PROPERTY' ? 'Property Rental' : `Service (${item.resource_type})`)}
                      </strong>
                      {!currentReview && !isEditingThisItem && (
                        <Button
                          variant="outline"
                          onClick={() => handleOpenReviewForm(item)}
                        >
                          Write a Review
                        </Button>
                      )}
                    </div>

                    {currentReview?.status === 'VISIBLE' && !isEditingThisItem && (
                      <div style={{ marginTop: '0.75rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                          <Badge variant="accent" aria-label={`Rated ${currentReview.rating} out of 5`}>
                            ★ {currentReview.rating} / 5
                          </Badge>
                          <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                            Submitted
                          </span>
                        </div>
                        {currentReview.comment && (
                          <p style={{ margin: '0 0 0.5rem', whiteSpace: 'pre-wrap' }}>
                            {currentReview.comment}
                          </p>
                        )}
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          {canEdit && (
                            <Button
                              variant="outline"
                              onClick={() => handleOpenReviewForm(item, currentReview)}
                              disabled={isReviewSubmitting}
                            >
                              Edit Review
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            onClick={() => handleDeleteReview(item.id, currentReview.id)}
                            disabled={isReviewSubmitting}
                          >
                            Delete Review
                          </Button>
                        </div>
                      </div>
                    )}

                    {(currentReview?.status === 'DELETED' || currentReview?.status === 'HIDDEN') && (
                      <p style={{ margin: '0.5rem 0 0', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                        Your review for this item has been removed.
                      </p>
                    )}

                    {isEditingThisItem && (
                      <form onSubmit={handleSubmitReview} style={{ marginTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        <div>
                          <label htmlFor={`rating-${item.id}`} style={{ display: 'block', fontSize: 'var(--font-size-sm)', fontWeight: 500, marginBottom: '0.25rem' }}>
                            Rating
                          </label>
                          <select
                            id={`rating-${item.id}`}
                            className="input-control"
                            value={activeReviewDraft.rating}
                            onChange={(e) =>
                              setActiveReviewDraft((prev) => ({ ...prev, rating: Number(e.target.value) }))
                            }
                          >
                            <option value={5}>5 - Excellent</option>
                            <option value={4}>4 - Good</option>
                            <option value={3}>3 - Okay</option>
                            <option value={2}>2 - Poor</option>
                            <option value={1}>1 - Very Poor</option>
                          </select>
                        </div>

                        <div>
                          <label htmlFor={`comment-${item.id}`} style={{ display: 'block', fontSize: 'var(--font-size-sm)', fontWeight: 500, marginBottom: '0.25rem' }}>
                            Comment (optional)
                          </label>
                          <textarea
                            id={`comment-${item.id}`}
                            className="input-control"
                            rows={3}
                            maxLength={1000}
                            value={activeReviewDraft.comment}
                            onChange={(e) =>
                              setActiveReviewDraft((prev) => ({ ...prev, comment: e.target.value }))
                            }
                            placeholder="Share details of your experience (up to 1000 characters)"
                          />
                        </div>

                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <Button type="submit" variant="primary" loading={isReviewSubmitting}>
                            {activeReviewDraft.mode === 'edit' ? 'Save Review Changes' : 'Submit Review'}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => setActiveReviewDraft(null)}
                            disabled={isReviewSubmitting}
                          >
                            Cancel
                          </Button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '1rem' }}>
          <Link to="/orders" className="btn btn-outline">
            ← Back to Orders
          </Link>
          <Link to="/properties" className="btn btn-secondary">
            Browse More Properties
          </Link>
        </div>
      </div>
    </div>
  );
}
