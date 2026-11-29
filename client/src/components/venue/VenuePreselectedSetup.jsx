import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, CheckCircle2, Package, Plus, ArrowRight } from 'lucide-react';
import { ResponsiveImage } from '../common/ResponsiveImage.jsx';
import { Badge } from '../common/Badge.jsx';
import { Button } from '../common/Button.jsx';
import { formatMoney } from '../../utils/money.js';
import { formatSlugLabel, getServiceCategoryMeta } from '../../utils/catalog.js';
import './VenuePreselectedSetup.css';

/**
 * Venue-curated Pre-Selected Recommendations ("Complete your event at <Venue>"):
 * - Event-type switcher (Wedding, Birthday, Corporate, Reception, etc.)
 * - Pre-selected services checked by default with venue-specific host notes
 * - Authoritative server-computed 1-day estimate for the pre-selected setup
 * - 1-click "Apply setup & book" and "Add selected to plan" + matched curated packages
 */
export function VenuePreselectedSetup({
  property,
  recommendations,
  selectedPackageId = null,
  onApplySetupAndBook,
  onAddSetupToPlan,
  onTogglePackage,
}) {
  const availableTypes = useMemo(
    () => recommendations?.available_event_types || [],
    [recommendations?.available_event_types],
  );
  const setups = useMemo(() => recommendations?.setups || {}, [recommendations?.setups]);
  const packages = useMemo(() => recommendations?.packages || [], [recommendations?.packages]);

  const [selectedEventType, setSelectedEventType] = useState(
    () => recommendations?.selected_event_type || availableTypes[0] || 'wedding',
  );

  // Sync default event type when recommendations resolve
  useEffect(() => {
    if (
      recommendations?.selected_event_type &&
      !setups[selectedEventType]
    ) {
      setSelectedEventType(recommendations.selected_event_type);
    }
  }, [recommendations?.selected_event_type, setups, selectedEventType]);

  const activeSetup = setups[selectedEventType] || recommendations?.active_setup || null;
  const setupServices = useMemo(() => activeSetup?.services || [], [activeSetup?.services]);

  const defaultPreselectedIds = useMemo(
    () => activeSetup?.preselected_service_ids || [],
    [activeSetup?.preselected_service_ids],
  );

  const [checkedIds, setCheckedIds] = useState(() => new Set(defaultPreselectedIds));

  // Reset checkboxes to this event type's server-curated pre-selected services when switching vibe
  useEffect(() => {
    setCheckedIds(new Set(defaultPreselectedIds));
  }, [selectedEventType, defaultPreselectedIds]);

  const toggleServiceId = (svcId) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(svcId)) {
        next.delete(svcId);
      } else {
        next.add(svcId);
      }
      return next;
    });
  };

  const selectedServices = useMemo(
    () => setupServices.filter((s) => checkedIds.has(s.id)),
    [setupServices, checkedIds],
  );

  const isExactServerDefault = useMemo(() => {
    if (checkedIds.size !== defaultPreselectedIds.length) return false;
    return defaultPreselectedIds.every((id) => checkedIds.has(id));
  }, [checkedIds, defaultPreselectedIds]);

  if (!activeSetup && packages.length === 0) {
    return null;
  }

  return (
    <section className="venue-section" aria-labelledby="venue-complete-heading">
      <div className="preselected-box complete-event-box" data-testid="venue-preselected-setup">
        <div className="preselected-head">
          <div>
            <Badge variant="saffron-solid">
              <Sparkles size={12} aria-hidden="true" />
              One booking · Venue-matched pre-selected setup
            </Badge>
            <h2 id="venue-complete-heading" className="preselected-title">
              Ready-to-book setup for {property.title}
            </h2>
            <p className="preselected-sub">
              Pick your celebration vibe — we pre-selected compatible services tested for this space. Customize any item or apply in one click.
            </p>
          </div>
        </div>

        {availableTypes.length > 1 && (
          <div className="preselected-event-tabs" role="tablist" aria-label="Recommended setup by event type">
            {availableTypes.map((evType) => (
              <button
                key={evType}
                type="button"
                role="tab"
                aria-selected={selectedEventType === evType}
                className="preselected-event-tab"
                onClick={() => setSelectedEventType(evType)}
              >
                {formatSlugLabel(evType)}
              </button>
            ))}
          </div>
        )}

        {setupServices.length > 0 && (
          <div className="preselected-list">
            {setupServices.map((svc) => {
              const checked = checkedIds.has(svc.id);
              const meta = getServiceCategoryMeta(svc.category);
              const inputId = `preselected-svc-${selectedEventType}-${svc.id}`;
              return (
                <div
                  key={svc.id}
                  className={`preselected-row ${checked ? 'is-checked' : ''}`}
                >
                  <div className="preselected-row-left">
                    <input
                      id={inputId}
                      type="checkbox"
                      className="preselected-checkbox"
                      checked={checked}
                      onChange={() => toggleServiceId(svc.id)}
                      aria-label={`Include ${svc.title} in setup`}
                    />
                    {svc.cover_image_url && (
                      <ResponsiveImage
                        src={svc.cover_image_url}
                        srcSet={svc.cover_image_srcset || null}
                        sizes="52px"
                        width={52}
                        height={52}
                        alt={svc.title}
                        className="preselected-thumb"
                      />
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
                        <Link to={`/services/${svc.id}`} className="preselected-service-title">
                          {svc.title}
                        </Link>
                        {svc.is_preselected && (
                          <Badge variant="saffron">Pre-selected</Badge>
                        )}
                      </div>
                      <div className="preselected-service-meta">
                        {meta.shortLabel}
                        {svc.provider_business_name ? ` · ${svc.provider_business_name}` : ''}
                        {svc.kind === 'capacity' ? ' · Per slot' : ' · Dedicated'}
                      </div>
                      {svc.host_note && (
                        <p className="preselected-host-note">{svc.host_note}</p>
                      )}
                    </div>
                  </div>

                  <div className="preselected-row-price">
                    {formatMoney(svc.price_minor, svc.currency)}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {activeSetup && (
          <div className="preselected-footer">
            <div>
              {isExactServerDefault ? (
                <>
                  <div className="preselected-total-label">
                    Venue (1 day) + {selectedServices.length} pre-selected services (server estimate)
                  </div>
                  <div className="preselected-total-val" data-testid="preselected-server-total">
                    {formatMoney(activeSetup.estimated_one_day_total_minor, activeSetup.currency)}
                  </div>
                </>
              ) : (
                <>
                  <div className="preselected-total-label">
                    {selectedServices.length} service{selectedServices.length === 1 ? '' : 's'} selected with {property.title}
                  </div>
                  <div style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--color-ink)' }}>
                    Exact total computed by server in booking builder
                  </div>
                </>
              )}
            </div>

            <div className="preselected-actions">
              <Button
                variant="saffron"
                className="btn-sm"
                disabled={selectedServices.length === 0}
                onClick={() => onAddSetupToPlan?.(selectedServices, selectedEventType)}
              >
                <Plus size={14} aria-hidden="true" />
                <span>Add {selectedServices.length} to event plan</span>
              </Button>
              <Button
                variant="coral"
                className="btn-sm"
                onClick={() => onApplySetupAndBook?.(selectedServices, selectedEventType)}
              >
                <span>Apply setup &amp; book</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}

        {packages.length > 0 && (
          <div style={{ borderTop: '1px solid #ebd295', paddingTop: '0.85rem' }}>
            <div style={{ fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-ink)', marginBottom: '0.5rem', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              Or pick an all-in-one curated package
            </div>
            <div className="complete-event-grid">
              {packages.slice(0, 2).map((pkg) => {
                const active = selectedPackageId === pkg.id;
                return (
                  <div key={pkg.id} className="complete-event-mini-card">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', marginBottom: 4 }}>
                        <Package size={14} aria-hidden="true" />
                        <span style={{ fontSize: 'var(--font-size-xs)', fontWeight: 600 }}>
                          {(pkg.services || []).length}-service package
                        </span>
                      </div>
                      <div className="plan-item-title">{pkg.name}</div>
                      <div className="plan-item-meta">
                        Bundle services: {formatMoney(pkg.total_amount_minor)}
                      </div>
                    </div>
                    <Button
                      variant={active ? 'secondary' : 'saffron'}
                      className="btn-sm"
                      onClick={() => onTogglePackage?.(pkg)}
                    >
                      {active ? (
                        <>
                          <CheckCircle2 size={14} aria-hidden="true" />
                          <span>Added</span>
                        </>
                      ) : (
                        <>
                          <Plus size={14} aria-hidden="true" />
                          <span>Add</span>
                        </>
                      )}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
