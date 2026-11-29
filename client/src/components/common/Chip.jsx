import './Chip.css';

export function Chip({
  children,
  icon: Icon,
  active = false,
  selected = false,
  tone = 'teal',
  variant,
  onClick,
  className = '',
  type = 'button',
  role,
  ...props
}) {
  const isActive = Boolean(active || selected);
  const resolvedTone = variant || tone;
  const ariaProps =
    role === 'tab'
      ? { role: 'tab', 'aria-selected': isActive }
      : { ...(role ? { role } : {}), 'aria-pressed': isActive };

  return (
    <button
      type={type}
      className={`chip chip-${resolvedTone} ${isActive ? 'chip-active' : ''} ${className}`}
      onClick={onClick}
      {...ariaProps}
      {...props}
    >
      {Icon && <Icon size={16} aria-hidden="true" />}
      <span>{children}</span>
    </button>
  );
}
