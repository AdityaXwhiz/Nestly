import { Link, useNavigate } from 'react-router-dom';
import {
  Sparkles,
  Trash2,
  AlertTriangle,
  Calendar,
  Users,
  ArrowRight,
  Package,
  Building2,
} from 'lucide-react';
import { useEventPlan } from '../../context/EventPlanContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { Drawer } from '../common/Drawer.jsx';
import { ResponsiveImage } from '../common/ResponsiveImage.jsx';
import { Badge } from '../common/Badge.jsx';
import { Button } from '../common/Button.jsx';
import { Spinner } from '../common/Spinner.jsx';
import { formatMoney } from '../../utils/money.js';
import { buildDateGuestQuery, getServiceCategoryMeta } from '../../utils/catalog.js';
import { getDatesInRange, toInputDateFormat } from '../../utils/date.js';
import './EventPlanDrawer.css';

export function EventPlanTrigger() {
  const { itemCount, flaggedIssues, openDrawer } = useEventPlan();
  const hasFlags = flaggedIssues.length > 0;

  return (
    <button
      type="button"
      className="event-plan-trigger"
      onClick={openDrawer}
      aria-label={`Your event plan (${itemCount} ${itemCount === 1 ? 'item' : 'items'})`}
      data-testid="event-plan-trigger"
    >
      <Sparkles size={16} aria-hidden="true" />
      <span className="event-plan-trigger-label">Your event plan</span>
      {itemCount > 0 && (
        <span
          className={`event-plan-trigger-badge ${hasFlags ? 'event-plan-trigger-alert' : ''}`}
        >
          {itemCount}
        </span>
      )}
    </button>
  );
}

export function EventPlanDrawer() {
  const navigate = useNavigate();
  const { isAuthenticated, user, openAuthModal } = useAuth();
  const {
    plan,
    itemCount,
    isDrawerOpen,
    closeDrawer,
    clearVenue,
    setDates,
    setGuestCount,
    removeService,
    updateService,
    clearPackage,
    setPackageServiceSlot,
    clearPlan,
    preview,
    isPreviewLoading,
    flaggedIssues,
  } = useEventPlan();

  const todayStr = toInputDateFormat(new Date());
  const validRangeDates =
    plan.startDate && plan.endDate && plan.startDate <= plan.endDate
      ? getDatesInRange(plan.startDate, plan.endDate)
      : [];

  const getIssuesFor = (type, id) =>
    flaggedIssues.filter((i) => i.resource_type === type && i.resource_id === id);

  const generalIssues = flaggedIssues.filter(
    (i) => i.resource_type === 'GENERAL' || !i.resource_id,
  );

  const handleGoToBuilder = () => {
    closeDrawer();
    if (!plan.venue?.id) {
      navigate('/properties');
      return;
    }
    const qs = buildDateGuestQuery({
      from: plan.startDate,
      to: plan.endDate,
      guests: plan.guestCount,
    });
    if (!isAuthenticated) {
      openAuthModal({
        mode: 'login',
        message: 'Log in as a customer to reserve your venue and event services.',
        pendingAction: () => navigate(`/book/${plan.venue.id}${qs}`),
      });
      return;
    }
    navigate(`/book/${plan.venue.id}${qs}`);
  };

  const footer =
    itemCount > 0 ? (
      <div className="plan-footer-actions">
        {plan.venue?.id ? (
          <Button variant="coral" fullWidth onClick={handleGoToBuilder}>
            <span>Open booking builder</span>
            <ArrowRight size={16} aria-hidden="true" />
          </Button>
        ) : (
          <Link
            to="/properties"
            className="btn btn-coral btn-full"
            onClick={closeDrawer}
          >
            <span>Pick a venue to complete plan</span>
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        )}

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={clearPlan}
        >
          Clear event plan
        </button>
      </div>
    ) : null;

  return (
    <Drawer
      isOpen={isDrawerOpen}
      onClose={closeDrawer}
      title="Your event plan"
      footer={footer}
    >
      {itemCount === 0 ? (
        <div className="plan-drawer-stack">
          <div className="plan-section plan-section-saffron">
            <p className="plan-item-title">Build your venue + services plan</p>
            <p className="plan-item-meta">
              Add a venue and any combination of catering, decoration, photography, music or curated
              packages. Nestly checks server availability and calculates one combined total.
            </p>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.25rem' }}>
              <Link to="/plan" className="btn btn-teal btn-sm" onClick={closeDrawer}>
                Plan an event
              </Link>
              <Link to="/properties" className="btn btn-outline btn-sm" onClick={closeDrawer}>
                Browse venues
              </Link>
              <Link to="/services" className="btn btn-saffron btn-sm" onClick={closeDrawer}>
                Browse services
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="plan-drawer-stack" data-testid="event-plan-drawer-content">
          {generalIssues.length > 0 && (
            <div className="auth-banner auth-banner-error" role="alert">
              {generalIssues.map((iss, idx) => (
                <div key={idx}>{iss.message}</div>
              ))}
            </div>
          )}

          {/* Dates & Guests */}
          <div className="plan-section">
            <div className="plan-section-head">
              <h3 className="plan-section-title">
                <Calendar size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} aria-hidden="true" />
                Event dates &amp; guests
              </h3>
            </div>
            <div className="plan-dates-row">
              <div>
                <label htmlFor="plan-drawer-from" className="plan-item-meta" style={{ display: 'block', marginBottom: 2 }}>
                  Start date
                </label>
                <input
                  id="plan-drawer-from"
                  type="date"
                  min={todayStr}
                  value={plan.startDate}
                  onChange={(e) => setDates(e.target.value, plan.endDate)}
                  className="plan-input-sm"
                />
              </div>
              <div>
                <label htmlFor="plan-drawer-to" className="plan-item-meta" style={{ display: 'block', marginBottom: 2 }}>
                  End date
                </label>
                <input
                  id="plan-drawer-to"
                  type="date"
                  min={plan.startDate || todayStr}
                  value={plan.endDate}
                  onChange={(e) => setDates(plan.startDate, e.target.value)}
                  className="plan-input-sm"
                />
              </div>
            </div>
            <div>
              <label htmlFor="plan-drawer-guests" className="plan-item-meta" style={{ display: 'block', marginBottom: 2 }}>
                <Users size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} aria-hidden="true" />
                Estimated guests
              </label>
              <input
                id="plan-drawer-guests"
                type="number"
                min="1"
                max={plan.venue?.capacity || 2000}
                value={plan.guestCount}
                onChange={(e) => setGuestCount(e.target.value)}
                className="plan-input-sm"
              />
            </div>
          </div>

          {/* Venue */}
          <div className="plan-section">
            <div className="plan-section-head">
              <h3 className="plan-section-title">
                <Building2 size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} aria-hidden="true" />
                Venue
              </h3>
              {!plan.venue && (
                <Link to="/properties" className="btn btn-ghost btn-sm" onClick={closeDrawer}>
                  Choose venue
                </Link>
              )}
            </div>

            {plan.venue ? (
              (() => {
                const venueIssues = getIssuesFor('PROPERTY', plan.venue.id);
                return (
                  <div className={`plan-item-row ${venueIssues.length > 0 ? 'has-issue' : ''}`}>
                    <ResponsiveImage
                      src={plan.venue.cover_image_url}
                      srcSet={plan.venue.cover_image_srcset}
                      sizes="52px"
                      width={52}
                      height={44}
                      alt={plan.venue.title}
                      className="plan-item-thumb"
                    />
                    <div className="plan-item-info">
                      <Link
                        to={`/properties/${plan.venue.id}`}
                        className="plan-item-title"
                        onClick={closeDrawer}
                      >
                        {plan.venue.title}
                      </Link>
                      <div className="plan-item-meta">
                        {plan.venue.city} · {formatMoney(plan.venue.pricing_minor)} / day
                      </div>
                      {venueIssues.map((iss, idx) => (
                        <div key={idx} className="plan-item-flag" role="alert">
                          <AlertTriangle size={13} aria-hidden="true" />
                          <span>{iss.message}</span>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="plan-remove-btn"
                      onClick={clearVenue}
                      aria-label={`Remove ${plan.venue.title} from event plan`}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                );
              })()
            ) : (
              <p className="plan-item-meta" style={{ margin: 0 }}>
                No venue picked yet. Add a venue to check combined availability and reserve.
              </p>
            )}
          </div>

          {/* Curated Package */}
          {plan.selectedPackage && (
            <div className="plan-section plan-section-saffron">
              <div className="plan-section-head">
                <h3 className="plan-section-title">
                  <Package size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} aria-hidden="true" />
                  Curated package
                </h3>
                <Badge variant="saffron-solid">
                  {(plan.selectedPackage.services || []).length} services
                </Badge>
              </div>
              <div className="plan-item-row">
                <div className="plan-item-info">
                  <div className="plan-item-title">{plan.selectedPackage.name}</div>
                  <div className="plan-item-meta">
                    {(plan.selectedPackage.services || []).map((s) => s.title).join(' · ')}
                  </div>
                  {(plan.selectedPackage.services || [])
                    .filter((s) => s.kind === 'capacity')
                    .map((s) => {
                      const sid = s.service_id || s.id;
                      const currentSlot = plan.packageServiceSlots?.[sid] || plan.startDate || '';
                      return (
                        <div key={sid} style={{ marginTop: '0.45rem' }}>
                          <label htmlFor={`pkg-slot-${sid}`} className="plan-item-meta" style={{ display: 'block' }}>
                            Day for {s.title}:
                          </label>
                          {validRangeDates.length > 0 ? (
                            <select
                              id={`pkg-slot-${sid}`}
                              className="plan-input-sm"
                              value={currentSlot}
                              onChange={(e) => setPackageServiceSlot(sid, e.target.value)}
                            >
                              {validRangeDates.map((d) => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="plan-item-meta">Pick event dates above first</span>
                          )}
                        </div>
                      );
                    })}
                </div>
                <button
                  type="button"
                  className="plan-remove-btn"
                  onClick={clearPackage}
                  aria-label={`Remove package ${plan.selectedPackage.name}`}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* Selected Services */}
          <div className="plan-section plan-section-saffron">
            <div className="plan-section-head">
              <h3 className="plan-section-title">
                <Sparkles size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} aria-hidden="true" />
                Event services ({plan.services.length})
              </h3>
              <Link to="/services" className="btn btn-ghost btn-sm" onClick={closeDrawer}>
                Add more
              </Link>
            </div>

            {plan.services.length === 0 ? (
              <p className="plan-item-meta" style={{ margin: 0 }}>
                No individual services added yet. Add catering, decor, photography or DJ right into
                this checkout.
              </p>
            ) : (
              plan.services.map((svc) => {
                const svcIssues = getIssuesFor('SERVICE', svc.serviceId);
                const meta = getServiceCategoryMeta(svc.category);
                return (
                  <div
                    key={svc.serviceId}
                    className={`plan-item-row ${svcIssues.length > 0 ? 'has-issue' : ''}`}
                    data-testid="event-plan-service-item"
                  >
                    <div className="plan-item-info">
                      <Link
                        to={`/services/${svc.serviceId}`}
                        className="plan-item-title"
                        onClick={closeDrawer}
                      >
                        {svc.title}
                      </Link>
                      <div className="plan-item-meta">
                        {meta.shortLabel} · {formatMoney(svc.price_minor)}{' '}
                        {svc.kind === 'capacity' ? `× ${svc.quantity}` : '/ day'}
                      </div>
                      {svc.kind === 'capacity' && validRangeDates.length > 0 && (
                        <div style={{ marginTop: '0.35rem', display: 'flex', gap: '0.4rem' }}>
                          <label htmlFor={`plan-slot-${svc.serviceId}`} className="sr-only">
                            Slot date for {svc.title}
                          </label>
                          <select
                            id={`plan-slot-${svc.serviceId}`}
                            className="plan-input-sm"
                            value={svc.slot || plan.startDate}
                            onChange={(e) =>
                              updateService(svc.serviceId, { slot: e.target.value })
                            }
                          >
                            {validRangeDates.map((d) => (
                              <option key={d} value={d}>
                                {d}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      {svcIssues.map((iss, idx) => (
                        <div key={idx} className="plan-item-flag" role="alert">
                          <AlertTriangle size={13} aria-hidden="true" />
                          <span>{iss.message}</span>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="plan-remove-btn"
                      onClick={() => removeService(svc.serviceId)}
                      aria-label={`Remove ${svc.title} from event plan`}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Authoritative Server Total Box (never calculated client-side) */}
          <div className="plan-total-box" data-testid="event-plan-total-box">
            {!plan.startDate || !plan.endDate ? (
              <p className="plan-item-meta" style={{ margin: 0 }}>
                Select your event start and end dates above to request a live server price preview.
              </p>
            ) : !isAuthenticated ? (
              <div>
                <p className="plan-item-meta" style={{ margin: '0 0 0.6rem' }}>
                  Sign in as a customer so Nestly can validate availability and calculate your
                  authoritative server total.
                </p>
                <Button
                  variant="teal"
                  className="btn-sm"
                  fullWidth
                  onClick={() => openAuthModal({ mode: 'login' })}
                >
                  Log in to see live total
                </Button>
              </div>
            ) : user?.role !== 'CUSTOMER' ? (
              <p className="plan-item-meta" style={{ margin: 0 }}>
                Signed in as {user.role}. Live booking price previews are available on Customer
                accounts.
              </p>
            ) : isPreviewLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Spinner size="sm" />
                <span className="plan-item-meta">Calculating live server total…</span>
              </div>
            ) : preview ? (
              <>
                {(preview.items || []).map((item, idx) => (
                  <div key={`${item.resource_id}-${idx}`} className="plan-total-line">
                    <span>
                      {item.title}
                      {item.explanation ? ` (${item.explanation})` : ''}
                    </span>
                    <span style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                      {formatMoney(item.line_total_minor)}
                    </span>
                  </div>
                ))}
                <div className="plan-total-grand">
                  <span>Live server total</span>
                  <span>{formatMoney(preview.total_amount_minor)}</span>
                </div>
                <span className="plan-item-meta">
                  Calculated on server · Indicative until reserved and held
                </span>
              </>
            ) : (
              <p className="plan-item-meta" style={{ margin: 0 }}>
                Resolve the highlighted item issues above to calculate your combined total.
              </p>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}
