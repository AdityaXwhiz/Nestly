import { evaluateContrastPairs } from '../src/styles/tokens.js';

const results = evaluateContrastPairs();
const failures = results.filter((r) => !r.passed);

console.log('=== Nestly Design System WCAG AA (4.5:1) Contrast Check ===');
for (const r of results) {
  const status = r.passed ? 'PASS' : 'FAIL';
  console.log(`[${status}] ${String(r.ratio.toFixed(2)).padStart(5)}:1  ${r.name} (${r.fg} on ${r.bg})`);
}

if (failures.length > 0) {
  console.error(`\n❌ ${failures.length} contrast pair(s) failed the 4.5:1 WCAG AA threshold.`);
  process.exit(1);
}

console.log(`\n✅ All ${results.length} text and button colour pairs meet >= 4.5:1 contrast.`);
