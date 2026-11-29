import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DayPicker } from 'react-day-picker';
import 'react-day-picker/style.css';
import {
  Building2,
  Calendar,
  CalendarCheck,
  Star,
  Plus,
  Trash2,
  MapPin,
  Users,
  Edit3,
  Power,
} from 'lucide-react';
import { propertiesApi } from '../api/properties.js';
import { hostApi } from '../api/host.js';
import { useToast } from '../context/ToastContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { formatMoney } from '../utils/money.js';
import { formatDate, formatDateRange, toInputDateFormat } from '../utils/date.js';
import { formatSlugLabel } from '../utils/catalog.js';
import { ResponsiveImage } from '../components/common/ResponsiveImage.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Button } from '../components/common/Button.jsx';
import { Chip } from '../components/common/Chip.jsx';
import { Rating } from '../components/common/Rating.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import { ConfirmModal } from '../components/common/ConfirmModal.jsx';
import './HostProperties.css';

function expandRangeToDates(startIso, endIso) {
  const days = [];
  if (!startIso || !endIso) return days;
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return days;
  const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const limit = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  let guard = 0;
  while (cur <= limit && guard < 90) {
    days.push(new Date(cur));
    cur.setDate(cur.getDate() + 1);
    guard += 1;
  }
  return days;
}

export function HostProperties() {
  useDocumentTitle('Host Dashboard');
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState('LISTINGS');
  const [selectedPropertyId, setSelectedPropertyId] = useState('');
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [blockStart, setBlockStart] = useState(() =>
    toInputDateFormat(new Date(Date.now() + 3 * 86400000)),
  );
  const [blockEnd, setBlockEnd] = useState(() =>
    toInputDateFormat(new Date(Date.now() + 4 * 86400000)),
  );
  const [blockReason, setBlockReason] = useState('');
  const [blockingDate, setBlockingDate] = useState(false);
  const [blockError, setBlockError] = useState('');

  const [ordersStatusFilter, setOrdersStatusFilter] = useState('');
  const [ordersPage, setOrdersPage] = useState(1);
  const [reviewsPropertyFilter, setReviewsPropertyFilter] = useState('');
  const [reviewsPage, setReviewsPage] = useState(1);

  const [pendingStatusToggle, setPendingStatusToggle] = useState(null);
  const [togglingStatus, setTogglingStatus] = useState(false);
  const [pendingBlockDelete, setPendingBlockDelete] = useState(null);
  const [deletingBlock, setDeletingBlock] = useState(false);

  const {
    data: properties = [],
    isLoading: propsLoading,
    isError: propsError,
    error: propsErrObj,
    refetch: refetchProps,
  } = useQuery({
    queryKey: ['host-properties'],
    queryFn: () => propertiesApi.getMyProperties(),
  });

  const {
    data: stats,
    isLoading: statsLoading,
    isError: statsError,
    refetch: refetchStats,
  } = useQuery({
    queryKey: ['host-stats'],
    queryFn: () => hostApi.getStats(),
  });

  useEffect(() => {
    if (!selectedPropertyId && properties.length > 0) {
      setSelectedPropertyId(properties[0].id);
    }
  }, [properties, selectedPropertyId]);

  const monthKey = `${calendarMonth.getFullYear()}-${String(calendarMonth.getMonth() + 1).padStart(2, '0')}`;

  const {
    data: calendarData,
    isLoading: calendarLoading,
    isError: calendarError,
    refetch: refetchCalendar,
  } = useQuery({
    queryKey: ['host-calendar', selectedPropertyId, monthKey],
    queryFn: () => hostApi.getPropertyCalendar(selectedPropertyId, { month: monthKey }),
    enabled: activeTab === 'CALENDAR' && Boolean(selectedPropertyId),
  });

  const {
    data: ordersData,
    isLoading: ordersLoading,
    isError: ordersError,
    refetch: refetchOrders,
  } = useQuery({
    queryKey: ['host-orders', ordersStatusFilter, ordersPage],
    queryFn: () =>
      hostApi.listOrders({
        status: ordersStatusFilter || undefined,
        page: ordersPage,
        limit: 15,
      }),
    enabled: activeTab === 'BOOKINGS',
  });

  const {
    data: reviewsData,
    isLoading: reviewsLoading,
    isError: reviewsError,
    refetch: refetchReviews,
  } = useQuery({
    queryKey: ['host-reviews', reviewsPropertyFilter, reviewsPage],
    queryFn: () =>
      hostApi.listReviews({
        property_id: reviewsPropertyFilter || undefined,
        page: reviewsPage,
        limit: 15,
      }),
    enabled: activeTab === 'REVIEWS',
  });

  const reservedDates = useMemo(() => {
    const out = [];
    for (const r of calendarData?.reservations || []) {
      out.push(...expandRangeToDates(r.start, r.end));
    }
    return out;
  }, [calendarData]);

  const blockedDayObjects = useMemo(() => {
    const out = [];
    for (const b of calendarData?.blocked_dates || []) {
      out.push(...expandRangeToDates(b.start, b.end));
    }
    return out;
  }, [calendarData]);

  const handleToggleStatus = async () => {
    if (!pendingStatusToggle) return;
    setTogglingStatus(true);
    try {
      const nextStatus = pendingStatusToggle.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      await propertiesApi.updateProperty(pendingStatusToggle.id, { status: nextStatus });
      await queryClient.invalidateQueries({ queryKey: ['host-properties'] });
      await queryClient.invalidateQueries({ queryKey: ['host-stats'] });
      showToast(
        nextStatus === 'ACTIVE'
          ? `"${pendingStatusToggle.title}" is now live.`
          : `"${pendingStatusToggle.title}" paused (inactive).`,
        { variant: 'success' },
      );
      setPendingStatusToggle(null);
    } catch (err) {
      showToast(err?.message || 'Unable to update listing status.', { variant: 'error' });
    } finally {
      setTogglingStatus(false);
    }
  };

  const handleCreateBlock = async (e) => {
    e.preventDefault();
    if (!selectedPropertyId) return;
    setBlockError('');
    if (!blockStart || !blockEnd || blockEnd < blockStart) {
      setBlockError('End date must be on or after start date.');
      return;
    }
    setBlockingDate(true);
    try {
      const startIso = new Date(`${blockStart}T00:00:00.000Z`).toISOString();
      const endDateObj = new Date(`${blockEnd}T23:59:59.000Z`);
      await hostApi.createBlockedDate(selectedPropertyId, {
        slot_start: startIso,
        slot_end: endDateObj.toISOString(),
        reason: blockReason.trim() || undefined,
      });
      setBlockReason('');
      await queryClient.invalidateQueries({ queryKey: ['host-calendar', selectedPropertyId] });
      showToast('Dates blocked on your venue calendar.', { variant: 'success' });
    } catch (err) {
      setBlockError(err?.message || 'Could not block those dates.');
    } finally {
      setBlockingDate(false);
    }
  };

  const handleConfirmDeleteBlock = async () => {
    if (!pendingBlockDelete || !selectedPropertyId) return;
    setDeletingBlock(true);
    try {
      await hostApi.deleteBlockedDate(selectedPropertyId, pendingBlockDelete.id);
      await queryClient.invalidateQueries({ queryKey: ['host-calendar', selectedPropertyId] });
      showToast('Blocked date range removed.', { variant: 'info' });
      setPendingBlockDelete(null);
    } catch (err) {
      showToast(err?.message || 'Could not remove blocked date.', { variant: 'error' });
    } finally {
      setDeletingBlock(false);
    }
  };

  return (
    <div className="container host-dashboard-page">
      <div className="dash-header">
        <div>
          <h1 className="dash-title">Host dashboard</h1>
          <p className="dash-sub">
            Manage venues, availability blocks, incoming event bookings, and guest reviews.
          </p>
        </div>
        <Link to="/host/properties/new" className="btn btn-coral btn-sm">
          <Plus size={16} aria-hidden="true" />
          <span>Add new venue</span>
        </Link>
      </div>

      {/* KPI Stat Strip */}
      {statsError ? (
        <ErrorMessage message="Could not load host stats." onRetry={refetchStats} />
      ) : (
        <section className="dash-stats-grid" aria-label="Host summary statistics">
          {statsLoading ? (
            [0, 1, 2, 3].map((i) => <Skeleton key={i} variant="text" height={86} />)
          ) : (
            <>
              <div className="dash-stat-card">
                <span className="dash-stat-label">Confirmed Revenue</span>
                <strong className="dash-stat-value">
                  {formatMoney(stats?.revenue_minor ?? 0, stats?.currency || 'INR')}
                </strong>
                <span className="dash-stat-meta">
                  {stats?.confirmed_bookings ?? 0} confirmed booking(s)
                </span>
              </div>
              <div className="dash-stat-card">
                <span className="dash-stat-label">Upcoming Events</span>
                <strong className="dash-stat-value">{stats?.upcoming_bookings ?? 0}</strong>
                <span className="dash-stat-meta">
                  {stats?.pending_bookings ?? 0} pending / held
                </span>
              </div>
              <div className="dash-stat-card">
                <span className="dash-stat-label">Active Venues</span>
                <strong className="dash-stat-value">
                  {stats?.active_listings ?? 0} / {stats?.total_listings ?? properties.length}
                </strong>
                <span className="dash-stat-meta">
                  {stats?.suspended_listings ? `${stats.suspended_listings} suspended` : 'All visible'}
                </span>
              </div>
              <div className="dash-stat-card">
                <span className="dash-stat-label">Average Rating</span>
                <strong className="dash-stat-value">
                  {stats?.rating_count > 0 ? `${Number(stats.average_rating).toFixed(1)} ★` : 'New'}
                </strong>
                <span className="dash-stat-meta">{stats?.rating_count ?? 0} verified review(s)</span>
              </div>
            </>
          )}
        </section>
      )}

      {/* Dashboard Tabs */}
      <div className="dash-tabs" role="tablist" aria-label="Host dashboard sections">
        <Chip
          selected={activeTab === 'LISTINGS'}
          onClick={() => setActiveTab('LISTINGS')}
          role="tab"
          aria-selected={activeTab === 'LISTINGS'}
        >
          <Building2 size={15} aria-hidden="true" />
          <span>Listings ({properties.length})</span>
        </Chip>
        <Chip
          selected={activeTab === 'CALENDAR'}
          onClick={() => setActiveTab('CALENDAR')}
          role="tab"
          aria-selected={activeTab === 'CALENDAR'}
        >
          <Calendar size={15} aria-hidden="true" />
          <span>Calendar &amp; Blocked Dates</span>
        </Chip>
        <Chip
          selected={activeTab === 'BOOKINGS'}
          onClick={() => setActiveTab('BOOKINGS')}
          role="tab"
          aria-selected={activeTab === 'BOOKINGS'}
        >
          <CalendarCheck size={15} aria-hidden="true" />
          <span>Incoming Bookings</span>
        </Chip>
        <Chip
          selected={activeTab === 'REVIEWS'}
          onClick={() => setActiveTab('REVIEWS')}
          role="tab"
          aria-selected={activeTab === 'REVIEWS'}
        >
          <Star size={15} aria-hidden="true" />
          <span>Reviews</span>
        </Chip>
      </div>

      {/* TAB 1: LISTINGS */}
      {activeTab === 'LISTINGS' && (
        <section aria-label="Your venue listings">
          {propsError && (
            <ErrorMessage
              title="Unable to load listings"
              message={propsErrObj?.message || 'Could not fetch your venues.'}
              onRetry={refetchProps}
            />
          )}

          {propsLoading ? (
            <div className="dash-cards-grid">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} variant="card" />
              ))}
            </div>
          ) : properties.length === 0 ? (
            <EmptyState
              title="No venues listed yet"
              description="Launch your first venue using the 5-step listing wizard to start accepting event bookings."
              actionLabel="Add new venue"
              actionTo="/host/properties/new"
            />
          ) : (
            <div className="dash-cards-grid">
              {properties.map((prop) => (
                <article key={prop.id} className="dash-listing-card">
                  <div className="dash-listing-media">
                    {prop.cover_image_url ? (
                      <ResponsiveImage
                        src={prop.cover_image_url}
                        srcSet={prop.cover_image_srcset || null}
                        sizes="(max-width: 640px) 100vw, 380px"
                        width={480}
                        height={300}
                        alt={prop.title}
                        className="dash-listing-img"
                      />
                    ) : (
                      <div className="dash-listing-placeholder" aria-hidden="true">
                        <Building2 size={28} />
                      </div>
                    )}
                    <div className="dash-listing-status-pin">
                      <Badge
                        variant={
                          prop.status === 'ACTIVE'
                            ? 'success'
                            : prop.status === 'SUSPENDED'
                              ? 'danger'
                              : 'neutral'
                        }
                      >
                        {prop.status}
                      </Badge>
                    </div>
                  </div>

                  <div className="dash-listing-body">
                    <div className="dash-listing-top">
                      <Badge variant="teal">{formatSlugLabel(prop.property_type || 'villa')}</Badge>
                      <Rating avg={prop.rating_avg} count={prop.rating_count} showCount={false} />
                    </div>

                    <h2 className="dash-listing-title">{prop.title}</h2>

                    <div className="dash-listing-meta">
                      <span>
                        <MapPin size={13} style={{ verticalAlign: '-2px', marginRight: 3 }} aria-hidden="true" />
                        {prop.city || prop.location}
                      </span>
                      <span>
                        <Users size={13} style={{ verticalAlign: '-2px', marginRight: 3 }} aria-hidden="true" />
                        Up to {prop.capacity}
                      </span>
                    </div>

                    {prop.status === 'SUSPENDED' && prop.suspension_reason && (
                      <p className="dash-suspension-note">Suspended: {prop.suspension_reason}</p>
                    )}

                    <div className="dash-listing-footer">
                      <div>
                        <strong>{formatMoney(prop.pricing_minor ?? prop.price_minor, prop.currency)}</strong>
                        <span className="dash-unit-suffix"> / day</span>
                      </div>
                      <div className="dash-listing-actions">
                        {prop.status !== 'SUSPENDED' && (
                          <Button
                            variant="outline"
                            className="btn-sm"
                            onClick={() => setPendingStatusToggle(prop)}
                            aria-label={`${prop.status === 'ACTIVE' ? 'Pause' : 'Activate'} ${prop.title}`}
                          >
                            <Power size={13} aria-hidden="true" />
                            <span>{prop.status === 'ACTIVE' ? 'Pause' : 'Publish'}</span>
                          </Button>
                        )}
                        <Link to={`/host/properties/${prop.id}`} className="btn btn-teal btn-sm">
                          <Edit3 size={13} aria-hidden="true" />
                          <span>Edit</span>
                        </Link>
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: CALENDAR & BLOCKED DATES */}
      {activeTab === 'CALENDAR' && (
        <section aria-label="Venue calendar and blocked dates">
          {properties.length === 0 ? (
            <EmptyState
              title="Create a venue first"
              description="Once you add a venue, you can view confirmed event bookings and block maintenance or private dates here."
              actionLabel="Add new venue"
              actionTo="/host/properties/new"
            />
          ) : (
            <div className="host-calendar-layout">
              <div className="dash-panel">
                <div className="dash-panel-head">
                  <label htmlFor="host-cal-venue" className="auth-label" style={{ margin: 0 }}>
                    Select venue
                  </label>
                  <select
                    id="host-cal-venue"
                    className="auth-input"
                    style={{ maxWidth: 320 }}
                    value={selectedPropertyId}
                    onChange={(e) => setSelectedPropertyId(e.target.value)}
                  >
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} ({p.city || p.location})
                      </option>
                    ))}
                  </select>
                </div>

                {calendarError ? (
                  <ErrorMessage message="Unable to load venue calendar." onRetry={refetchCalendar} />
                ) : calendarLoading ? (
                  <Skeleton variant="card" height={300} />
                ) : (
                  <>
                    <div className="host-cal-legend">
                      <span className="legend-pill legend-reserved">Booked / Held</span>
                      <span className="legend-pill legend-blocked">Host Blocked</span>
                    </div>
                    <div className="venue-calendar-box host-cal-picker">
                      <DayPicker
                        mode="single"
                        month={calendarMonth}
                        onMonthChange={setCalendarMonth}
                        modifiers={{
                          reserved: reservedDates,
                          blocked: blockedDayObjects,
                        }}
                        modifiersClassNames={{
                          reserved: 'host-day-reserved',
                          blocked: 'host-day-blocked',
                        }}
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="dash-panel">
                <h2 className="dash-panel-title">Block dates</h2>
                <p className="dash-sub" style={{ marginBottom: '1rem' }}>
                  Prevent bookings during renovations, private family events, or seasonal closures.
                  Dates overlapping an active booking cannot be blocked.
                </p>

                {blockError && (
                  <div className="auth-banner auth-banner-error" role="alert" style={{ marginBottom: '0.85rem' }}>
                    {blockError}
                  </div>
                )}

                <form onSubmit={handleCreateBlock} className="host-block-form">
                  <div className="venue-date-inputs">
                    <div className="auth-field">
                      <label htmlFor="block-start" className="auth-label">
                        From date
                      </label>
                      <input
                        id="block-start"
                        type="date"
                        className="auth-input"
                        value={blockStart}
                        onChange={(e) => setBlockStart(e.target.value)}
                        required
                      />
                    </div>
                    <div className="auth-field">
                      <label htmlFor="block-end" className="auth-label">
                        To date
                      </label>
                      <input
                        id="block-end"
                        type="date"
                        min={blockStart}
                        className="auth-input"
                        value={blockEnd}
                        onChange={(e) => setBlockEnd(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                  <div className="auth-field">
                    <label htmlFor="block-reason" className="auth-label">
                      Reason (optional)
                    </label>
                    <input
                      id="block-reason"
                      type="text"
                      className="auth-input"
                      placeholder="e.g. Lawn maintenance or private family event"
                      value={blockReason}
                      onChange={(e) => setBlockReason(e.target.value)}
                      maxLength={200}
                    />
                  </div>
                  <Button type="submit" variant="teal" loading={blockingDate}>
                    Block selected dates
                  </Button>
                </form>

                <hr className="dash-divider" />

                <h3 className="dash-panel-subtitle">
                  Blocked ranges in {monthKey} ({(calendarData?.blocked_dates || []).length})
                </h3>
                {(calendarData?.blocked_dates || []).length === 0 ? (
                  <p className="dash-sub">No blocked dates in this month.</p>
                ) : (
                  <ul className="host-blocks-list">
                    {(calendarData?.blocked_dates || []).map((b) => (
                      <li key={b.id} className="host-block-row">
                        <div>
                          <strong style={{ fontSize: 'var(--font-size-sm)' }}>
                            {formatDate(b.start)} — {formatDate(b.end)}
                          </strong>
                          {b.reason && <div className="dash-sub">{b.reason}</div>}
                        </div>
                        <Button
                          variant="outline"
                          className="btn-sm"
                          onClick={() => setPendingBlockDelete(b)}
                          aria-label={`Remove block ${formatDate(b.start)}`}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          <span>Unblock</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: INCOMING BOOKINGS */}
      {activeTab === 'BOOKINGS' && (
        <section className="dash-panel" aria-label="Incoming venue bookings">
          <div className="dash-panel-head">
            <h2 className="dash-panel-title">Incoming bookings</h2>
            <select
              aria-label="Filter incoming bookings by status"
              className="auth-input"
              style={{ maxWidth: 220 }}
              value={ordersStatusFilter}
              onChange={(e) => {
                setOrdersStatusFilter(e.target.value);
                setOrdersPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="CONFIRMED">Confirmed</option>
              <option value="HELD">Held</option>
              <option value="PENDING">Pending</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>

          {ordersError ? (
            <ErrorMessage message="Could not load incoming bookings." onRetry={refetchOrders} />
          ) : ordersLoading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              <Skeleton variant="text" height={54} />
              <Skeleton variant="text" height={54} />
            </div>
          ) : (ordersData?.orders || []).length === 0 ? (
            <EmptyState
              title="No bookings match this filter"
              description="When customers reserve one of your venues, guest details, dates, and your venue subtotal will appear here."
            />
          ) : (
            <>
              <div className="dash-table-wrap">
                <table className="dash-table" aria-label="Host incoming bookings">
                  <thead>
                    <tr>
                      <th scope="col">Order</th>
                      <th scope="col">Guest</th>
                      <th scope="col">Venue</th>
                      <th scope="col">Dates</th>
                      <th scope="col">Guests</th>
                      <th scope="col">Status</th>
                      <th scope="col" style={{ textAlign: 'right' }}>Venue Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(ordersData?.orders || []).map((ord) => (
                      <tr key={ord.id}>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-xs)' }}>
                          #{ord.id.slice(0, 8).toUpperCase()}
                        </td>
                        <td>{ord.customer_name}</td>
                        <td>{ord.items?.[0]?.title || 'Venue'}</td>
                        <td>{formatDateRange(ord.during)}</td>
                        <td>{ord.guest_count}</td>
                        <td>
                          <Badge
                            variant={
                              ord.status === 'CONFIRMED'
                                ? 'success'
                                : ord.status === 'CANCELLED' || ord.status === 'FAILED'
                                  ? 'danger'
                                  : 'saffron'
                            }
                          >
                            {ord.status}
                          </Badge>
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>
                          {formatMoney(ord.owner_subtotal_minor, ord.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(ordersData?.pagination?.has_more || ordersPage > 1) && (
                <div className="pagination-controls">
                  <Button
                    variant="outline"
                    className="btn-sm"
                    disabled={ordersPage <= 1}
                    onClick={() => setOrdersPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <span className="dash-sub">Page {ordersPage}</span>
                  <Button
                    variant="outline"
                    className="btn-sm"
                    disabled={!ordersData?.pagination?.has_more}
                    onClick={() => setOrdersPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* TAB 4: REVIEWS */}
      {activeTab === 'REVIEWS' && (
        <section className="dash-panel" aria-label="Verified guest reviews">
          <div className="dash-panel-head">
            <h2 className="dash-panel-title">Guest reviews</h2>
            <select
              aria-label="Filter reviews by venue"
              className="auth-input"
              style={{ maxWidth: 280 }}
              value={reviewsPropertyFilter}
              onChange={(e) => {
                setReviewsPropertyFilter(e.target.value);
                setReviewsPage(1);
              }}
            >
              <option value="">All my venues</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>

          {reviewsError ? (
            <ErrorMessage message="Could not load guest reviews." onRetry={refetchReviews} />
          ) : reviewsLoading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              <Skeleton variant="text" height={72} />
              <Skeleton variant="text" height={72} />
            </div>
          ) : (reviewsData?.reviews || []).length === 0 ? (
            <EmptyState
              title="No guest reviews yet"
              description="Verified reviews submitted after completed events at your venues will appear here."
            />
          ) : (
            <div className="dash-reviews-list">
              {(reviewsData?.reviews || []).map((rev) => (
                <article key={rev.id} className="dash-review-card">
                  <div className="dash-review-head">
                    <div>
                      <strong>{rev.reviewer_first_name || 'Verified Guest'}</strong>
                      {rev.resource_title && (
                        <span className="dash-sub"> · {rev.resource_title}</span>
                      )}
                    </div>
                    <Rating avg={rev.rating} count={1} showCount={false} />
                  </div>
                  <p className="dash-review-comment">{rev.comment || 'No written comment.'}</p>
                  <span className="dash-stat-meta">{formatDate(rev.created_at)}</span>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Confirmations for destructive actions */}
      <ConfirmModal
        isOpen={Boolean(pendingStatusToggle)}
        onClose={() => setPendingStatusToggle(null)}
        onConfirm={handleToggleStatus}
        title={
          pendingStatusToggle?.status === 'ACTIVE'
            ? `Pause "${pendingStatusToggle?.title}"?`
            : `Publish "${pendingStatusToggle?.title}"?`
        }
        description={
          pendingStatusToggle?.status === 'ACTIVE'
            ? 'Pausing hides this venue from public search until you publish it again. Existing confirmed bookings are unaffected.'
            : 'Publishing makes this venue visible in search and open for new bookings.'
        }
        confirmLabel={pendingStatusToggle?.status === 'ACTIVE' ? 'Pause listing' : 'Publish listing'}
        confirmVariant={pendingStatusToggle?.status === 'ACTIVE' ? 'danger' : 'teal'}
        loading={togglingStatus}
      />

      <ConfirmModal
        isOpen={Boolean(pendingBlockDelete)}
        onClose={() => setPendingBlockDelete(null)}
        onConfirm={handleConfirmDeleteBlock}
        title="Remove blocked dates?"
        description="Removing this block re-opens those dates for customers to book."
        confirmLabel="Remove block"
        confirmVariant="danger"
        loading={deletingBlock}
      />
    </div>
  );
}
