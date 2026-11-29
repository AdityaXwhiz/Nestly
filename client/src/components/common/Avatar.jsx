import './Avatar.css';

export function getInitials(name) {
  const clean = String(name || '').trim();
  if (!clean) return 'N';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * User / provider avatar circle: renders photo when available, crisp initials otherwise.
 * Never renders a raw email address.
 */
export function Avatar({ src, name, size = 'md', className = '' }) {
  const initials = getInitials(name);
  return (
    <span
      className={`avatar avatar-${size} ${className}`}
      aria-hidden={!name ? 'true' : undefined}
    >
      {src ? (
        <img
          src={src}
          alt={name ? `${name}'s avatar` : 'User avatar'}
          className="avatar-img"
          loading="lazy"
          decoding="async"
        />
      ) : (
        <span className="avatar-initials" aria-hidden="true">
          {initials}
        </span>
      )}
    </span>
  );
}
