import { useEffect, useRef } from 'react';
import { X, ChevronLeft, ChevronRight } from 'lucide-react';
import { ResponsiveImage } from './ResponsiveImage.jsx';
import './Lightbox.css';

export function Lightbox({
  isOpen,
  images = [],
  activeIndex = 0,
  onChangeIndex,
  onClose,
  title = 'Photo gallery',
}) {
  const containerRef = useRef(null);
  const prevFocusRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    prevFocusRef.current = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = setTimeout(() => {
      const btn = containerRef.current?.querySelector('button');
      btn?.focus();
    }, 10);

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose?.();
      } else if (e.key === 'ArrowLeft' && images.length > 1) {
        onChangeIndex?.(activeIndex === 0 ? images.length - 1 : activeIndex - 1);
      } else if (e.key === 'ArrowRight' && images.length > 1) {
        onChangeIndex?.((activeIndex + 1) % images.length);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      if (prevFocusRef.current && typeof prevFocusRef.current.focus === 'function') {
        prevFocusRef.current.focus();
      }
    };
  }, [isOpen, activeIndex, images.length, onChangeIndex, onClose]);

  if (!isOpen || images.length === 0) return null;

  const safeIdx = Math.min(Math.max(0, activeIndex), images.length - 1);
  const current = images[safeIdx];

  return (
    <div
      ref={containerRef}
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="lightbox-top">
        <span className="lightbox-counter">
          {title} · {safeIdx + 1} / {images.length}
        </span>
        <button
          type="button"
          className="lightbox-close"
          onClick={onClose}
          aria-label="Close photo gallery"
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <div className="lightbox-stage">
        {images.length > 1 && (
          <button
            type="button"
            className="lightbox-nav lightbox-nav-prev"
            onClick={() => onChangeIndex?.(safeIdx === 0 ? images.length - 1 : safeIdx - 1)}
            aria-label="Previous photo"
          >
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
        )}

        <ResponsiveImage
          src={current.url}
          srcSet={current.srcset || null}
          sizes="92vw"
          width={960}
          height={640}
          loading="eager"
          alt={`${title} photo ${safeIdx + 1}`}
          className="lightbox-image"
        />

        {images.length > 1 && (
          <button
            type="button"
            className="lightbox-nav lightbox-nav-next"
            onClick={() => onChangeIndex?.((safeIdx + 1) % images.length)}
            aria-label="Next photo"
          >
            <ChevronRight size={22} aria-hidden="true" />
          </button>
        )}
      </div>

      {images.length > 1 && (
        <div className="lightbox-thumbs" aria-label="Photo thumbnails">
          {images.map((img, i) => (
            <button
              key={img.url || i}
              type="button"
              className={`lightbox-thumb-btn ${i === safeIdx ? 'is-active' : ''}`}
              onClick={() => onChangeIndex?.(i)}
              aria-label={`View photo ${i + 1}`}
              aria-current={i === safeIdx ? 'true' : undefined}
            >
              <ResponsiveImage
                src={img.url}
                srcSet={img.srcset || null}
                sizes="68px"
                width={68}
                height={48}
                alt=""
                className="lightbox-thumb-img"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
