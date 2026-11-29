/**
 * Single source of truth for demo credentials (Frontend V2 · Change #5).
 * Consumed by:
 *   - server/src/infrastructure/seed/seedDemo.js
 *   - client/e2e/* Playwright tests
 *   - Vite development-only build define (strictly stripped from production builds)
 */
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'DemoPass123!';

export const DEMO_PRIMARY_ACCOUNTS = Object.freeze([
  { label: 'Customer', email: 'customer@example.test', role: 'CUSTOMER', name: 'Aarav Sharma' },
  { label: 'Host', email: 'host@example.test', role: 'HOST', name: 'Vikram Kapoor' },
  { label: 'Provider', email: 'provider@example.test', role: 'PROVIDER', name: 'Dev Nair' },
]);
