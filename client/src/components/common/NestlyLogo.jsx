/**
 * Original Nestly SVG wordmark (teal architectural roofline + saffron celebration spark).
 */
export function NestlyLogo({ compact = false, className = '' }) {
  return (
    <span className={`nestly-wordmark ${className}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
      <svg
        width="30"
        height="30"
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <rect width="32" height="32" rx="8" fill="#0F766E" />
        <path
          d="M6.5 16.2L16 8.2L25.5 16.2"
          stroke="#FFFFFF"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M9.5 14.8V23.5H22.5V14.8"
          stroke="#FFFFFF"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="16" cy="18.2" r="2.7" fill="#F2B544" />
      </svg>
      {!compact && (
        <span
          style={{
            fontWeight: 700,
            fontSize: '1.25rem',
            letterSpacing: '-0.03em',
            color: 'var(--color-teal)',
            lineHeight: 1,
          }}
        >
          Nestly
        </span>
      )}
    </span>
  );
}
