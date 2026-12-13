import { describe, expect, it } from 'vitest';
import { COLOR_SCHEMES } from '../../frontend/src/styles/themes';

// WCAG contrast: body-size text needs 4.5:1. Guards every colour scheme against unreadable text.
const lum = (hex: string) => {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const ACCENTS = ['cyan', 'orange', 'red', 'green', 'purple', 'yellow'];

describe.each(COLOR_SCHEMES.map((s) => [s.id, s] as const))('%s', (_id, scheme) => {
  for (const mode of ['light', 'dark'] as const) {
    const v = scheme[mode] as Record<string, string>;

    it(`${mode}: accent text is readable on cards, page background and its own badge`, () => {
      for (const c of ACCENTS) {
        const t = v[`--icon-${c}-text`];
        for (const bg of [v['--bg-card'], v['--bg-main'], v[`--icon-${c}-bg`]]) {
          expect(ratio(t, bg), `${c} ${t} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it(`${mode}: text on a solid accent button is readable`, () => {
      for (const c of ACCENTS) {
        expect(ratio(v[`--icon-${c}-text`], v[`--icon-${c}-on-text`]), c).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it('dark: primary, secondary and tertiary text are readable on cards and the page background', () => {
    const v = scheme.dark as Record<string, string>;
    for (const t of ['--text-primary', '--text-secondary', '--text-tertiary']) {
      for (const bg of ['--bg-card', '--bg-main']) expect(ratio(v[t], v[bg]), `${t} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
