import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { AvatarBatteryBadge, BATTERY_LEVEL_MIN_WIDTH, BatteryGlyph } from './battery-glyph';

/**
 * LE GLYPHE BATTERIE (spec 2026-12-06 § 3) — le chiffre s'écrit DANS l'icône, sans « % » ; en charge, l'éclair
 * d'abord et le chiffre par-dessus ; trop petit pour se lire, le remplissage seul. Sur l'avatar : en haut à gauche.
 */

const glyph = (props: Partial<Parameters<typeof BatteryGlyph>[0]> = {}) =>
  renderToStaticMarkup(<BatteryGlyph level={64} tone="low" charging={false} width={30} showLevel {...props} />);

describe('le chiffre dans la batterie', () => {
  test('le niveau s’écrit dans l’icône, sans signe pour cent', () => {
    const html = glyph();
    expect(html).toContain('data-battery-level="64"');
    expect(html).toContain('data-drawn-glyph="64"');
    expect(html).not.toContain('<text');
    expect(html).not.toMatch(/data-drawn-glyph="[^"]*%/);
  });

  test('le chiffre reste dans le corps de la batterie, jamais à côté', () => {
    const x = (Number(/data-battery-level="64"[^>]*left:([\d.]+)%/.exec(glyph())?.[1]) * 24) / 100;
    expect(x).toBeGreaterThan(2.5);
    expect(x).toBeLessThan(18.5);
  });

  test('en charge : l’éclair se dessine d’abord, le chiffre par-dessus', () => {
    const html = glyph({ charging: true, tone: 'charging' });
    const bolt = html.indexOf('data-battery-bolt');
    const number = html.indexOf('data-battery-level');
    expect(bolt).toBeGreaterThan(-1);
    expect(number).toBeGreaterThan(bolt);
  });

  test('le chiffre porte un contour qui le détache du remplissage, et ne se mire pas en RTL', () => {
    const html = glyph();
    expect(html).toMatch(/data-battery-level="64"[^>]*paint-order:stroke/);
    expect(html).toMatch(/data-battery-level="64"[^>]*dir="ltr"/);
  });

  test('sous la largeur minimale, le remplissage seul', () => {
    const html = glyph({ width: BATTERY_LEVEL_MIN_WIDTH - 1 });
    expect(html).not.toContain('data-battery-level');
    expect(html).toContain('data-battery-fill');
  });

  test('sans demande du chiffre, l’icône reste muette (pastille, réglages)', () => {
    expect(glyph({ showLevel: false })).not.toContain('data-battery-level');
  });

  test('un téléphone présumé éteint ne dit aucun chiffre', () => {
    expect(glyph({ tone: 'off' })).not.toContain('data-battery-level');
  });
});

describe('la pastille batterie de l’avatar', () => {
  const badge = (size: number) => renderToStaticMarkup(<AvatarBatteryBadge badge={{ tone: 'low', level: 64, charging: false }} size={size} />);

  test('se pose EN HAUT À GAUCHE, côté début de ligne', () => {
    const html = badge(56);
    expect(html).toContain('inset-inline-start');
    expect(html).not.toContain('inset-inline-end');
    expect(html).toMatch(/top:-?\d/);
  });

  test('sur un avatar assez grand, le chiffre s’y lit', () => {
    expect(badge(56)).toContain('data-battery-level="64"');
  });

  test('sur un avatar de ligne, le remplissage seul', () => {
    const html = badge(44);
    expect(html).toContain('data-avatar-battery');
    expect(html).not.toContain('data-battery-level');
  });

  test('sous 36, elle couvrirait le visage : elle ne se pose pas (#22621)', () => {
    expect(badge(32)).toBe('');
  });
});
