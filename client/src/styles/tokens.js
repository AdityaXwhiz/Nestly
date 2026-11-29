/**
 * Nestly Frontend V2 Design Tokens (single source of truth for palette & WCAG contrast checks).
 *
 * Two text shades were darkened from the initial draft so EVERY text and button pair meets
 * WCAG 2.1 AA >= 4.5:1 contrast:
 *   - inkSoft: #5C6773 (was #7B8794 at 3.66:1 on white -> now 5.76:1 on white, 5.53:1 on canvas)
 *   - warning: #946113 (was #B7791F at 3.64:1 on white -> now 5.28:1 on white; warningOnTint #8C580B = 5.55:1 on #FFF6E0)
 */
export const COLORS = Object.freeze({
  ink: '#1B2430',
  inkMuted: '#4A5565',
  inkSoft: '#5C6773',
  line: '#E8E4DE',
  canvas: '#FBFAF8',
  surface: '#FFFFFF',

  teal: '#0F766E',
  tealHover: '#0B5F58',
  tealTint: '#E8F5F2',

  coral: '#C93A52',
  coralHover: '#B02F46',
  coralTint: '#FDECEF',

  saffron: '#F2B544',
  saffronTint: '#FFF6E0',
  saffronBorder: '#E5C170',

  success: '#1E7F4F',
  successTint: '#E9F7F0',
  warning: '#946113',
  warningOnTint: '#8C580B',
  warningTint: '#FFF6E0',
  danger: '#B42318',
  dangerTint: '#FDECEB',
});

export const CONTRAST_PAIRS = Object.freeze([
  { name: 'Body ink on surface', fg: COLORS.ink, bg: COLORS.surface },
  { name: 'Body ink on canvas', fg: COLORS.ink, bg: COLORS.canvas },
  { name: 'Muted ink on surface', fg: COLORS.inkMuted, bg: COLORS.surface },
  { name: 'Muted ink on canvas', fg: COLORS.inkMuted, bg: COLORS.canvas },
  { name: 'Soft ink on surface', fg: COLORS.inkSoft, bg: COLORS.surface },
  { name: 'Soft ink on canvas', fg: COLORS.inkSoft, bg: COLORS.canvas },
  { name: 'Brand teal link on surface', fg: COLORS.teal, bg: COLORS.surface },
  { name: 'Brand teal link on canvas', fg: COLORS.teal, bg: COLORS.canvas },
  { name: 'Brand teal on teal tint', fg: COLORS.teal, bg: COLORS.tealTint },
  { name: 'White text on brand teal button', fg: COLORS.surface, bg: COLORS.teal },
  { name: 'White text on brand teal hover', fg: COLORS.surface, bg: COLORS.tealHover },
  { name: 'White text on coral CTA button', fg: COLORS.surface, bg: COLORS.coral },
  { name: 'White text on coral CTA hover', fg: COLORS.surface, bg: COLORS.coralHover },
  { name: 'Coral text on surface', fg: COLORS.coral, bg: COLORS.surface },
  { name: 'Dark ink on saffron badge', fg: COLORS.ink, bg: COLORS.saffron },
  { name: 'Dark ink on saffron tint', fg: COLORS.ink, bg: COLORS.saffronTint },
  { name: 'Muted ink on saffron tint', fg: COLORS.inkMuted, bg: COLORS.saffronTint },
  { name: 'Success text on surface', fg: COLORS.success, bg: COLORS.surface },
  { name: 'Success text on success tint', fg: COLORS.success, bg: COLORS.successTint },
  { name: 'White text on success button', fg: COLORS.surface, bg: COLORS.success },
  { name: 'Warning text on surface', fg: COLORS.warning, bg: COLORS.surface },
  { name: 'Warning text on canvas', fg: COLORS.warning, bg: COLORS.canvas },
  { name: 'Warning text on saffron/warning tint', fg: COLORS.warningOnTint, bg: COLORS.warningTint },
  { name: 'Danger text on surface', fg: COLORS.danger, bg: COLORS.surface },
  { name: 'Danger text on danger tint', fg: COLORS.danger, bg: COLORS.dangerTint },
  { name: 'White text on danger button', fg: COLORS.surface, bg: COLORS.danger },
]);

export function relativeLuminance(hex) {
  const clean = hex.replace('#', '');
  const [r, g, b] = clean.match(/.{2}/g).map((part) => {
    const c = parseInt(part, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(fgHex, bgHex) {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const [lighter, darker] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (lighter + 0.05) / (darker + 0.05);
}

export function evaluateContrastPairs(pairs = CONTRAST_PAIRS, minRatio = 4.5) {
  return pairs.map((pair) => {
    const ratio = Number(contrastRatio(pair.fg, pair.bg).toFixed(2));
    return { ...pair, ratio, passed: ratio >= minRatio };
  });
}
