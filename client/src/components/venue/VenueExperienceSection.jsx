import { useState } from 'react';
import {
  Compass,
  Clock,
  Music,
  Car,
  Zap,
  Utensils,
  Wine,
  Accessibility,
  Plane,
  Train,
  Hotel,
  MapPin,
  Images,
  MessageSquare,
} from 'lucide-react';
import { ResponsiveImage } from '../common/ResponsiveImage.jsx';
import { Badge } from '../common/Badge.jsx';
import { Button } from '../common/Button.jsx';
import './VenueExperienceSection.css';

function formatSettingLabel(setting) {
  if (setting === 'indoor') return 'Indoor · AC';
  if (setting === 'covered') return 'Covered pavilion';
  return 'Open-air outdoor';
}

function getLandmarkIcon(category) {
  if (category === 'airport') return Plane;
  if (category === 'transit') return Train;
  if (category === 'hotel') return Hotel;
  return MapPin;
}

/**
 * Interactive "Experience the Venue" walkthrough rendered on Venue Detail:
 * 1. Clickable Space Walkthrough mapped to real venue photos (opens Lightbox at that space photo)
 * 2. Sample Day-of-Event Timeline ("How an event flows here")
 * 3. Practical Know-Before-You-Book logistics + Nearby Landmarks + "Ask the host" CTA
 */
export function VenueExperienceSection({
  property,
  images = [],
  onOpenLightbox,
  onMessageHost,
}) {
  const experience = property?.venue_experience || {};
  const spaces = Array.isArray(experience.spaces) ? experience.spaces : [];
  const timeline = Array.isArray(experience.event_timeline_sample)
    ? experience.event_timeline_sample
    : [];
  const houseRules = experience.house_rules || {};
  const landmarks = Array.isArray(experience.nearby_landmarks)
    ? experience.nearby_landmarks
    : [];
  const atmosphereTags = Array.isArray(experience.atmosphere_tags)
    ? experience.atmosphere_tags
    : [];

  const [activeSpaceIdx, setActiveSpaceIdx] = useState(0);

  const hasAnyExperience =
    Boolean(experience.tagline) ||
    spaces.length > 0 ||
    timeline.length > 0 ||
    Object.keys(houseRules).length > 0 ||
    landmarks.length > 0;

  if (!hasAnyExperience) {
    return null;
  }

  const safeIdx = activeSpaceIdx < spaces.length ? activeSpaceIdx : 0;
  const activeSpace = spaces[safeIdx] || null;
  const spacePhotoIdx =
    activeSpace && typeof activeSpace.photo_index === 'number' && images[activeSpace.photo_index]
      ? activeSpace.photo_index
      : 0;
  const spaceImage = images[spacePhotoIdx] || images[0] || null;

  const knowItems = [
    houseRules.music_curfew && {
      icon: Music,
      label: 'Music & Sound Curfew',
      value: houseRules.music_curfew,
    },
    Number.isFinite(Number(houseRules.parking_slots)) && {
      icon: Car,
      label: 'On-Site Parking',
      value: `${houseRules.parking_slots} dedicated guest & vendor slots`,
    },
    houseRules.checkin_setup_window && {
      icon: Clock,
      label: 'Vendor Setup Window',
      value: houseRules.checkin_setup_window,
    },
    typeof houseRules.backup_power === 'boolean' && {
      icon: Zap,
      label: 'Power Backup',
      value: houseRules.backup_power
        ? 'Full 3-phase generator backup for lighting, sound & catering'
        : 'Standard grid power',
    },
    typeof houseRules.external_catering_allowed === 'boolean' && {
      icon: Utensils,
      label: 'Catering & Vendors',
      value: houseRules.external_catering_allowed
        ? 'All Nestly & external licensed caterers welcome'
        : 'In-house catering only',
    },
    houseRules.alcohol_policy && {
      icon: Wine,
      label: 'Beverages & Bar',
      value: houseRules.alcohol_policy,
    },
    typeof houseRules.wheelchair_accessible === 'boolean' && {
      icon: Accessibility,
      label: 'Step-Free Access',
      value: houseRules.wheelchair_accessible
        ? 'Wheelchair-friendly arrival & main event zones'
        : 'Elevated terrace access — ask host for assistance',
    },
  ].filter(Boolean);

  return (
    <>
      {/* 1. Interactive Space Walkthrough */}
      {spaces.length > 0 && (
        <section className="venue-section" aria-labelledby="venue-walkthrough-heading">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginBottom: '0.4rem' }}>
            <Compass size={17} color="var(--color-teal)" aria-hidden="true" />
            <span style={{ fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-teal)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Experience the venue
            </span>
          </div>
          <h2 id="venue-walkthrough-heading" className="venue-section-title">
            Walk through the spaces
          </h2>

          {experience.tagline && <p className="venue-exp-tagline">{experience.tagline}</p>}

          {atmosphereTags.length > 0 && (
            <div className="venue-exp-tags">
              {atmosphereTags.map((tag) => (
                <Badge key={tag} variant="teal">
                  {tag}
                </Badge>
              ))}
            </div>
          )}

          <div className="venue-spaces-tabs" role="tablist" aria-label="Venue spaces">
            {spaces.map((space, idx) => (
              <button
                key={space.name}
                type="button"
                role="tab"
                id={`venue-space-tab-${idx}`}
                aria-selected={safeIdx === idx}
                aria-controls={`venue-space-panel-${idx}`}
                className="venue-space-tab"
                onClick={() => setActiveSpaceIdx(idx)}
              >
                <span>{space.name}</span>
              </button>
            ))}
          </div>

          {activeSpace && (
            <div
              role="tabpanel"
              id={`venue-space-panel-${safeIdx}`}
              aria-labelledby={`venue-space-tab-${safeIdx}`}
              className="venue-space-panel"
            >
              {spaceImage && (
                <button
                  type="button"
                  className="venue-space-photo-btn"
                  onClick={() => onOpenLightbox?.(spacePhotoIdx)}
                  aria-label={`Inspect ${activeSpace.name} in full-screen gallery`}
                >
                  <ResponsiveImage
                    src={spaceImage.url}
                    srcSet={spaceImage.srcset || null}
                    sizes="(max-width: 768px) 95vw, 420px"
                    width={480}
                    height={300}
                    alt={`${property.title} — ${activeSpace.name}`}
                    className="venue-space-photo-img"
                  />
                  <span className="venue-space-photo-pill">
                    <Images size={13} aria-hidden="true" />
                    <span>Inspect space</span>
                  </span>
                </button>
              )}

              <div className="venue-space-details">
                <div className="venue-space-head">
                  <h3 className="venue-space-title">{activeSpace.name}</h3>
                  <Badge variant="default">{formatSettingLabel(activeSpace.setting)}</Badge>
                </div>

                <p className="venue-space-desc">{activeSpace.description}</p>

                <div className="venue-space-metrics">
                  {activeSpace.area_sqft && (
                    <div className="venue-space-metric">
                      <span className="venue-space-metric-label">Area</span>
                      <span className="venue-space-metric-val">
                        {Number(activeSpace.area_sqft).toLocaleString('en-IN')} sq ft
                      </span>
                    </div>
                  )}
                  {activeSpace.seated_capacity && (
                    <div className="venue-space-metric">
                      <span className="venue-space-metric-label">Seated</span>
                      <span className="venue-space-metric-val">
                        {activeSpace.seated_capacity} guests
                      </span>
                    </div>
                  )}
                  {activeSpace.standing_capacity && (
                    <div className="venue-space-metric">
                      <span className="venue-space-metric-label">Standing</span>
                      <span className="venue-space-metric-val">
                        {activeSpace.standing_capacity} guests
                      </span>
                    </div>
                  )}
                </div>

                {Array.isArray(activeSpace.best_for) && activeSpace.best_for.length > 0 && (
                  <div className="venue-space-bestfor">
                    <span className="venue-space-bestfor-label">Best for:</span>
                    {activeSpace.best_for.map((item) => (
                      <Badge key={item} variant="saffron">
                        {item}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 2. Sample Event Flow Timeline */}
      {timeline.length > 0 && (
        <section className="venue-section" aria-labelledby="venue-flow-heading">
          <h2 id="venue-flow-heading" className="venue-section-title">
            How a typical event flows here
          </h2>
          <ol className="venue-flow-list">
            {timeline.map((step, idx) => (
              <li key={`${step.time}-${idx}`} className="venue-flow-item">
                <span className="venue-flow-time">{step.time}</span>
                <div>
                  <h3 className="venue-flow-title">{step.title}</h3>
                  <p className="venue-flow-detail">{step.detail}</p>
                  {step.space_name && (
                    <span className="venue-flow-space">Zone: {step.space_name}</span>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* 3. Practical Know-Before-You-Book & Getting There */}
      {(knowItems.length > 0 || landmarks.length > 0) && (
        <section className="venue-section" aria-labelledby="venue-know-heading">
          <h2 id="venue-know-heading" className="venue-section-title">
            Know before you book
          </h2>

          {knowItems.length > 0 && (
            <div className="venue-know-grid">
              {knowItems.map((item) => {
                const IconComp = item.icon;
                return (
                  <div key={item.label} className="venue-know-card">
                    <span className="venue-know-icon" aria-hidden="true">
                      <IconComp size={16} />
                    </span>
                    <div>
                      <div className="venue-know-label">{item.label}</div>
                      <div className="venue-know-value">{item.value}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {landmarks.length > 0 && (
            <div style={{ marginTop: '1.1rem' }}>
              <h3 style={{ margin: '0 0 0.5rem', fontSize: 'var(--font-size-md)', color: 'var(--color-ink)' }}>
                Getting there &amp; nearby stays
              </h3>
              <div className="venue-landmarks-list">
                {landmarks.map((lm) => {
                  const IconComp = getLandmarkIcon(lm.category);
                  return (
                    <div key={lm.name} className="venue-landmark-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', minWidth: 0 }}>
                        <IconComp size={15} color="var(--color-teal)" aria-hidden="true" style={{ flexShrink: 0 }} />
                        <span className="venue-landmark-name">{lm.name}</span>
                      </div>
                      <span className="venue-landmark-meta">
                        {lm.distance_km} km · ~{lm.drive_minutes} min
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {onMessageHost && (
            <div className="venue-ask-callout">
              <div className="venue-ask-callout-text">
                Have a specific setup question or want to schedule a site walkthrough?
              </div>
              <Button variant="teal" className="btn-sm" onClick={onMessageHost}>
                <MessageSquare size={15} aria-hidden="true" />
                <span>Ask the host</span>
              </Button>
            </div>
          )}
        </section>
      )}
    </>
  );
}
