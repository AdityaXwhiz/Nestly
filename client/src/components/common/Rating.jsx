import { Star } from 'lucide-react';
import './Rating.css';

export function Rating({ avg = 0, count = 0, showCount = true, className = '' }) {
  const numCount = Number(count || 0);
  const numAvg = Number(avg || 0);

  if (numCount <= 0 || numAvg <= 0) {
    return (
      <span className={`rating-inline ${className}`.trim()} aria-label="New listing">
        <span className="rating-new">New</span>
      </span>
    );
  }

  const formatted = numAvg.toFixed(1);
  return (
    <span
      className={`rating-inline ${className}`.trim()}
      aria-label={`Rated ${formatted} out of 5 from ${numCount} ${numCount === 1 ? 'review' : 'reviews'}`}
    >
      <Star size={14} className="rating-star" aria-hidden="true" />
      <span className="rating-value">{formatted}</span>
      {showCount && <span className="rating-count">({numCount})</span>}
    </span>
  );
}
