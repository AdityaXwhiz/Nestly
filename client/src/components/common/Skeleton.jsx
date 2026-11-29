import './Skeleton.css';

export function Skeleton({ variant = 'card', className = '', style }) {
  if (variant === 'cityTile') {
    return (
      <div className={`skeleton-card ${className}`.trim()} aria-hidden="true" style={style}>
        <div className="skeleton-shimmer skeleton-city-media" />
        <div className="skeleton-shimmer skeleton-line skeleton-line-md" />
        <div className="skeleton-shimmer skeleton-line skeleton-line-sm" />
      </div>
    );
  }

  if (variant === 'text') {
    return (
      <div
        className={`skeleton-shimmer skeleton-line ${className}`.trim()}
        aria-hidden="true"
        style={style}
      />
    );
  }

  return (
    <div className={`skeleton-card ${className}`.trim()} aria-hidden="true" style={style}>
      <div className="skeleton-shimmer skeleton-card-media" />
      <div className="skeleton-shimmer skeleton-line skeleton-line-lg" />
      <div className="skeleton-shimmer skeleton-line skeleton-line-md" />
      <div className="skeleton-shimmer skeleton-line skeleton-line-sm" />
    </div>
  );
}
