import { describe, expect, test } from 'bun:test';

import {
  OBJECT_ZOOM_DOUBLE_TAP,
  OBJECT_ZOOM_MAX,
  OBJECT_ZOOM_MIN,
  clampObjectZoom,
  clampObjectZoomPan,
  isZoomableSceneObject,
  pinchedObjectZoom,
  toggledObjectZoom,
  wheeledObjectZoom,
  zoomTargetAt,
  type ZoomCandidate,
} from './object-zoom';

const candidate = (id: string, kind: string, left: number, top: number, size = 100): ZoomCandidate => ({
  id,
  kind,
  rect: { left, top, width: size, height: size },
});

describe('ce qui se zoome à la lecture', () => {
  test('un sticker et un média posés se zooment ; le texte, le lieu, le son et le dessin non', () => {
    expect(isZoomableSceneObject('sticker')).toBe(true);
    expect(isZoomableSceneObject('media')).toBe(true);
    for (const kind of ['text', 'place', 'audio', 'drawing', '']) expect(isZoomableSceneObject(kind)).toBe(false);
  });
});

describe('zoomTargetAt — quel objet le doigt désigne', () => {
  test('rend l’objet sous le doigt', () => {
    expect(zoomTargetAt([candidate('sk', 'sticker', 100, 100)], { x: 150, y: 150 })).toBe('sk');
  });

  test('hors de tout objet, rien', () => {
    expect(zoomTargetAt([candidate('sk', 'sticker', 100, 100)], { x: 20, y: 20 })).toBeNull();
  });

  test('deux objets superposés : le plus HAUT (le dernier peint) gagne', () => {
    const under = candidate('dessous', 'media', 0, 0, 300);
    const over = candidate('dessus', 'sticker', 100, 100);
    expect(zoomTargetAt([under, over], { x: 150, y: 150 })).toBe('dessus');
    expect(zoomTargetAt([under, over], { x: 20, y: 20 })).toBe('dessous');
  });

  test('un texte posé par-dessus un sticker ne le cache pas : le doigt atteint l’objet zoomable dessous', () => {
    const sticker = candidate('sk', 'sticker', 100, 100);
    const text = candidate('t', 'text', 0, 0, 400);
    expect(zoomTargetAt([sticker, text], { x: 150, y: 150 })).toBe('sk');
  });

  test('un objet sans surface (hors de sa fenêtre, pas encore mesuré) ne se désigne pas', () => {
    expect(zoomTargetAt([candidate('sk', 'sticker', 100, 100, 0)], { x: 100, y: 100 })).toBeNull();
  });

  test('le bord de l’objet compte', () => {
    expect(zoomTargetAt([candidate('sk', 'sticker', 100, 100)], { x: 100, y: 200 })).toBe('sk');
  });
});

describe('l’échelle de la loupe', () => {
  test('bornée entre 1 et 5, une valeur illisible revient à 1', () => {
    expect(OBJECT_ZOOM_MIN).toBe(1);
    expect(OBJECT_ZOOM_MAX).toBe(5);
    expect(clampObjectZoom(0.2)).toBe(1);
    expect(clampObjectZoom(9)).toBe(5);
    expect(clampObjectZoom(2)).toBe(2);
    expect(clampObjectZoom(Number.NaN)).toBe(1);
  });

  test('la molette vers le haut agrandit, vers le bas réduit, sans sortir des bornes', () => {
    expect(wheeledObjectZoom(1, -100)).toBeGreaterThan(1);
    expect(wheeledObjectZoom(2, 100)).toBeLessThan(2);
    expect(wheeledObjectZoom(1, 100)).toBe(1);
    expect(wheeledObjectZoom(5, -100)).toBe(5);
  });

  test('le pincement suit l’écart des doigts', () => {
    expect(pinchedObjectZoom({ startScale: 1, startDistance: 100, distance: 200 })).toBe(2);
    expect(pinchedObjectZoom({ startScale: 2, startDistance: 200, distance: 100 })).toBe(1);
    expect(pinchedObjectZoom({ startScale: 1, startDistance: 0, distance: 200 })).toBe(1);
  });

  test('le double toucher bascule entre 1 et 2,5', () => {
    expect(toggledObjectZoom(1)).toBe(OBJECT_ZOOM_DOUBLE_TAP);
    expect(toggledObjectZoom(3)).toBe(1);
  });

  test('le déplacement d’une image agrandie ne la sort jamais du cadre', () => {
    const box = { width: 200, height: 100 };
    expect(clampObjectZoomPan({ x: 500, y: -500 }, 2, box)).toEqual({ x: 100, y: -50 });
    expect(clampObjectZoomPan({ x: 30, y: 10 }, 2, box)).toEqual({ x: 30, y: 10 });
    expect(clampObjectZoomPan({ x: 30, y: 10 }, 1, box)).toEqual({ x: 0, y: 0 });
  });
});
