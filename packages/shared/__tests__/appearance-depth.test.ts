import { describe, expect, it } from 'vitest';
import { APPEARANCE_LIMITS, depthLayersByDistance, parseAppearanceDesign, parseAppearancePackContract, type AppearanceDesign } from '../types/appearance-design';
import { designToSvg } from '../utils/appearance-svg';

const stroke = (opacity = 0.08, d = 'M0 0L10 10') => ({ d, role: 'ink', opacity, width: 1 });
const layer = (drift: number, over: Record<string, unknown> = {}) => ({ width: 40, height: 40, scale: 2, rotation: 0, paths: [stroke()], drift, ...over });
const backdrop = { angle: 160, stops: [{ role: 'base', at: 0 }, { role: 'soft', at: 1 }], blobs: [{ x: 0.2, y: 0.1, r: 0.6, role: 'accent', opacity: 0.1 }] };
const palettes = { light: { base: '#F7F7FB', ink: '#1E1B4B', soft: '#E4E4F0' }, dark: { base: '#0F0E1A', ink: '#C7C5F0', soft: '#1B1A2E' } };
const pattern = (depth?: unknown) => ({ key: 'motif', style: 'pattern', palettes, tile: { width: 24, height: 24, scale: 1, rotation: 0, paths: [stroke()] }, fit: 'fill', ...(depth === undefined ? {} : { depth }) });
const gradient = (depth?: unknown) => ({ key: 'aplat', style: 'gradient', palettes, gradient: backdrop, fit: 'fill', ...(depth === undefined ? {} : { depth }) });

describe('la profondeur d’un fond (#25915, #24376)', () => {
  it('un fond sans profondeur reste lisible : le bloc est facultatif', () => {
    expect(parseAppearanceDesign(pattern())?.depth).toBeUndefined();
  });

  it('porte un dégradé de fond et jusqu’à deux couches, chacune avec sa dérive', () => {
    const design = parseAppearanceDesign(pattern({ backdrop, layers: [layer(0.08), layer(0.15)] }));
    expect(design?.depth?.layers.map((each) => each.drift)).toEqual([0.08, 0.15]);
    expect(design?.depth?.backdrop?.angle).toBe(160);
  });

  it('refuse une troisième couche, une dérive hors [0 ; 0,5] et une couche trop encrée pour un fond', () => {
    expect(parseAppearanceDesign(pattern({ layers: [layer(0.05), layer(0.1), layer(0.15)] }))).toBeNull();
    expect(parseAppearanceDesign(pattern({ layers: [layer(0.6)] }))).toBeNull();
    expect(parseAppearanceDesign(pattern({ layers: [layer(-0.1)] }))).toBeNull();
    expect(parseAppearanceDesign(pattern({ layers: [layer(0.1, { paths: [stroke(0.2)] })] }))).toBeNull();
  });

  it('une couche trop encrée pour un fond reste lisible pour une bannière, comme une tuile', () => {
    expect(parseAppearanceDesign(pattern({ layers: [layer(0.1, { paths: [stroke(0.2)] })] }), 'banner')).not.toBeNull();
  });

  it('les couches ont leur propre budget de chemins, distinct de celui de la tuile', () => {
    const long = 'M0 0' + 'L1 1'.repeat(990);
    const filled = { width: 40, height: 40, scale: 2, rotation: 0, drift: 0.1, paths: Array.from({ length: 6 }, () => stroke(0.08, long)) };
    expect(parseAppearanceDesign(pattern({ layers: [filled] }))).not.toBeNull();
    const over = { ...filled, paths: Array.from({ length: 7 }, () => stroke(0.08, long)) };
    expect(7 * long.length).toBeGreaterThan(APPEARANCE_LIMITS.maxDepthPathLength);
    expect(parseAppearanceDesign(pattern({ layers: [over] }))).toBeNull();
  });

  it('un dégradé ne se pose pas sous un fond qui EST un dégradé : une seule source', () => {
    expect(parseAppearanceDesign(gradient({ backdrop, layers: [] }))).toBeNull();
    expect(parseAppearanceDesign(gradient({ layers: [layer(0.1)] }))).not.toBeNull();
  });

  it('les couches se lisent de la plus lointaine à la plus proche, quel que soit l’ordre écrit', () => {
    const design = parseAppearanceDesign(pattern({ layers: [layer(0.15), layer(0.05)] }))!;
    expect(depthLayersByDistance(design).map((each) => each.drift)).toEqual([0.05, 0.15]);
  });

  it('un contrat de pack qui porte la profondeur passe, et un client qui l’ignore lit la même tuile', () => {
    const raw = pattern({ backdrop, layers: [layer(0.1)] });
    expect(parseAppearancePackContract({ domain: 'wallpaper', designs: [raw] })?.designs[0]?.depth?.layers).toHaveLength(1);
    const { depth: _ignored, ...legacy } = raw;
    expect(parseAppearanceDesign(legacy)?.tile).toEqual(parseAppearanceDesign(raw)?.tile);
  });
});

describe('le rendu de référence peint la profondeur (#25915)', () => {
  const svg = (design: AppearanceDesign) => designToSvg({ design, scheme: 'light', accent: '#6366F1', width: 390, height: 844 });

  it('le dégradé remplace l’aplat, puis les couches de la plus lente à la plus rapide, puis la tuile', () => {
    const out = svg(parseAppearanceDesign(pattern({ backdrop, layers: [layer(0.15, { width: 30 }), layer(0.05, { width: 50 })] }))!);
    expect(out).not.toContain('<rect width="390" height="844" fill="#F7F7FB"/>');
    expect(out).toContain('<linearGradient');
    const order = [...out.matchAll(/<pattern id="[^"]*" patternUnits="userSpaceOnUse" width="([\d.]+)"/g)].map((match) => match[1]);
    expect(order).toEqual(['100', '60', '24']);
  });

  it('sans profondeur, le rendu ne change pas', () => {
    const out = svg(parseAppearanceDesign(pattern())!);
    expect(out).toContain('<rect width="390" height="844" fill="#F7F7FB"/>');
    expect([...out.matchAll(/<pattern /g)]).toHaveLength(1);
  });

  it('un fond dégradé garde son dégradé et reçoit ses couches par-dessus', () => {
    const out = svg(parseAppearanceDesign(gradient({ layers: [layer(0.1)] }))!);
    expect([...out.matchAll(/<pattern /g)]).toHaveLength(1);
    expect(out.indexOf('<linearGradient')).toBeLessThan(out.indexOf('<pattern '));
  });
});
