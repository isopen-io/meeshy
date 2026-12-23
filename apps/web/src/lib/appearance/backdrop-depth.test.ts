import { describe, expect, test } from 'bun:test';
import { parseAppearanceDesign, type AppearanceDesign } from '@meeshy/shared/types/appearance-design';
import type { ConversationAppearance } from '@meeshy/shared/types/conversation-appearance';
import { designToSvg } from '@meeshy/shared/utils/appearance-svg';

import { backdropViewOf, designStyle, TILE_DRIFT, type BackdropView } from './backdrop-view';

const palettes = { light: { base: '#F7F7FB', ink: '#1E1B4B', soft: '#E4E4F0' }, dark: { base: '#0F0E1A', ink: '#C7C5F0', soft: '#1B1A2E' } };
const stroke = (d: string, role = 'ink') => ({ d, role, opacity: 0.08, width: 1 });
const layer = (drift: number, over: Record<string, unknown> = {}) => ({ width: 40, height: 40, scale: 2, rotation: 0, paths: [stroke(`M0 0L${drift * 100} 9`)], drift, ...over });
const backdrop = { angle: 160, stops: [{ role: 'base', at: 0 }, { role: 'soft', at: 1 }], blobs: [{ x: 0.2, y: 0.1, r: 0.6, role: 'accent', opacity: 0.1 }] };
const tile = { width: 24, height: 30, scale: 1.5, rotation: 0, paths: [stroke('M1 1L7 7')] };
const scene = { viewBox: [0, 0, 100, 200], anchor: 'bottom-end', paths: [stroke('M5 5L50 90')] };

let made = 0;
const parsed = (raw: Record<string, unknown>): AppearanceDesign => {
  made += 1;
  const design = parseAppearanceDesign({ key: `profond-${made}`, palettes, fit: 'fill', ...raw });
  if (design === null) throw new Error('fixture refusée par le contrat');
  return design;
};
const pattern = (depth?: unknown) => parsed({ style: 'pattern', tile, ...(depth === undefined ? {} : { depth }) });

const appearance: ConversationAppearance = { v: 1, background: { kind: 'design', pack: 'essentiels', design: 'profond' }, accent: null, animate: true };
const view = (design: AppearanceDesign, accent = '#6366F1'): Extract<BackdropView, { kind: 'design' }> => {
  const out = backdropViewOf({ appearance, scheme: 'dark', accent, design, photoSrc: undefined });
  if (out.kind !== 'design') throw new Error('attendu un dessin');
  return out;
};
const svgOf = (image: string | undefined): string => decodeURIComponent(/^url\("data:image\/svg\+xml;utf8,(.*)"\)$/.exec(image ?? '')?.[1] ?? '');

describe('la profondeur d’un fond, au web (#25916)', () => {
  test('un fond sans profondeur peint exactement comme avant : une couche, sa tuile, sa dérive à ×0,25', () => {
    const plain = view(pattern());
    expect(Object.keys(plain).sort()).toEqual(['driftPeriod', 'flipInRtl', 'kind', 'style']);
    expect(plain.driftPeriod).toBe(30 * 1.5);
    expect(plain.style.backgroundRepeat).toBe('repeat');
    expect(TILE_DRIFT).toBe(0.25);
  });

  test('le dégradé de profondeur remplace l’aplat, puis les couches de la plus lente à la plus rapide, puis la tuile', () => {
    const deep = view(pattern({ backdrop, layers: [layer(0.15, { width: 30 }), layer(0.05, { width: 50 })] }));
    expect(deep.driftPeriod).toBeUndefined();
    expect(deep.style.backgroundColor).toBe('#0F0E1A');
    expect(deep.style.backgroundSize).toBe('cover');
    expect(svgOf(deep.style.backgroundImage)).toContain('<linearGradient');
    expect(deep.layers?.map((each) => each.style.backgroundSize)).toEqual(['100px 80px', '60px 80px', `${24 * 1.5}px ${30 * 1.5}px`]);
    expect(deep.layers?.map((each) => each.drift)).toEqual([
      { period: 80, factor: 0.05 },
      { period: 80, factor: 0.15 },
      { period: 30 * 1.5, factor: TILE_DRIFT },
    ]);
  });

  test('chaque couche est transparente et ne porte que ses propres traits : le fond qu’elle couvre reste visible', () => {
    const deep = view(pattern({ backdrop, layers: [layer(0.05)] }));
    const [far, shape] = (deep.layers ?? []).map((each) => svgOf(each.style.backgroundImage));
    expect(far).toContain('M0 0L5 9');
    expect(far).not.toContain('M1 1L7 7');
    expect(shape).toContain('M1 1L7 7');
    [far, shape].forEach((svg) => {
      expect(svg).not.toContain('#0F0E1A');
      expect(svg).toContain('fill="none"');
    });
  });

  test('sans dégradé de profondeur, le fond sous les couches reste l’aplat de la palette', () => {
    const deep = view(pattern({ layers: [layer(0.1)] }));
    expect(deep.style).toEqual({ backgroundColor: '#0F0E1A' });
    expect(deep.layers).toHaveLength(2);
  });

  test('une couche tournée ou sans dérive reste fixe ; une couche droite dérive', () => {
    const deep = view(pattern({ layers: [layer(0.2, { rotation: 30 }), layer(0)] }));
    const [still, turned] = deep.layers ?? [];
    expect(still?.drift).toBeUndefined();
    expect(turned?.drift).toBeUndefined();
    expect(turned?.style.backgroundSize).toBe('cover');
    expect(svgOf(turned?.style.backgroundImage)).toContain('patternTransform="rotate(30)"');
  });

  test('un fond dégradé reste le fond, et ses couches se posent dessus', () => {
    const gradient = parsed({ style: 'gradient', gradient: backdrop, depth: { layers: [layer(0.1)] } });
    const deep = view(gradient);
    expect(svgOf(deep.style.backgroundImage)).toContain('<linearGradient');
    expect(svgOf(deep.style.backgroundImage)).not.toContain('<pattern');
    expect(deep.layers).toHaveLength(1);
    expect(deep.layers?.[0]?.drift).toEqual({ period: 80, factor: 0.1 });
  });

  test('une scène se pose au-dessus de ses couches, fixe, ancrée, et se retourne en RTL', () => {
    const illustrated = parsed({ style: 'illustration', scene, depth: { backdrop, layers: [layer(0.1)] } });
    const deep = view(illustrated);
    expect(deep.flipInRtl).toBe(true);
    const shape = deep.layers?.at(-1);
    expect(shape?.drift).toBeUndefined();
    expect(shape?.style.backgroundPosition).toBe('right bottom');
    expect(svgOf(shape?.style.backgroundImage)).toContain('M5 5L50 90');
    expect(svgOf(shape?.style.backgroundImage)).not.toContain('#0F0E1A');
  });

  test('un trait peint de la couleur du fond ne peut pas devenir transparent : le rendu de référence entier, fixe', () => {
    const erasing = pattern({ backdrop, layers: [layer(0.1, { paths: [stroke('M0 0L3 3', 'base')] })] });
    const deep = view(erasing);
    expect(deep.layers).toBeUndefined();
    expect(deep.driftPeriod).toBeUndefined();
    expect(svgOf(deep.style.backgroundImage)).toBe(designToSvg({ design: erasing, scheme: 'dark', accent: '#6366F1', width: 360, height: 760 }));
  });

  test('une vignette empile la profondeur sur un seul élément : forme, couches proches puis lointaines, dégradé', () => {
    const design = pattern({ backdrop, layers: [layer(0.15, { width: 30 }), layer(0.05, { width: 50 })] });
    const style = designStyle({ pack: 'essentiels', design, scheme: 'dark', accent: '#6366F1' });
    const images = style.backgroundImage?.split(/,\s*(?=url\()/) ?? [];
    expect(images).toHaveLength(4);
    expect(svgOf(images[0])).toContain('M1 1L7 7');
    expect(svgOf(images[3])).toContain('<linearGradient');
    expect(style.backgroundSize).toBe(`${24 * 1.5}px ${30 * 1.5}px, 60px 80px, 100px 80px, cover`);
    expect(style.backgroundRepeat).toBe('repeat, repeat, repeat, no-repeat');
    expect(style.backgroundColor).toBe('#0F0E1A');
  });

  test('l’accent entre dans chaque couche : un autre accent, d’autres couches', () => {
    const design = pattern({ layers: [layer(0.1, { paths: [stroke('M0 0L2 2', 'accent')] })] });
    expect(view(design, '#6366F1').layers?.[0]?.style.backgroundImage).not.toBe(view(design, '#E0604E').layers?.[0]?.style.backgroundImage);
  });
});
