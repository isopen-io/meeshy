import { describe, expect, test } from 'bun:test';

import { gaussianBlurPixels, retouchPixels, SKIN_RETOUCH_FRAGMENT, SKIN_SMOOTHING_DEFAULT, skinMaskGeometry, skinRetouchPlan, TEXTURE_KEPT, UNDER_EYE_SHARE, type SkinRetouchPlan, type SkinRetouchPlanInput } from './skin-retouch';

/**
 * TEINT NATUREL ET PEAU LISSÉE (#9212) — miroir web de `CallSkinRetouchTests`
 * (iOS, #9196) et de `CallSkinRetouchTest.kt` : la politique (quand), la
 * géométrie du masque (où) et le noyau de référence (comment), en pixels
 * y vers le BAS.
 */

const input = (patch: Partial<SkinRetouchPlanInput> = {}): SkinRetouchPlanInput => ({
  effect: 'smoothing',
  intensity: SKIN_SMOOTHING_DEFAULT,
  naturalComplexion: true,
  smoothingDegraded: false,
  exhausted: false,
  balanced: true,
  constrained: false,
  ...patch,
});

describe('le plan de la retouche', () => {
  test('sans effet, le Teint naturel seul', () => {
    const plan = skinRetouchPlan(input({ effect: 'none' }));
    expect(plan).toEqual({ tone: 1, smoothing: 0, texture: TEXTURE_KEPT, underEye: 0, usesFinePass: true });
  });

  test('Teint naturel coupé et aucun lissage : rien à faire', () => {
    expect(skinRetouchPlan(input({ effect: 'none', naturalComplexion: false }))).toBeNull();
  });

  test('Peau lissée porte le curseur et réinjecte 35 % de texture', () => {
    const plan = skinRetouchPlan(input({ intensity: 0.45 }));
    expect(plan?.tone).toBe(1);
    expect(plan?.smoothing).toBeCloseTo(0.45, 6);
    expect(plan?.texture).toBeCloseTo(0.35, 6);
    expect(plan?.underEye).toBeCloseTo(0.45 * UNDER_EYE_SHARE, 6);
  });

  test('un curseur au-delà de 1 est borné', () => {
    expect(skinRetouchPlan(input({ intensity: 3 }))?.smoothing).toBe(1);
  });

  test('un appareil qui se protège perd le Teint naturel et la passe fine', () => {
    expect(skinRetouchPlan(input({ effect: 'none', constrained: true }))).toBeNull();
    const plan = skinRetouchPlan(input({ constrained: true }));
    expect(plan?.tone).toBe(0);
    expect(plan?.smoothing).toBeCloseTo(SKIN_SMOOTHING_DEFAULT, 6);
    expect(plan?.usesFinePass).toBe(false);
  });

  test('un lissage dégradé tombe, le Teint naturel reste', () => {
    const plan = skinRetouchPlan(input({ smoothingDegraded: true }));
    expect(plan).toEqual({ tone: 1, smoothing: 0, texture: TEXTURE_KEPT, underEye: 0, usesFinePass: false });
  });

  test('une échelle épuisée coupe le Teint naturel', () => {
    expect(skinRetouchPlan(input({ effect: 'none', exhausted: true }))).toBeNull();
  });

  test('hors du palier équilibré, la passe fine est économisée', () => {
    expect(skinRetouchPlan(input({ balanced: false }))?.usesFinePass).toBe(false);
  });

  test('un effet stylisé remplace la retouche ; le Bébé lisse au moins à 0,4', () => {
    expect(skinRetouchPlan(input({ effect: 'toad' }))).toBeNull();
    expect(skinRetouchPlan(input({ effect: 'angel' }))).toBeNull();
    expect(skinRetouchPlan(input({ effect: 'baby', intensity: 0.1 }))?.smoothing).toBeCloseTo(0.4, 6);
  });
});

const FACE_BOX = { x: 78, y: 58, width: 100, height: 140 } as const;
const SIZE = 256;
const levelFace = (mouth?: { readonly x: number; readonly y: number }) => ({ bounds: FACE_BOX, leftEye: { x: 108, y: 111 }, rightEye: { x: 148, y: 111 }, ...(mouth === undefined ? {} : { mouth }) });

describe('la géométrie du masque', () => {
  test('les joues et le front sont de la peau ; les yeux, les sourcils, la bouche et le fond non', () => {
    const sut = skinMaskGeometry(levelFace());
    expect(sut.isSkin({ x: 98, y: 146 })).toBe(true);
    expect(sut.isSkin({ x: 128, y: 81 })).toBe(true);
    expect(sut.isSkin({ x: 108, y: 111 })).toBe(false);
    expect(sut.isSkin({ x: 148, y: 96 })).toBe(false);
    expect(sut.isSkin({ x: 128, y: 167 })).toBe(false);
    expect(sut.isSkin({ x: 20, y: 236 })).toBe(false);
  });

  test('la bouche détectée l’emporte sur l’estimation', () => {
    const sut = skinMaskGeometry(levelFace({ x: 140, y: 176 }));
    expect(sut.mouth.cx).toBe(140);
    expect(sut.mouth.cy).toBe(176);
    expect(sut.isSkin({ x: 140, y: 176 })).toBe(false);
  });

  test('les yeux donnés dans l’un ou l’autre ordre donnent le même masque', () => {
    const swapped = skinMaskGeometry({ bounds: FACE_BOX, leftEye: { x: 148, y: 111 }, rightEye: { x: 108, y: 111 } });
    const shape = ({ isSkin: _skin, region: _region, ...ellipses }: ReturnType<typeof skinMaskGeometry>) => ellipses;
    expect(shape(swapped)).toEqual(shape(skinMaskGeometry(levelFace())));
  });

  test('une inclinaison absurde est bornée à 45°', () => {
    const sut = skinMaskGeometry({ bounds: FACE_BOX, leftEye: { x: 120, y: 60 }, rightEye: { x: 121, y: 190 } });
    expect(Math.atan2(sut.rotation.sin, sut.rotation.cos)).toBeCloseTo(Math.PI / 4, 3);
  });

  test('des yeux manquants sont estimés dans le visage, la bouche sous eux', () => {
    const sut = skinMaskGeometry({ bounds: FACE_BOX });
    const inside = (p: { readonly cx: number; readonly cy: number }) => p.cx >= FACE_BOX.x && p.cx <= FACE_BOX.x + FACE_BOX.width && p.cy >= FACE_BOX.y && p.cy <= FACE_BOX.y + FACE_BOX.height;
    expect(inside(sut.leftEye)).toBe(true);
    expect(inside(sut.rightEye)).toBe(true);
    expect(inside(sut.mouth)).toBe(true);
    expect(sut.mouth.cy).toBeGreaterThan(sut.leftEye.cy);
  });

  test('la zone rendue couvre le visage et reste dans l’image', () => {
    const sut = skinMaskGeometry(levelFace());
    const region = sut.region(SIZE, SIZE);
    expect(region.y).toBeLessThanOrEqual(sut.face.cy - sut.face.ry * 0.99);
    expect(region.x).toBeGreaterThanOrEqual(0);
    const corner = skinMaskGeometry({ bounds: { x: -40, y: -40, width: 100, height: 140 } }).region(SIZE, SIZE);
    expect(corner.x).toBeGreaterThanOrEqual(0);
    expect(corner.y).toBeGreaterThanOrEqual(0);
    expect(corner.x + corner.width).toBeLessThanOrEqual(SIZE);
  });
});

type Rgb = readonly [number, number, number];

const LIGHT: Rgb = [0.85, 0.65, 0.55];
const DEEP: Rgb = [0.45, 0.3, 0.22];
const CHEEK = { x: 98, y: 146 } as const;
const GRAY_PATCH = { x: 140, y: 139, width: 22, height: 22 } as const;

/** Un visage de synthèse : fond gris, ovale de peau, une imperfection peu contrastée sur la joue gauche, une pastille grise (une branche de lunettes) sur la droite. */
function syntheticFace(skin: Rgb): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
  const cx = FACE_BOX.x + FACE_BOX.width / 2;
  const cy = FACE_BOX.y + FACE_BOX.height / 2;
  const color = (x: number, y: number): Rgb => {
    const px = x + 0.5;
    const py = y + 0.5;
    if (px >= GRAY_PATCH.x && px < GRAY_PATCH.x + GRAY_PATCH.width && py >= GRAY_PATCH.y && py < GRAY_PATCH.y + GRAY_PATCH.height) return [0.5, 0.5, 0.5];
    if ((px - CHEEK.x) ** 2 + (py - CHEEK.y) ** 2 <= 9) return [skin[0] - 0.06, skin[1] - 0.06, skin[2] - 0.05];
    const inFace = ((px - cx) / (FACE_BOX.width / 2 + 8)) ** 2 + ((py - cy) / (FACE_BOX.height / 2 + 8)) ** 2 <= 1;
    return inFace ? skin : [0.5, 0.5, 0.5];
  };
  Array.from({ length: SIZE * SIZE }, (_, index) => index).forEach((index) => {
    const [r, g, b] = color(index % SIZE, Math.floor(index / SIZE));
    pixels.set([Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), 255], index * 4);
  });
  return pixels;
}

const plan = (patch: Partial<SkinRetouchPlan> = {}): SkinRetouchPlan => ({ tone: 0, smoothing: 0, texture: TEXTURE_KEPT, underEye: (patch.smoothing ?? 0) * UNDER_EYE_SHARE, usesFinePass: true, ...patch });

const retouch = (original: Uint8ClampedArray, applied: SkinRetouchPlan): Uint8ClampedArray =>
  retouchPixels({ original, lowPass: gaussianBlurPixels(original, SIZE, SIZE, 3), finePass: gaussianBlurPixels(original, SIZE, SIZE, 0.8), width: SIZE, height: SIZE }, skinMaskGeometry(levelFace()), applied);

/** Luma et chroma (Y, Cb, Cr) moyennes d'un carré centré sur `point`, en 0…1. */
function ycc(pixels: Uint8ClampedArray, point: { readonly x: number; readonly y: number }, radius = 0): { readonly y: number; readonly cb: number; readonly cr: number } {
  const offsets = Array.from({ length: radius * 2 + 1 }, (_, i) => i - radius);
  const samples = offsets.flatMap((dy) => offsets.map((dx) => ((Math.floor(point.y) + dy) * SIZE + Math.floor(point.x) + dx) * 4));
  const channel = (shift: number) => samples.reduce((sum, at) => sum + (pixels[at + shift] ?? 0) / 255, 0) / samples.length;
  const [r, g, b] = [channel(0), channel(1), channel(2)];
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return { y, cb: (b - y) * 0.564, cr: (r - y) * 0.713 };
}

const blemishContrast = (pixels: Uint8ClampedArray) => ycc(pixels, { x: CHEEK.x - 10, y: CHEEK.y }, 1).y - ycc(pixels, CHEEK).y;

describe('le noyau de référence', () => {
  test('un plan à zéro est l’identité', () => {
    const image = syntheticFace(LIGHT);
    const after = retouch(image, plan());
    const delta = Array.from(image).reduce((max, value, index) => Math.max(max, Math.abs(value - (after[index] ?? 0))), 0);
    expect(delta).toBeLessThanOrEqual(1);
  });

  test('Peau lissée estompe l’imperfection sur peau claire ET sur peau foncée', () => {
    [LIGHT, DEEP].forEach((skin) => {
      const image = syntheticFace(skin);
      const before = blemishContrast(image);
      expect(before).toBeGreaterThan(0.03);
      expect(blemishContrast(retouch(image, plan({ smoothing: 1 })))).toBeLessThan(before * 0.75);
    });
  });

  test('Teint naturel illumine sans éclaircir : relevé plafonné, teinte conservée', () => {
    [LIGHT, DEEP].forEach((skin) => {
      const image = syntheticFace(skin);
      const spot = { x: 128, y: 81 };
      const before = ycc(image, spot, 2);
      const after = ycc(retouch(image, plan({ tone: 1 })), spot, 2);
      expect(after.y).toBeGreaterThanOrEqual(before.y - 0.002);
      expect(after.y - before.y).toBeLessThanOrEqual(0.045);
      expect(Math.abs(after.cb - before.cb)).toBeLessThan(0.01);
      expect(Math.abs(after.cr - before.cr)).toBeLessThan(0.01);
    });
  });

  test('le masque YCbCr laisse intacts ce qui n’est pas de la peau et le fond', () => {
    const image = syntheticFace(LIGHT);
    const after = retouch(image, plan({ tone: 1, smoothing: 1 }));
    [{ x: GRAY_PATCH.x + 11, y: GRAY_PATCH.y + 11 }, { x: 10, y: 10 }, { x: 240, y: 240 }].forEach((point) => expect(Math.abs(ycc(after, point).y - ycc(image, point).y)).toBeLessThanOrEqual(2 / 255));
  });
});

describe('la passe du GPU', () => {
  test('porte la même loi que le noyau de référence', () => {
    ['0.299, 0.587, 0.114', '0.564', '0.713', 'vec2(-0.085, 0.095)', 'vec2(0.115, 0.095)', 'smoothstep(0.78, 1.0', '0.45 * tone', '0.04', '0.55 * smoothing', '0.035'].forEach((term) => expect(SKIN_RETOUCH_FRAGMENT).toContain(term));
  });
});
