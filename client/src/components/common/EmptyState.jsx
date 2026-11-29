import { Link } from 'react-router-dom';
import { Button } from './Button.jsx';
import './EmptyState.css';

export function EmptyState({
  title,
  description,
  actionLabel = null,
  onAction = null,
  actionTo = null,
  headingLevel = 'h2',
  children,
  className = '',
}) {
  const Heading = headingLevel;
  return (
    <div className={`empty-state ${className}`.trim()} role="status">
      {title && <Heading className="empty-state-title">{title}</Heading>}
      {description && <p className="empty-state-description">{description}</p>}
      {actionLabel && actionTo && (
        <div style={{ marginTop: '1rem' }}>
          <Link to={actionTo} className="btn btn-teal">
            {actionLabel}
          </Link>
        </div>
      )}
      {actionLabel && onAction && !actionTo && (
        <div style={{ marginTop: '1rem' }}>
          <Button variant="teal" onClick={onAction}>
            {actionLabel}
          </Button>
        </div>
      )}
      {children}
    </div>
  );
}
