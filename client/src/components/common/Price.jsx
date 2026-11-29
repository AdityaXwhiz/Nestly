import { formatMoney } from '../../utils/money.js';
import './Price.css';

/**
 * Displays server-provided integer minor units formatted as INR.
 * Never performs price calculation client-side.
 */
export function Price({ amountMinor, suffix = '/ day', prefix = '', className = '' }) {
  return (
    <span className={`price-display ${className}`.trim()}>
      {prefix && <span className="price-suffix">{prefix}</span>}
      <span className="price-amount">{formatMoney(amountMinor)}</span>
      {suffix && <span className="price-suffix">{suffix}</span>}
    </span>
  );
}
