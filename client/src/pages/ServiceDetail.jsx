import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  Heart,
  Images,
  Sparkles,
  Clock,
  Users,
  Calendar,
  CheckCircle2,
  MessageSquare,
} from 'lucide-react';
import { servicesApi } from '../api/services.js';
import { reviewsApi } from '../api/reviews.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useFavorites } from '../context/FavoritesContext.jsx';
import { useEventPlan } from '../context/EventPlanContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { ResponsiveImage } from '../components/common/ResponsiveImage.jsx';
import { Lightbox } from '../components/common/Lightbox.jsx';
import { MessageComposerModal } from '../components/messages/MessageComposerModal.jsx';
import { Avatar } from '../components/common/Avatar.jsx';
import { Badge } from '../components/common/Badge.jsx';
import { Rating } from '../components/common/Rating.jsx';
import { Price } from '../components/common/Price.jsx';
import { Button } from '../components/common/Button.jsx';
import { Skeleton } from '../components/common/Skeleton.jsx';
import { Spinner } from '../components/common/Spinner.jsx';
import { ErrorMessage } from '../components/common/ErrorMessage.jsx';
import { formatMoney } from '../utils/money.js';
import { formatDate, getDatesInRange, toInputDateFormat } from '../utils/date.js';
import { getServiceCategoryMeta } from '../utils/catalog.js';
import './ServiceDetail.css';

export function ServiceDetail() {
  const { id } = useParams();
  const { isAuthenticated, openAuthModal } = useAuth();
  const { isFavorite, toggleFavorite } = useFavorites();
  const { plan, addService, removeService, isServiceInPlan, openDrawer } = useEventPlan();
  const { showToast } = useToast();

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState(0);
  const [messageModalOpen, setMessageModalOpen] = useState(false);
  const [reviewPage, setReviewPage] = useState(1);

  const existingInPlan = plan.services.find((s) => s.serviceId === id);
  const [quantity, setQuantity] = useState(() => existingInPlan?.quantity || 1);
  const [selectedSlot, setSelectedSlot] = useState(
    () => existingInPlan?.slot || plan.startDate || '',
  );

  const {
    data: service,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['service', id],
    queryFn: () => servicesApi.getServiceById(id),
    enabled: Boolean(id),
  });

  useDocumentTitle(service ? `${service.title} — Event Service` : 'Event Service');

  // Availability window: event plan dates if set, otherwise next 12 days from tomorrow
  const availWindow = useMemo(() => {
    if (plan.startDate && plan.endDate && plan.startDate <= plan.endDate) {
      return { from: plan.startDate, to: plan.endDate };
    }
    const start = new Date(Date.now() + 86400000);
    const end = new Date(Date.now() + 12 * 86400000);
    return { from: toInputDateFormat(start), to: toInputDateFormat(end) };
  }, [plan.startDate, plan.endDate]);

  const { data: availData, isLoading: availLoading } = useQuery({
    queryKey: ['service-availability', id, availWindow.from, availWindow.to],
    queryFn: () =>
      servicesApi.getServicesAvailability({
        ids: [id],
        from: availWindow.from,
        to: availWindow.to,
      }),
    enabled: Boolean(id && service),
    retry: false,
  });

  const { data: reviewsData, isLoading: reviewsLoading } = useQuery({
    queryKey: ['service-reviews', id, reviewPage],
    queryFn: () => reviewsApi.getServiceReviews(id, { page: reviewPage, limit: 6 }),
    enabled: Boolean(id && service),
    retry: false,
  });

  const { data: similarServices } = useQuery({
    queryKey: ['service-similar', id],
    queryFn: () => servicesApi.getSimilarServices(id, 3),
    enabled: Boolean(id && service),
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="container service-detail-page">
        <Skeleton variant="card" style={{ maxWidth: 640 }} />
      </div>
    );
  }

  if (isError || !service) {
    return (
      <div className="container service-detail-page" style={{ maxWidth: 620 }}>
        <ErrorMessage
          title="Service not found"
          message={error?.message || 'This event service is unavailable.'}
        />
        <div style={{ marginTop: '1rem' }}>
          <Link to="/services" className="btn btn-outline">
            Browse all services
          </Link>
        </div>
      </div>
    );
  }

  const images =
    Array.isArray(service.images) && service.images.length > 0
      ? service.images
      : service.cover_image_url
        ? [{ url: service.cover_image_url, srcset: service.cover_image_srcset || null }]
        : [];
  const gallerySlice = images.slice(0, 3);
  const catMeta = getServiceCategoryMeta(service.category);
  const fav = isFavorite('SERVICE', service.id, service.is_favorite);
  const inPlan = isServiceInPlan(service.id);

  const svcAvail = (availData?.services || [])[0] || null;
  const restrictedByDate = new Map((svcAvail?.days || []).map((d) => [d.date, d]));
  const windowDays = getDatesInRange(availWindow.from, availWindow.to).slice(0, 12);

  const reviewsList = reviewsData?.reviews || [];
  const reviewsPagination = reviewsData?.pagination || { page: 1, totalPages: 1 };
  const ratingAvg = Number(reviewsData?.summary?.rating_avg ?? service.rating_avg ?? 0);
  const ratingCount = Number(reviewsData?.summary?.rating_count ?? service.rating_count ?? 0);

  const handleTogglePlan = () => {
    if (inPlan) {
      removeService(service.id);
      showToast(`Removed "${service.title}" from your event plan`, { variant: 'info' });
    } else {
      addService(service, {
        quantity: service.kind === 'capacity' ? quantity : 1,
        slot: service.kind === 'capacity' ? selectedSlot || availWindow.from : null,
      });
      showToast(`Added "${service.title}" to your event plan`, { variant: 'success' });
      openDrawer();
    }
  };

  return (
    <div className="container service-detail-page">
      <div className="venue-breadcrumb-row">
        <Link to="/services" className="venue-back-link">
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Back to all event services</span>
        </Link>
      </div>

      <div className="venue-header-block">
        <div>
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
            <Badge variant="saffron-solid">{catMeta.label}</Badge>
            <Badge variant="teal">
              {service.kind === 'capacity'
                ? `Capacity-based · up to ${service.capacity} / day`
                : 'Exclusive dedicated team'}
            </Badge>
          </div>
          <h1 className="venue-title">{service.title}</h1>
          <div className="venue-sub-meta">
            <Rating avg={ratingAvg} count={ratingCount} />
            {service.provider_business_name && (
              <>
                <span>·</span>
                <span>by {service.provider_business_name}</span>
              </>
            )}
            {service.duration_minutes && (
              <>
                <span>·</span>
                <span>
                  <Clock size={14} style={{ verticalAlign: '-2px', marginRight: 3 }} aria-hidden="true" />
                  {Math.round(service.duration_minutes / 60)} hrs typical coverage
                </span>
              </>
            )}
          </div>
        </div>

        <div className="venue-header-actions">
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => {
              if (!isAuthenticated) {
                openAuthModal({
                  mode: 'login',
                  message: 'Log in to message this event service provider directly.',
                  pendingAction: () => setMessageModalOpen(true),
                });
                return;
              }
              setMessageModalOpen(true);
            }}
          >
            <MessageSquare size={15} aria-hidden="true" />
            <span>Message provider</span>
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() =>
              toggleFavorite('SERVICE', service.id, {
                currentHint: service.is_favorite,
                label: service.title,
              })
            }
            aria-pressed={fav}
          >
            <Heart
              size={15}
              aria-hidden="true"
              style={fav ? { color: 'var(--color-coral)', fill: 'var(--color-coral)' } : undefined}
            />
            <span>{fav ? 'Saved' : 'Save'}</span>
          </button>
        </div>
      </div>

      {/* Gallery */}
      {gallerySlice.length > 0 && (
        <section
          className={`service-detail-hero-gallery ${
            gallerySlice.length === 1
              ? 'single-photo'
              : gallerySlice.length === 2
                ? 'two-photos'
                : ''
          }`}
          aria-label="Service photos"
        >
          {gallerySlice.map((img, idx) => (
            <button
              key={img.id || img.url || idx}
              type="button"
              className={`venue-mosaic-tile ${idx === 0 ? 'venue-mosaic-tile-main' : ''}`}
              onClick={() => {
                setLightboxIdx(idx);
                setLightboxOpen(true);
              }}
              aria-label={`Open photo ${idx + 1} of ${images.length}`}
            >
              <ResponsiveImage
                src={img.url}
                srcSet={img.srcset || null}
                sizes={idx === 0 ? '(max-width: 768px) 100vw, 60vw' : '30vw'}
                width={idx === 0 ? 960 : 480}
                height={idx === 0 ? 640 : 320}
                loading={idx === 0 ? 'eager' : 'lazy'}
                alt={idx === 0 ? service.title : `${service.title} photo ${idx + 1}`}
                className="venue-mosaic-img"
              />
            </button>
          ))}
          {images.length > 1 && (
            <button
              type="button"
              className="venue-show-photos-btn"
              onClick={() => {
                setLightboxIdx(0);
                setLightboxOpen(true);
              }}
            >
              <Images size={15} aria-hidden="true" />
              <span>Show all {images.length} photos</span>
            </button>
          )}
        </section>
      )}

      <div className="service-detail-layout">
        <div className="venue-main">
          {/* Provider Card */}
          <section className="venue-section" aria-labelledby="svc-provider-heading">
            <h2 id="svc-provider-heading" className="venue-section-title">
              Provided by
            </h2>
            <div className="service-provider-card">
              <Avatar
                src={service.provider_avatar_url}
                name={service.provider_business_name || 'Nestly Provider'}
                size="lg"
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 'var(--font-size-base)' }}>
                    {service.provider_business_name || 'Verified Nestly provider'}
                  </strong>
                  <Rating avg={ratingAvg} count={ratingCount} />
                </div>
                {service.provider_bio && (
                  <p style={{ margin: '0.4rem 0 0', fontSize: 'var(--font-size-sm)', color: 'var(--color-ink-muted)', lineHeight: 1.55 }}>
                    {service.provider_bio}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Description & Included Items */}
          <section className="venue-section" aria-labelledby="svc-included-heading">
            <h2 id="svc-included-heading" className="venue-section-title">
              What is included
            </h2>
            {service.description && (
              <p style={{ margin: '0 0 1rem', lineHeight: 1.65, color: 'var(--color-ink-muted)' }}>
                {service.description}
              </p>
            )}
            {Array.isArray(service.included_items) && service.included_items.length > 0 ? (
              <div className="service-includes-grid">
                {service.included_items.map((item) => (
                  <div key={item} className="service-include-item">
                    <Check size={16} color="var(--color-teal)" aria-hidden="true" />
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="plan-item-meta">Standard full-event package delivered on-site.</p>
            )}
          </section>

          {/* Availability by day */}
          <section className="venue-section" aria-labelledby="svc-avail-heading">
            <h2 id="svc-avail-heading" className="venue-section-title">
              <Calendar size={19} style={{ verticalAlign: '-3px', marginRight: 6 }} aria-hidden="true" />
              Availability by day
            </h2>
            <p className="plan-item-meta" style={{ margin: '0 0 0.85rem' }}>
              Indicative schedule for {availWindow.from} to {availWindow.to}. Authoritative slots
              are reserved when you hold your order.
            </p>
            {availLoading ? (
              <Spinner size="sm" />
            ) : (
              <div className="service-avail-days">
                {windowDays.map((day) => {
                  const info = restrictedByDate.get(day);
                  const isFull = info && info.available === false;
                  const remaining = info?.remaining;
                  return (
                    <div
                      key={day}
                      className={`service-avail-day-chip ${isFull ? 'is-full' : 'is-open'}`}
                    >
                      <strong style={{ fontSize: 'var(--font-size-xs)' }}>{formatDate(day, { day: 'numeric', month: 'short' })}</strong>
                      <span
                        style={{
                          fontSize: 'var(--font-size-xs)',
                          color: isFull ? 'var(--color-danger)' : 'var(--color-success)',
                          fontWeight: 600,
                        }}
                      >
                        {isFull
                          ? 'Fully booked'
                          : remaining !== undefined
                            ? `${remaining} slot(s) left`
                            : 'Available'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Reviews */}
          <section className="venue-section" aria-labelledby="svc-reviews-heading">
            <h2 id="svc-reviews-heading" className="venue-section-title">
              Customer reviews
            </h2>
            {reviewsLoading ? (
              <Spinner size="sm" />
            ) : reviewsList.length === 0 ? (
              <p className="plan-item-meta">No reviews yet for this service.</p>
            ) : (
              <>
                <div className="venue-reviews-list">
                  {reviewsList.map((rev) => (
                    <article key={rev.id} className="venue-review-card">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ fontSize: 'var(--font-size-sm)' }}>
                          {rev.reviewer_first_name || rev.author_first_name || 'Verified customer'}
                        </strong>
                        <Rating avg={rev.rating} count={1} showCount={false} />
                      </div>
                      <p style={{ margin: 0, fontSize: 'var(--font-size-sm)', color: 'var(--color-ink-muted)', lineHeight: 1.5 }}>
                        {rev.comment || 'Great service.'}
                      </p>
                      <span className="plan-item-meta">{formatDate(rev.created_at)}</span>
                    </article>
                  ))}
                </div>
                {reviewsPagination.totalPages > 1 && (
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginTop: '1rem' }}>
                    <Button
                      variant="outline"
                      className="btn-sm"
                      disabled={reviewPage <= 1}
                      onClick={() => setReviewPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <span className="plan-item-meta">
                      Page {reviewPage} of {reviewsPagination.totalPages}
                    </span>
                    <Button
                      variant="outline"
                      className="btn-sm"
                      disabled={reviewPage >= reviewsPagination.totalPages}
                      onClick={() => setReviewPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                )}
              </>
            )}
          </section>
        </div>

        {/* Sticky Add to Event Plan card */}
        <aside aria-label="Add service to event plan">
          <div className="service-detail-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Badge variant="saffron-solid">
                <Sparkles size={12} aria-hidden="true" />
                Pair with any venue
              </Badge>
              <Rating avg={ratingAvg} count={ratingCount} showCount={false} />
            </div>

            <div>
              <span className="venue-price-big">{formatMoney(service.price_minor)}</span>
              <span style={{ color: 'var(--color-ink-muted)', fontSize: 'var(--font-size-sm)' }}>
                {service.kind === 'capacity' ? ' / slot' : ' / day'}
              </span>
            </div>

            {service.kind === 'capacity' && (
              <>
                <div className="auth-field">
                  <label htmlFor="svc-detail-qty" className="auth-label">
                    <Users size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} aria-hidden="true" />
                    Quantity (max {service.capacity || 10})
                  </label>
                  <input
                    id="svc-detail-qty"
                    type="number"
                    min="1"
                    max={service.capacity || 100}
                    className="auth-input"
                    value={quantity}
                    onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                  />
                </div>

                <div className="auth-field">
                  <label htmlFor="svc-detail-slot" className="auth-label">
                    Preferred service day
                  </label>
                  <select
                    id="svc-detail-slot"
                    className="auth-input"
                    value={selectedSlot || availWindow.from}
                    onChange={(e) => setSelectedSlot(e.target.value)}
                  >
                    {windowDays.map((day) => {
                      const info = restrictedByDate.get(day);
                      const isFull = info && info.available === false;
                      return (
                        <option key={day} value={day} disabled={isFull}>
                          {day} {isFull ? '(Fully booked)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </>
            )}

            <Button
              variant={inPlan ? 'secondary' : 'coral'}
              fullWidth
              onClick={handleTogglePlan}
            >
              {inPlan ? (
                <>
                  <CheckCircle2 size={16} aria-hidden="true" />
                  <span>In your event plan (Remove)</span>
                </>
              ) : (
                <span>Add to event plan</span>
              )}
            </Button>

            {plan.venue?.id ? (
              <Link to={`/book/${plan.venue.id}`} className="btn btn-teal btn-full">
                Continue with {plan.venue.title}
              </Link>
            ) : (
              <Link to="/properties" className="btn btn-outline btn-full">
                Choose a venue to pair with
              </Link>
            )}
          </div>
        </aside>
      </div>

      {/* Similar Services */}
      {Array.isArray(similarServices) && similarServices.length > 0 && (
        <section style={{ marginTop: '3rem' }} aria-labelledby="svc-similar-heading">
          <h2 id="svc-similar-heading" className="venue-section-title">
            Similar event services
          </h2>
          <div className="service-similar-grid">
            {similarServices.map((sim) => {
              const simMeta = getServiceCategoryMeta(sim.category);
              return (
                <article key={sim.id} className="service-card">
                  <Link to={`/services/${sim.id}`} className="service-card-media" style={{ display: 'block' }}>
                    <ResponsiveImage
                      src={sim.cover_image_url}
                      srcSet={sim.cover_image_srcset || null}
                      sizes="(max-width: 640px) 92vw, 380px"
                      width={480}
                      height={360}
                      alt={sim.title}
                      className="service-card-img"
                    />
                  </Link>
                  <div className="service-card-body">
                    <div>
                      <Badge variant="saffron">{simMeta.shortLabel}</Badge>
                    </div>
                    <h3 className="service-card-title">
                      <Link to={`/services/${sim.id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
                        {sim.title}
                      </Link>
                    </h3>
                    <div className="service-card-footer">
                      <Price amountMinor={sim.price_minor} suffix={sim.kind === 'capacity' ? '/ slot' : '/ day'} />
                      <Link to={`/services/${sim.id}`} className="btn btn-saffron btn-sm">
                        View details
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <Lightbox
        isOpen={lightboxOpen}
        images={images}
        activeIndex={lightboxIdx}
        onChangeIndex={setLightboxIdx}
        onClose={() => setLightboxOpen(false)}
        title={service.title}
      />

      <MessageComposerModal
        isOpen={messageModalOpen}
        onClose={() => setMessageModalOpen(false)}
        contextType="SERVICE"
        contextId={service.id}
        contextTitle={service.title}
        recipientName={service.provider_business_name || 'Service Provider'}
        recipientAvatar={service.provider_avatar_url || null}
      />
    </div>
  );
}
