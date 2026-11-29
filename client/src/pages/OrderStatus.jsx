import { useState, useEffect, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CalendarPlus,
  Printer,
  Building2,
  Sparkles,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  MapPin,
  Users,
  ShieldCheck,
  MessageSquare,
} from 'lucide-react';
import { ordersApi } from '../api/orders.js';
import { paymentsApi } from '../api/payments.js';
import { reviewsApi } from '../api/reviews.js';
import { formatMoney } from '../utils/money.js';
import { formatDate, formatDateRange } from '../utils/date.js';
import { downloadOrderIcs, parseDuringRange } from '../utils/ics.js';
import { getFriendlyErrorMessage } from '../utils/errors.js';
import { getServiceCategoryMeta } from '../utils/catalog.js';
import { getOrCreatePaymentIdempotencyKey } from './BookStepper/BookingState.js';
import { useToast } from '../context/ToastContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { Button } from '../components/common/Button.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { ResponsiveImage } from '../components/common/ResponsiveImage.jsx';
import { ConfirmModal } from '../components/common/ConfirmModal.jsx';
import { MessageComposerModal } from '../components/messages/MessageComposerModal.jsx';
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

export function OrderStatus() {
  const { id: orderId } = useParams();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  useDocumentTitle(orderId ? `Trip #${orderId.slice(0, 8)}` : 'Trip Details');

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
  const [pendingReviewDelete, setPendingReviewDelete] = useState(null);
  const [messageModalOpen, setMessageModalOpen] = useState(false);

  const {
    data: orderData,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => ordersApi.getOrderById(orderId),
    refetchInterval: (query) => {
      const o = query.state.data?.order || query.state.data;
      if (!o) return 2000;
      if (TERMINAL_ORDER_STATUSES.has(o.status)) return false;
      if (Date.now() - startTimeRef.current > 60000) return false;
      return 2000;
    },
  });

  const order = orderData?.order || orderData;
  const payment = order?.payment;
  const latestRefund = payment?.refunds?.[0] || lastCancelResponse?.refund || null;

  useEffect(() => {
    if (order?.status && order.status !== prevStatusRef.current) {
      prevStatusRef.current = order.status;
      setStatusAnnouncement(`Order status changed to ${order.status}`);
    }
  }, [order?.status]);

  const handlePayNow = async () => {
    if (!orderId || isActionLoading) return;
    setActionError(null);
    setIsActionLoading(true);
    try {
      const idempotencyKey = getOrCreatePaymentIdempotencyKey(orderId);
      await paymentsApi.createPayment({ orderId, idempotencyKey });
      queryClient.invalidateQueries({ queryKey: ['order', orderId] });
      showToast('Test Mode payment initiated.', { variant: 'info' });
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setIsActionLoading(false);
    }
  };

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
      showToast('Order cancelled.', { variant: 'info' });
    } catch (err) {
      if (err.code === 'POLICY_CHANGED') {
        try {
          const freshPreview =
            err.details?.preview || (await ordersApi.getCancellationPreview(orderId));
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

  const handleDownloadIcs = () => {
    if (!order) return;
    downloadOrderIcs(order);
    showToast('Calendar invite (.ics) downloaded.', { variant: 'success' });
  };

  const handlePrintReceipt = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  if (isLoading) {
    return (
      <div className="container" style={{ padding: '4rem 0', textAlign: 'center' }}>
        <Spinner size="lg" message="Loading trip itinerary and receipt..." />
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="container" style={{ padding: '4rem 0', maxWidth: 680 }}>
        <ErrorMessage
          title="Order Not Found"
          message={error?.message || 'Unable to retrieve order details.'}
          onRetry={refetch}
        />
        <div style={{ marginTop: '1.5rem', textAlign: 'center' }}>
          <Link to="/orders" className="btn btn-outline">
            Back to Trips
          </Link>
        </div>
      </div>
    );
  }

  const getStatusBadgeVariant = (status) => {
    switch (status) {
      case 'CONFIRMED':
        return 'success';
      case 'CANCELLING':
        return 'warning';
      case 'CANCELLED':
        return 'neutral';
      case 'HELD':
      case 'PENDING':
        return 'saffron-solid';
      case 'FAILED':
      case 'EXPIRED':
        return 'danger';
      default:
        return 'neutral';
    }
  };

  const items = Array.isArray(order.items) ? order.items : [];
  const venueItem = items.find((i) => i.resource_type === 'PROPERTY');
  const serviceItems = items.filter((i) => i.resource_type === 'SERVICE');

  const canShowCancelAction =
    (order.status === 'PENDING' ||
      order.status === 'CONFIRMED' ||
      (order.status === 'HELD' && payment?.status !== 'PROCESSING')) &&
    !cancelPreview;

  const cancelledRefundMinor = Number(
    payment?.refunded_amount_minor ?? lastCancelResponse?.refundable_amount_minor ?? 0,
  );

  const range = parseDuringRange(order?.during);
  const bookingEndDate = range?.end || null;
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

      const savedReview = result?.owner_review || result?.review || null;
      if (savedReview) {
        setLocalReviews((prev) => ({
          ...prev,
          [activeReviewDraft.orderItemId]: savedReview,
        }));
      }
      setActiveReviewDraft(null);
      queryClient.invalidateQueries({ queryKey: ['order', orderId] });
      showToast('Review saved.', { variant: 'success' });
    } catch (err) {
      setReviewError(getFriendlyErrorMessage(err));
    } finally {
      setIsReviewSubmitting(false);
    }
  };

  const handleConfirmDeleteReview = async () => {
    if (!pendingReviewDelete || isReviewSubmitting) return;
    setReviewError(null);
    setIsReviewSubmitting(true);
    try {
      await reviewsApi.deleteReview(pendingReviewDelete.reviewId);
      setLocalReviews((prev) => ({
        ...prev,
        [pendingReviewDelete.orderItemId]: {
          id: pendingReviewDelete.reviewId,
          status: 'DELETED',
        },
      }));
      if (activeReviewDraft?.orderItemId === pendingReviewDelete.orderItemId) {
        setActiveReviewDraft(null);
      }
      setPendingReviewDelete(null);
      queryClient.invalidateQueries({ queryKey: ['order', orderId] });
      showToast('Review deleted.', { variant: 'info' });
    } catch (err) {
      setReviewError(getFriendlyErrorMessage(err));
    } finally {
      setIsReviewSubmitting(false);
    }
  };

  return (
    <div className="container order-status-page">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {statusAnnouncement}
      </div>

      <div className="order-top-nav no-print">
        <Link to="/orders" className="venue-back-link">
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Back to all trips</span>
        </Link>

        <div className="order-utility-actions">
          <Button variant="teal" className="btn-sm" onClick={() => setMessageModalOpen(true)}>
            <MessageSquare size={15} aria-hidden="true" />
            <span>Message host</span>
          </Button>
          <Button variant="outline" className="btn-sm" onClick={handleDownloadIcs}>
            <CalendarPlus size={15} aria-hidden="true" />
            <span>Add to calendar (.ics)</span>
          </Button>
          <Button variant="secondary" className="btn-sm" onClick={handlePrintReceipt}>
            <Printer size={15} aria-hidden="true" />
            <span>Print receipt</span>
          </Button>
        </div>
      </div>

      <div className="order-status-card receipt-printable">
        {/* Print-only Brand Header */}
        <div className="receipt-print-brand">
          <strong>Nestly Marketplace — Official Booking Receipt</strong>
          <span>Printed {formatDate(new Date().toISOString())}</span>
        </div>

        {/* Header */}
        <div className="order-header">
          <div>
            <h1 className="order-title">
              {venueItem?.title || `Order #${order.id.slice(0, 8)}`}
            </h1>
            <div className="order-subtitle">
              <span>Order #{order.id.slice(0, 8).toUpperCase()}</span>
              <span>·</span>
              <span>{formatDateRange(order.during)}</span>
              {(order.property_city || order.property_location) && (
                <>
                  <span>·</span>
                  <span>{order.property_city || order.property_location}</span>
                </>
              )}
            </div>
          </div>
          <Badge variant={getStatusBadgeVariant(order.status)}>{order.status}</Badge>
        </div>

        {actionError && <ErrorMessage message={actionError} />}

        {/* Status Banner */}
        {order.status === 'CONFIRMED' && (
          <div className="status-banner status-banner-confirmed">
            <CheckCircle2 size={20} aria-hidden="true" className="status-banner-icon" />
            <div>
              <strong>Reservation Confirmed!</strong>
              <p>
                Your venue and event services are confirmed under one booking. Keep this receipt or
                export the itinerary to your calendar.
              </p>
            </div>
          </div>
        )}

        {order.status === 'HELD' && payment?.status === 'PROCESSING' && (
          <div className="status-banner status-banner-processing">
            <Spinner size="sm" />
            <div>
              <strong>Payment Processing</strong>
              <p>
                We are awaiting confirmation from the payment provider. This page refreshes
                automatically.
              </p>
            </div>
          </div>
        )}

        {order.status === 'HELD' && (!payment || payment.status !== 'PROCESSING') && (
          <div className="status-banner status-banner-held no-print">
            <Clock size={20} aria-hidden="true" className="status-banner-icon" />
            <div style={{ flex: 1 }}>
              <strong>Action Required: Complete Payment</strong>
              <p>
                Your inventory hold is active. Complete Test Mode payment before the hold expires.
              </p>
              <Button
                variant="coral"
                className="btn-sm"
                onClick={handlePayNow}
                loading={isActionLoading}
                style={{ marginTop: '0.65rem' }}
              >
                {isActionLoading ? 'Initiating Payment...' : 'Pay Now (Test Mode)'}
              </Button>
            </div>
          </div>
        )}

        {order.status === 'CANCELLING' && (
          <div className="status-banner status-banner-cancelling">
            <Spinner size="sm" />
            <div>
              <strong>Cancellation in Progress</strong>
              <p>
                We are finalizing your refund and releasing inventory. This page refreshes
                automatically.
              </p>
            </div>
          </div>
        )}

        {order.status === 'CANCELLED' && (
          <div className="status-banner status-banner-cancelled">
            <XCircle size={20} aria-hidden="true" className="status-banner-icon" />
            <div>
              <strong>Order Cancelled</strong>
              <p>
                {cancelledRefundMinor > 0
                  ? `Refund processed: ${formatMoney(cancelledRefundMinor, order.currency)} (${formatTierLabel(order.cancellation_tier || lastCancelResponse?.cancellation_tier)}).`
                  : latestRefund?.status === 'PENDING'
                    ? `Refund pending: ${formatMoney(latestRefund.amount_minor, order.currency)}.`
                    : `Cancelled under policy: ${formatTierLabel(order.cancellation_tier || lastCancelResponse?.cancellation_tier)}. Inventory has been released.`}
              </p>
            </div>
          </div>
        )}

        {(order.status === 'FAILED' || order.status === 'EXPIRED') && (
          <div className="status-banner status-banner-failed">
            <AlertTriangle size={20} aria-hidden="true" className="status-banner-icon" />
            <div>
              <strong>Booking Unsuccessful ({order.status})</strong>
              <p>
                The hold expired or payment failed. Inventory has been released so you can start a
                fresh booking anytime.
              </p>
            </div>
          </div>
        )}

        {/* Cancellation Trigger */}
        {canShowCancelAction && (
          <div className="order-cancel-bar no-print">
            <Button
              variant="outline"
              className="btn-sm"
              onClick={handleOpenCancelPreview}
              loading={isPreviewLoading}
            >
              {isPreviewLoading ? 'Checking Refund Policy...' : 'Cancel Order'}
            </Button>
          </div>
        )}

        {/* Cancellation Preview Confirmation Panel */}
        {cancelPreview && (
          <section
            className="cancel-preview-panel no-print"
            aria-label="Cancellation confirmation"
          >
            <h2 style={{ margin: 0, fontSize: 'var(--font-size-base)', fontWeight: 600 }}>
              {cancelPreview.cancellable
                ? 'Confirm Order Cancellation'
                : 'Cancellation Unavailable'}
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
                    variant="danger"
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

        {/* Event Itinerary Timeline: Venue + Each Service & Provider */}
        <section className="itinerary-section" aria-labelledby="itinerary-heading">
          <h2 id="itinerary-heading" className="order-section-title">
            Event itinerary &amp; providers
          </h2>
          <ol className="itinerary-timeline">
            {venueItem && (
              <li className="timeline-entry timeline-venue">
                <span className="timeline-dot timeline-dot-teal" aria-hidden="true">
                  <Building2 size={14} />
                </span>
                <div className="timeline-card">
                  {(order.cover_image_url || venueItem.cover_image_url) && (
                    <ResponsiveImage
                      src={order.cover_image_url || venueItem.cover_image_url}
                      srcSet={venueItem.cover_image_srcset || null}
                      sizes="96px"
                      width={160}
                      height={110}
                      alt={venueItem.title}
                      className="timeline-thumb"
                    />
                  )}
                  <div className="timeline-content">
                    <div className="timeline-head">
                      <Badge variant="teal">Venue</Badge>
                      <strong>{venueItem.title || 'Property Rental'}</strong>
                    </div>
                    <div className="timeline-meta">
                      <span>{formatDateRange(order.during)}</span>
                      {(order.property_city || order.property_location) && (
                        <span>
                          <MapPin size={12} style={{ verticalAlign: '-1px', marginRight: 2 }} aria-hidden="true" />
                          {order.property_city || order.property_location}
                        </span>
                      )}
                      <span>
                        <Users size={12} style={{ verticalAlign: '-1px', marginRight: 2 }} aria-hidden="true" />
                        {order.guest_count || 1} guests
                      </span>
                    </div>
                  </div>
                  <div className="timeline-price">
                    {formatMoney(
                      venueItem.line_total_minor ?? venueItem.unit_price_minor,
                      order.currency,
                    )}
                  </div>
                </div>
              </li>
            )}

            {serviceItems.map((svc) => {
              const catMeta = svc.category ? getServiceCategoryMeta(svc.category) : null;
              return (
                <li key={svc.id} className="timeline-entry timeline-service">
                  <span className="timeline-dot timeline-dot-saffron" aria-hidden="true">
                    <Sparkles size={14} />
                  </span>
                  <div className="timeline-card timeline-card-saffron">
                    {svc.cover_image_url && (
                      <ResponsiveImage
                        src={svc.cover_image_url}
                        srcSet={svc.cover_image_srcset || null}
                        sizes="80px"
                        width={120}
                        height={90}
                        alt={svc.title}
                        className="timeline-thumb"
                      />
                    )}
                    <div className="timeline-content">
                      <div className="timeline-head">
                        <Badge variant="saffron-solid">
                          {catMeta ? catMeta.shortLabel : 'Event Service'}
                        </Badge>
                        <strong>{svc.title}</strong>
                      </div>
                      <div className="timeline-meta">
                        {svc.provider_business_name && (
                          <span>Provider: {svc.provider_business_name}</span>
                        )}
                        <span>Qty: {svc.quantity}</span>
                        {svc.slot && <span>Scheduled day: {svc.slot}</span>}
                      </div>
                    </div>
                    <div className="timeline-price">
                      {formatMoney(svc.line_total_minor ?? svc.unit_price_minor, order.currency)}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Receipt Metadata Grid */}
        <div className="order-details-grid">
          <div>
            <span className="detail-item-label">Booked On</span>
            <div className="detail-item-value">{formatDate(order.created_at)}</div>
          </div>
          <div>
            <span className="detail-item-label">Guest Count</span>
            <div className="detail-item-value">{order.guest_count || 1} Guests</div>
          </div>
          <div>
            <span className="detail-item-label">Reservation Dates</span>
            <div className="detail-item-value">{formatDateRange(order.during)}</div>
          </div>
          <div>
            <span className="detail-item-label">Payment Reference</span>
            <div className="detail-item-value">
              {payment?.id ? `${payment.id.slice(0, 8)} (${payment.status})` : 'None'}
            </div>
          </div>
        </div>

        {/* Itemized Receipt Table */}
        <div>
          <h2 className="order-section-title">Itemized receipt (server prices)</h2>
          <table className="order-items-table" aria-label="Booked items">
            <thead>
              <tr>
                <th scope="col" style={{ textAlign: 'left' }}>Item</th>
                <th scope="col" style={{ textAlign: 'center' }}>Qty</th>
                <th scope="col" style={{ textAlign: 'right' }}>Unit Price</th>
                <th scope="col" style={{ textAlign: 'right' }}>Line Total</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div style={{ fontWeight: 500 }}>
                      {item.title ||
                        (item.resource_type === 'PROPERTY'
                          ? 'Property Rental'
                          : `Service (${item.resource_type})`)}
                    </div>
                    <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-ink-muted)' }}>
                      {item.provider_business_name ? `${item.provider_business_name}` : ''}
                      {item.provider_business_name && item.slot ? ' · ' : ''}
                      {item.slot ? `Slot: ${item.slot}` : ''}
                    </div>
                  </td>
                  <td style={{ textAlign: 'center' }}>{item.quantity}</td>
                  <td style={{ textAlign: 'right' }}>
                    {formatMoney(item.unit_price_minor ?? item.price_minor, order.currency)}
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>
                    {item.line_total_minor !== undefined
                      ? formatMoney(item.line_total_minor, order.currency)
                      : `${formatMoney(item.unit_price_minor ?? item.price_minor, order.currency)} × ${item.quantity}`}
                  </td>
                </tr>
              ))}
              <tr className="order-footer-total">
                <th scope="row" colSpan={3} style={{ textAlign: 'left' }}>
                  Total Paid / Due
                </th>
                <td style={{ textAlign: 'right' }}>
                  {formatMoney(order.total_amount_minor ?? order.total_minor, order.currency)}
                </td>
              </tr>
            </tbody>
          </table>

          <p className="receipt-test-mode-note">
            <ShieldCheck size={14} aria-hidden="true" />
            <span>Payments run in test mode — no real cards are charged.</span>
          </p>
        </div>

        {/* Verified Post-Stay Reviews (Step 14C) */}
        {isBookingCompleted && items.length > 0 && (
          <section
            className="order-reviews-section no-print"
            aria-label="Reviews for your completed booking"
          >
            <h2 className="order-section-title">Reviews for Your Booking</h2>

            {reviewError && <ErrorMessage message={reviewError} />}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {items.map((item) => {
                const currentReview =
                  localReviews[item.id] !== undefined ? localReviews[item.id] : item.review || null;
                const isEditingThisItem = activeReviewDraft?.orderItemId === item.id;
                const canEdit =
                  currentReview?.status === 'VISIBLE' &&
                  (!currentReview.editable_until ||
                    new Date(currentReview.editable_until).getTime() > referenceNowMs);

                return (
                  <div key={item.id} className="order-review-item">
                    <div className="order-review-item-head">
                      <div>
                        <strong>
                          {item.title ||
                            (item.resource_type === 'PROPERTY'
                              ? 'Property Rental'
                              : `Service (${item.resource_type})`)}
                        </strong>
                        {item.provider_business_name && (
                          <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-ink-muted)' }}>
                            {item.provider_business_name}
                          </div>
                        )}
                      </div>
                      {!currentReview && !isEditingThisItem && (
                        <Button
                          variant="outline"
                          className="btn-sm"
                          onClick={() => handleOpenReviewForm(item)}
                        >
                          Write a Review
                        </Button>
                      )}
                    </div>

                    {currentReview?.status === 'VISIBLE' && !isEditingThisItem && (
                      <div style={{ marginTop: '0.75rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                          <Badge variant="teal" aria-label={`Rated ${currentReview.rating} out of 5`}>
                            ★ {currentReview.rating} / 5
                          </Badge>
                          <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-ink-muted)' }}>
                            Submitted
                          </span>
                        </div>
                        {currentReview.comment && (
                          <p style={{ margin: '0 0 0.65rem', whiteSpace: 'pre-wrap', fontSize: 'var(--font-size-sm)' }}>
                            {currentReview.comment}
                          </p>
                        )}
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          {canEdit && (
                            <Button
                              variant="outline"
                              className="btn-sm"
                              onClick={() => handleOpenReviewForm(item, currentReview)}
                              disabled={isReviewSubmitting}
                            >
                              Edit Review
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            className="btn-sm"
                            onClick={() =>
                              setPendingReviewDelete({
                                orderItemId: item.id,
                                reviewId: currentReview.id,
                                title: item.title,
                              })
                            }
                            disabled={isReviewSubmitting}
                          >
                            Delete Review
                          </Button>
                        </div>
                      </div>
                    )}

                    {(currentReview?.status === 'DELETED' || currentReview?.status === 'HIDDEN') && (
                      <p style={{ margin: '0.5rem 0 0', fontSize: 'var(--font-size-xs)', color: 'var(--color-ink-muted)' }}>
                        Your review for this item has been removed.
                      </p>
                    )}

                    {isEditingThisItem && (
                      <form
                        onSubmit={handleSubmitReview}
                        style={{ marginTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}
                      >
                        <div className="auth-field">
                          <label htmlFor={`rating-${item.id}`} className="auth-label">
                            Rating
                          </label>
                          <select
                            id={`rating-${item.id}`}
                            className="auth-input"
                            value={activeReviewDraft.rating}
                            onChange={(e) =>
                              setActiveReviewDraft((prev) => ({
                                ...prev,
                                rating: Number(e.target.value),
                              }))
                            }
                          >
                            <option value={5}>5 - Excellent</option>
                            <option value={4}>4 - Good</option>
                            <option value={3}>3 - Okay</option>
                            <option value={2}>2 - Poor</option>
                            <option value={1}>1 - Very Poor</option>
                          </select>
                        </div>

                        <div className="auth-field">
                          <label htmlFor={`comment-${item.id}`} className="auth-label">
                            Comment (optional)
                          </label>
                          <textarea
                            id={`comment-${item.id}`}
                            rows={3}
                            maxLength={2000}
                            className="auth-input"
                            value={activeReviewDraft.comment}
                            onChange={(e) =>
                              setActiveReviewDraft((prev) => ({
                                ...prev,
                                comment: e.target.value,
                              }))
                            }
                            placeholder="Share what went smoothly for your event..."
                          />
                        </div>

                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <Button type="submit" variant="teal" className="btn-sm" loading={isReviewSubmitting}>
                            {activeReviewDraft.mode === 'edit' ? 'Save Review Changes' : 'Submit Review'}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            className="btn-sm"
                            disabled={isReviewSubmitting}
                            onClick={() => setActiveReviewDraft(null)}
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
      </div>

      <ConfirmModal
        isOpen={Boolean(pendingReviewDelete)}
        onClose={() => setPendingReviewDelete(null)}
        onConfirm={handleConfirmDeleteReview}
        title="Delete your review?"
        description={`This removes your public review for "${pendingReviewDelete?.title || 'this item'}" and updates the listing's rating aggregate.`}
        confirmLabel="Confirm Delete"
        confirmVariant="danger"
        loading={isReviewSubmitting}
      />

      <MessageComposerModal
        isOpen={messageModalOpen}
        onClose={() => setMessageModalOpen(false)}
        contextType="ORDER"
        contextId={order.id}
        contextTitle={venueItem?.title || `Order #${order.id.slice(0, 8).toUpperCase()}`}
        recipientName="Venue Host"
      />
    </div>
  );
}
