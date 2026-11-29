import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Calendar,
  CalendarCheck,
  History,
  XCircle,
  Sparkles,
  Users,
  MapPin,
  ArrowRight,
  Building2,
} from 'lucide-react';
import { ordersApi } from '../api/orders.js';
import { formatMoney } from '../utils/money.js';
import { formatDate, formatDateRange } from '../utils/date.js';
import { parseDuringRange } from '../utils/ics.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { ResponsiveImage } from '../components/common/ResponsiveImage.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Button } from '../components/common/Button.jsx';
import { Chip } from '../components/common/Chip.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import './OrdersList.css';

const CANCELLED_STATUSES = new Set(['CANCELLED', 'CANCELLING', 'FAILED', 'EXPIRED']);

export function classifyOrderTab(order, nowMs = Date.now()) {
  if (!order) return 'UPCOMING';
  if (CANCELLED_STATUSES.has(order.status)) return 'CANCELLED';
  if (order.status === 'CONFIRMED') {
    const range = parseDuringRange(order.during);
    if (range?.end && range.end.getTime() <= nowMs) {
      return 'PAST';
    }
  }
  return 'UPCOMING';
}

function getStatusBadgeVariant(status) {
  switch (status) {
    case 'CONFIRMED':
      return 'success';
    case 'HELD':
    case 'PENDING':
    case 'PAYMENT_PENDING':
      return 'saffron-solid';
    case 'CANCELLING':
      return 'warning';
    case 'CANCELLED':
      return 'neutral';
    case 'FAILED':
    case 'EXPIRED':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function OrdersList() {
  useDocumentTitle('Trips & Bookings');
  const [activeTab, setActiveTab] = useState('UPCOMING');
  const [page, setPage] = useState(1);
  const limit = 50;

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['orders', page, limit],
    queryFn: () => ordersApi.listOrders({ page, limit }),
  });

  const orders = useMemo(() => data?.orders || [], [data]);
  const referenceNowMs = data?.server_time ? new Date(data.server_time).getTime() : Date.now();

  const grouped = useMemo(() => {
    const buckets = { UPCOMING: [], PAST: [], CANCELLED: [] };
    for (const order of orders) {
      const tab = classifyOrderTab(order, referenceNowMs);
      buckets[tab].push(order);
    }
    return buckets;
  }, [orders, referenceNowMs]);

  const visibleOrders = grouped[activeTab] || [];
  const pagination = data?.pagination || { page: 1, limit, total: orders.length };
  const totalPages = Math.max(1, Math.ceil((pagination.total || 0) / limit));

  return (
    <div className="container trips-page">
      <div className="trips-header">
        <div>
          <h1 className="trips-title">Your trips &amp; events</h1>
          <p className="trips-sub">
            Track upcoming venues and event services, download calendar invites, print receipts, or
            leave verified reviews.
          </p>
        </div>
        <div className="trips-header-actions">
          <Link to="/plan" className="btn btn-saffron btn-sm">
            <Sparkles size={15} aria-hidden="true" />
            <span>Plan an event</span>
          </Link>
          <Link to="/properties" className="btn btn-teal btn-sm">
            <span>Explore venues</span>
          </Link>
        </div>
      </div>

      {/* Tabs */}
      <div className="trips-tabs" role="tablist" aria-label="Filter trips by status">
        <Chip
          selected={activeTab === 'UPCOMING'}
          onClick={() => setActiveTab('UPCOMING')}
          role="tab"
          aria-selected={activeTab === 'UPCOMING'}
        >
          <CalendarCheck size={15} aria-hidden="true" />
          <span>Upcoming ({grouped.UPCOMING.length})</span>
        </Chip>
        <Chip
          selected={activeTab === 'PAST'}
          onClick={() => setActiveTab('PAST')}
          role="tab"
          aria-selected={activeTab === 'PAST'}
        >
          <History size={15} aria-hidden="true" />
          <span>Past ({grouped.PAST.length})</span>
        </Chip>
        <Chip
          selected={activeTab === 'CANCELLED'}
          onClick={() => setActiveTab('CANCELLED')}
          role="tab"
          aria-selected={activeTab === 'CANCELLED'}
        >
          <XCircle size={15} aria-hidden="true" />
          <span>Cancelled ({grouped.CANCELLED.length})</span>
        </Chip>
      </div>

      {isError && (
        <ErrorMessage
          title="Unable to load your trips"
          message={error?.message || 'Could not retrieve your bookings right now.'}
          onRetry={refetch}
        />
      )}

      {isLoading ? (
        <div className="trips-list">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} variant="card" height={172} />
          ))}
        </div>
      ) : visibleOrders.length === 0 ? (
        <EmptyState
          title={
            activeTab === 'UPCOMING'
              ? 'No upcoming trips yet'
              : activeTab === 'PAST'
                ? 'No completed trips yet'
                : 'No cancelled or failed bookings'
          }
          description={
            activeTab === 'UPCOMING'
              ? 'Pair a venue with catering, decor, photography or DJ teams — your confirmed itineraries will show up here.'
              : activeTab === 'PAST'
                ? 'Once your celebration wraps up, you can download receipts and leave verified reviews here.'
                : 'Cancelled bookings and refund summaries appear here if you ever change plans.'
          }
          actionLabel={activeTab === 'UPCOMING' ? 'Explore venues' : 'Plan an event'}
          actionTo={activeTab === 'UPCOMING' ? '/properties' : '/plan'}
        />
      ) : (
        <>
          <div className="trips-list">
            {visibleOrders.map((order) => {
              const items = Array.isArray(order.items) ? order.items : [];
              const venueItem = items.find((i) => i.resource_type === 'PROPERTY');
              const serviceItems = items.filter((i) => i.resource_type === 'SERVICE');
              const venueTitle = venueItem?.title || `Event Booking #${order.id.slice(0, 8)}`;
              const cityLabel = order.property_city || order.property_location || venueItem?.city || '';
              const coverUrl = order.cover_image_url || venueItem?.cover_image_url || null;
              const coverSrcSet = venueItem?.cover_image_srcset || null;

              const servicePreviewNames = serviceItems
                .slice(0, 2)
                .map((s) => s.title)
                .join(', ');
              const extraServicesCount = Math.max(0, serviceItems.length - 2);

              return (
                <article
                  key={order.id}
                  className="trip-card"
                  data-testid="trip-card"
                >
                  <Link
                    to={`/orders/${order.id}`}
                    className="trip-card-media"
                    aria-label={`Open itinerary for ${venueTitle}`}
                  >
                    {coverUrl ? (
                      <ResponsiveImage
                        src={coverUrl}
                        srcSet={coverSrcSet}
                        sizes="(max-width: 768px) 100vw, 240px"
                        width={480}
                        height={320}
                        alt={venueTitle}
                        className="trip-card-img"
                      />
                    ) : (
                      <div className="trip-card-placeholder" aria-hidden="true">
                        <Building2 size={32} />
                      </div>
                    )}
                  </Link>

                  <div className="trip-card-body">
                    <div className="trip-card-top">
                      <div className="trip-card-badges">
                        <Badge variant={getStatusBadgeVariant(order.status)}>{order.status}</Badge>
                        <span className="trip-card-ref">#{order.id.slice(0, 8).toUpperCase()}</span>
                        <span className="trip-card-booked-date">
                          Booked {formatDate(order.created_at)}
                        </span>
                      </div>
                    </div>

                    <h2 className="trip-card-title">
                      <Link to={`/orders/${order.id}`}>{venueTitle}</Link>
                    </h2>

                    <div className="trip-card-meta">
                      {cityLabel && (
                        <span className="trip-meta-chip">
                          <MapPin size={14} aria-hidden="true" />
                          <span>{cityLabel}</span>
                        </span>
                      )}
                      <span className="trip-meta-chip">
                        <Calendar size={14} aria-hidden="true" />
                        <span>{formatDateRange(order.during)}</span>
                      </span>
                      <span className="trip-meta-chip">
                        <Users size={14} aria-hidden="true" />
                        <span>{order.guest_count || 1} guests</span>
                      </span>
                    </div>

                    {serviceItems.length > 0 ? (
                      <div className="trip-services-summary">
                        <Sparkles size={14} aria-hidden="true" />
                        <span>
                          <strong>
                            {serviceItems.length}{' '}
                            {serviceItems.length === 1 ? 'event service' : 'event services'}:
                          </strong>{' '}
                          {servicePreviewNames}
                          {extraServicesCount > 0 ? ` +${extraServicesCount} more` : ''}
                        </span>
                      </div>
                    ) : (
                      <div className="trip-venue-only-hint">Venue-only booking</div>
                    )}
                  </div>

                  <div className="trip-card-side">
                    <div>
                      <div className="trip-price-label">Server total</div>
                      <div className="trip-price-value">
                        {formatMoney(order.total_amount_minor ?? order.total_minor, order.currency)}
                      </div>
                    </div>

                    <Link
                      to={`/orders/${order.id}`}
                      className={`btn btn-sm ${
                        order.status === 'HELD'
                          ? 'btn-coral'
                          : activeTab === 'PAST'
                            ? 'btn-saffron'
                            : 'btn-teal'
                      }`}
                    >
                      <span>
                        {order.status === 'HELD'
                          ? 'Complete payment'
                          : activeTab === 'PAST'
                            ? 'Receipt & review'
                            : 'Itinerary & receipt'}
                      </span>
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="pagination-controls" aria-label="Pagination">
              <Button
                variant="outline"
                className="btn-sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
              >
                Previous
              </Button>
              <span className="trip-page-indicator">
                Page {page} of {totalPages}
              </span>
              <Button
                variant="outline"
                className="btn-sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
