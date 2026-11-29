import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Heart, ChevronLeft, ChevronRight, Sparkles, Award } from 'lucide-react';
import { ResponsiveImage } from './ResponsiveImage.jsx';
import { Rating } from './Rating.jsx';
import { Price } from './Price.jsx';
import { useFavorites } from '../../context/FavoritesContext.jsx';
import { isGuestFavourite, buildDateGuestQuery, formatSlugLabel } from '../../utils/catalog.js';
import './VenueCard.css';

function normalizeImages(venue) {
  if (Array.isArray(venue.images) && venue.images.length > 0) {
    return venue.images.slice(0, 5);
  }
  if (venue.cover_image_url) {
    return [
      {
        url: venue.cover_image_url,
        srcset: venue.cover_image_srcset || null,
        width: 960,
        height: 640,
      },
    ];
  }
  if (Array.isArray(venue.image_urls) && venue.image_urls.length > 0) {
    return venue.image_urls.slice(0, 5).map((url) => ({
      url,
      srcset: null,
      width: 960,
      height: 640,
    }));
  }
  return [];
}

/**
 * Reusable photo-first Nestly venue card.
 * - Fixed 4/3 aspect ratio with WebP srcset
 * - Subtle hover zoom (<= 3%) and hover shadow only
 * - "Guest favourite" badge ONLY when rating >= 4.8 and reviews >= 5
 * - Optimistic heart button
 * - Carries chosen dates & guests into the venue detail URL
 */
export function VenueCard({
  venue,
  dateParams = null,
  showServicesHint = false,
  isUnavailable = false,
  priceSuffix = 'for a day',
  imageSizes = '(max-width: 640px) 92vw, (max-width: 1024px) 46vw, 310px',
  loading = 'lazy',
  fetchPriority,
  headingLevel = 'h3',
  onMouseEnter,
  onMouseLeave,
  highlighted = false,
}) {
  const Heading = headingLevel;
  const { isFavorite, toggleFavorite } = useFavorites();
  const [imgIdx, setImgIdx] = useState(0);
  const [popping, setPopping] = useState(false);

  const images = normalizeImages(venue);
  const activeImg = images[imgIdx] || null;
  const fav = isFavorite('PROPERTY', venue.id, venue.is_favorite);
  const guestFav = isGuestFavourite(venue);

  const queryStr = dateParams ? buildDateGuestQuery(dateParams) : '';
  const detailHref = `/properties/${venue.id}${queryStr}`;
  const locationLabel = venue.city || venue.location || '';
  const typeLabel = venue.property_type ? formatSlugLabel(venue.property_type) : null;

  const handleFavClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setPopping(true);
    setTimeout(() => setPopping(false), 260);
    toggleFavorite('PROPERTY', venue.id, {
      currentHint: venue.is_favorite,
      label: venue.title,
    });
  };

  const handlePrev = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setImgIdx((prev) => (prev === 0 ? images.length - 1 : prev - 1));
  };

  const handleNext = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setImgIdx((prev) => (prev + 1) % images.length);
  };

  return (
    <article
      className={`venue-card ${isUnavailable ? 'venue-card-unavailable' : ''} ${
        highlighted ? 'venue-card-highlighted' : ''
      }`.trim()}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      data-testid="venue-card"
    >
      <div className="venue-card-media">
        <Link to={detailHref} className="venue-card-media-link" tabIndex={-1} aria-hidden="true">
          <ResponsiveImage
            src={activeImg?.url || null}
            srcSet={activeImg?.srcset || null}
            sizes={imageSizes}
            alt={venue.title}
            width={activeImg?.width || 480}
            height={activeImg?.height || 360}
            loading={loading}
            fetchPriority={fetchPriority}
            className="venue-card-img"
          />
        </Link>

        <div className="venue-card-badges">
          {isUnavailable && (
            <span className="venue-card-unavail-badge">Unavailable for your dates</span>
          )}
          {!isUnavailable && guestFav && (
            <span className="venue-card-guest-fav">
              <Award size={12} aria-hidden="true" />
              Guest favourite
            </span>
          )}
        </div>

        <button
          type="button"
          className={`venue-card-fav-btn ${fav ? 'is-favorited' : ''} ${
            popping ? 'is-popping' : ''
          }`.trim()}
          onClick={handleFavClick}
          aria-pressed={fav}
          aria-label={fav ? `Remove ${venue.title} from favourites` : `Save ${venue.title} to favourites`}
        >
          <Heart size={18} aria-hidden="true" />
        </button>

        {images.length > 1 && (
          <>
            <button
              type="button"
              className="venue-card-img-nav venue-card-img-prev"
              onClick={handlePrev}
              aria-label={`Previous photo of ${venue.title}`}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="venue-card-img-nav venue-card-img-next"
              onClick={handleNext}
              aria-label={`Next photo of ${venue.title}`}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
            <div className="venue-card-dots" aria-hidden="true">
              {images.map((img, i) => (
                <span
                  key={img.url || i}
                  className={`venue-card-dot ${i === imgIdx ? 'is-active' : ''}`}
                />
              ))}
            </div>
          </>
        )}
      </div>

      <div className="venue-card-body">
        <div className="venue-card-top-row">
          <Heading className="venue-card-title">
            <Link to={detailHref} className="venue-card-title-link">
              {venue.title}
            </Link>
          </Heading>
          <Rating avg={venue.rating_avg} count={venue.rating_count} showCount={false} />
        </div>

        <div className="venue-card-meta">
          <span>{locationLabel}</span>
          {typeLabel && (
            <>
              <span aria-hidden="true">·</span>
              <span>{typeLabel}</span>
            </>
          )}
          {venue.capacity ? (
            <>
              <span aria-hidden="true">·</span>
              <span>Up to {venue.capacity} guests</span>
            </>
          ) : null}
        </div>

        <div className="venue-card-footer">
          <Price amountMinor={venue.pricing_minor} suffix={priceSuffix} />
          {showServicesHint && (
            <span className="venue-card-services-pill">
              <Sparkles size={12} aria-hidden="true" />
              Services available
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
