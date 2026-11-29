import { describe, it, expect } from 'vitest';
import { evaluateContrastPairs, CONTRAST_PAIRS } from '../src/styles/tokens.js';

describe('Design System WCAG AA Contrast (>= 4.5:1)', () => {
  it('verifies every text and button colour pair meets or exceeds 4.5:1', () => {
    const results = evaluateContrastPairs(CONTRAST_PAIRS, 4.5);
    const failed = results.filter((r) => !r.passed);
    expect(failed).toEqual([]);
    expect(results.length).toBeGreaterThanOrEqual(20);
  });
});
