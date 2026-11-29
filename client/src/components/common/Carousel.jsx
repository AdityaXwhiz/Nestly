import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import useEmblaCarousel from 'embla-carousel-react';
import { ChevronLeft, ChevronRight, ArrowRight } from 'lucide-react';
import './Carousel.css';

/**
 * Accessible horizontal carousel (embla-carousel-react):
 * - No autoplay (Change #7)
 * - Labelled round arrow buttons
 * - Keyboard ArrowLeft / ArrowRight operable when focus is within the carousel
 */
export function Carousel({
  title,
  subtitle = null,
  titleHref = null,
  label = 'items',
  slideVariant = 'venue',
  children,
  headerExtra = null,
  className = '',
}) {
  const sectionRef = useRef(null);
  const [emblaRef, emblaApi] = useEmblaCarousel({
    align: 'start',
    containScroll: 'trimSnaps',
    dragFree: false,
    slidesToScroll: 1,
  });

  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const onSelect = useCallback(() => {
    if (!emblaApi) return;
    setCanPrev(emblaApi.canScrollPrev());
    setCanNext(emblaApi.canScrollNext());
  }, [emblaApi]);

  useEffect(() => {
    if (!emblaApi) return undefined;
    onSelect();
    emblaApi.on('select', onSelect);
    emblaApi.on('reInit', onSelect);
    return () => {
      emblaApi.off('select', onSelect);
      emblaApi.off('reInit', onSelect);
    };
  }, [emblaApi, onSelect]);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || !emblaApi) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        emblaApi.scrollPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        emblaApi.scrollNext();
      }
    };
    el.addEventListener('keydown', handleKeyDown);
    return () => el.removeEventListener('keydown', handleKeyDown);
  }, [emblaApi]);

  return (
    <section
      ref={sectionRef}
      className={`carousel-section carousel-slides-${slideVariant} ${className}`.trim()}
      aria-roledescription="carousel"
      aria-label={title || label}
    >
      {(title || headerExtra) && (
        <div className="carousel-header">
          <div>
            <div className="carousel-title-group">
              {title &&
                (titleHref ? (
                  <h2 className="carousel-title">
                    <Link to={titleHref} className="carousel-title-link">
                      <span>{title}</span>
                      <ArrowRight size={18} aria-hidden="true" />
                    </Link>
                  </h2>
                ) : (
                  <h2 className="carousel-title">{title}</h2>
                ))}
            </div>
            {subtitle && <p className="carousel-subtitle">{subtitle}</p>}
          </div>

          <div className="carousel-controls">
            {headerExtra}
            <button
              type="button"
              className="carousel-arrow-btn"
              onClick={() => emblaApi?.scrollPrev()}
              disabled={!canPrev}
              aria-label={`Previous ${label}`}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="carousel-arrow-btn"
              onClick={() => emblaApi?.scrollNext()}
              disabled={!canNext}
              aria-label={`Next ${label}`}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <div className="carousel-viewport" ref={emblaRef}>
        <div className="carousel-track">{children}</div>
      </div>
    </section>
  );
}
