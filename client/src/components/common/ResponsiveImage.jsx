/**
 * Responsive image with fixed aspect-ratio, WebP srcset/sizes, explicit width/height,
 * lazy loading and async decoding so images never cause layout shift (Change #3).
 */
export function ResponsiveImage({
  src,
  srcSet = null,
  sizes = '(max-width: 640px) 92vw, (max-width: 1024px) 46vw, 310px',
  alt = '',
  width = 480,
  height = 360,
  loading = 'lazy',
  fetchPriority = undefined,
  className = '',
}) {
  if (!src) {
    return (
      <div
        className={`responsive-img-fallback ${className}`}
        role="img"
        aria-label={alt || 'Listing photo unavailable'}
      />
    );
  }

  return (
    <img
      src={src}
      srcSet={srcSet || undefined}
      sizes={srcSet ? sizes : undefined}
      alt={alt}
      width={width}
      height={height}
      loading={loading}
      decoding="async"
      fetchPriority={fetchPriority}
      className={className}
    />
  );
}
