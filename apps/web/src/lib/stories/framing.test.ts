import { describe, expect, test } from 'bun:test';

import type { CSSProperties } from 'react';

import {
  READER_BOTTOM_INSET,
  READER_CARD_CORNER_RADIUS,
  READER_HEADER_INSET,
  READER_SIDE_INSET,
  readerCardFraming,
  type ReaderCardFraming,
} from './framing';

/**
 * `readerCardFraming` (#6899) — `StoryCanvasFraming.resolve`
 * (`StoryCanvasFraming.swift:180-275`) appliqué au lecteur avec les cotes de
 * `readerCanvasFraming` (`StoryViewerView+Canvas.swift:1183-1201`). La scène
 * garde ses bornes INTRINSÈQUES 9:16 (l'ajustement du viewport entier) ; la
 * carte n'est qu'une ÉCHELLE et un DÉCALAGE — c'est ce qui laisse l'appui long
 * passer en plein bord sans re-mesurer la scène (son verdict est calculé dans
 * les bornes intrinsèques, qui ne bougent pas).
 */

const IPHONE = { width: 390, height: 844 };

describe('les cotes du lecteur iOS', () => {
  test('en-tête 72 (sous la zone sûre), bas 64, côtés 8, coins 22', () => {
    expect([READER_HEADER_INSET, READER_BOTTOM_INSET, READER_SIDE_INSET, READER_CARD_CORNER_RADIUS]).toEqual([72, 64, 8, 22]);
  });
});

describe('readerCardFraming — la carte au repos', () => {
  test('la scène intrinsèque est l’ajustement 9:16 du viewport, centré', () => {
    const framing = readerCardFraming({ viewport: IPHONE, safeTop: 0, presentation: 'carded' });
    expect(framing.canvas.width).toBeCloseTo(390, 5);
    expect(framing.canvas.height).toBeCloseTo(390 / (9 / 16), 5);
    expect(framing.canvas.x).toBeCloseTo(0, 5);
    expect(framing.canvas.y).toBeCloseTo((844 - 390 / (9 / 16)) / 2, 5);
  });

  test('la carte tient dans la région [72 … 844−64] × [8 … 390−8], centrée dans cette région', () => {
    const framing = readerCardFraming({ viewport: IPHONE, safeTop: 0, presentation: 'carded' });
    const regionHeight = 844 - 64 - 72;
    const regionWidth = 390 - 16;
    const cardHeight = framing.canvas.height * framing.scale;
    const cardWidth = framing.canvas.width * framing.scale;
    expect(cardHeight).toBeLessThanOrEqual(regionHeight + 1e-6);
    expect(cardWidth).toBeLessThanOrEqual(regionWidth + 1e-6);
    const cardCenterY = 844 / 2 + framing.offsetY;
    expect(cardCenterY).toBeCloseTo(72 + regionHeight / 2, 5);
  });

  test('la zone sûre haute s’AJOUTE à l’en-tête (`topInset + 72`)', () => {
    const sansZone = readerCardFraming({ viewport: IPHONE, safeTop: 0, presentation: 'carded' });
    const avecZone = readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'carded' });
    expect(avecZone.scale).toBeLessThan(sansZone.scale);
    const regionHeight = 844 - 64 - (47 + 72);
    expect(844 / 2 + avecZone.offsetY).toBeCloseTo(47 + 72 + regionHeight / 2, 5);
  });

  test('coins de 22 À L’ÉCRAN : le rayon du calque non mis à l’échelle est compensé', () => {
    const framing = readerCardFraming({ viewport: IPHONE, safeTop: 0, presentation: 'carded' });
    expect(framing.cornerRadius * framing.scale).toBeCloseTo(22, 5);
  });

  test('jamais d’agrandissement au-delà des bornes intrinsèques', () => {
    const framing = readerCardFraming({ viewport: { width: 2000, height: 900 }, safeTop: 0, presentation: 'carded' });
    expect(framing.scale).toBeLessThanOrEqual(1);
  });
});

describe('readerCardFraming — l’appui long (chrome masqué) passe en plein bord', () => {
  test('`free` ⇒ identité : échelle 1, aucun décalage, coins droits', () => {
    const framing = readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'free' });
    expect({ scale: framing.scale, offsetY: framing.offsetY, cornerRadius: framing.cornerRadius }).toEqual({ scale: 1, offsetY: 0, cornerRadius: 0 });
  });

  test('les bornes intrinsèques NE BOUGENT PAS entre carte et plein bord', () => {
    const carded = readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'carded' });
    const free = readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'free' });
    expect(free.canvas).toEqual(carded.canvas);
  });

  test('un viewport non mesuré (0×0) ⇒ identité sur une scène vide, jamais `NaN`', () => {
    const framing = readerCardFraming({ viewport: { width: 0, height: 0 }, safeTop: 0, presentation: 'carded' });
    expect(framing).toEqual({ canvas: { x: 0, y: 0, width: 0, height: 0 }, scale: 1, offsetY: 0, cornerRadius: 0 });
  });
});

/* Directive porteur du 2026-12-05 (#21966) : la scène 9:16 reste AJUSTÉE au
   viewport, entière, au repos comme en plein écran — jamais agrandie en
   couverture. Témoin de GARDE : la loi tenait déjà, il interdit son retrait. */
describe('readerCardFraming — la scène est ajustée, jamais en couverture', () => {
  const viewports = [IPHONE, { width: 320, height: 568 }, { width: 1440, height: 900 }, { width: 820, height: 1180 }, { width: 900, height: 400 }];

  for (const viewport of viewports) {
    for (const presentation of ['carded', 'free'] as const) {
      test(`${viewport.width}×${viewport.height} ${presentation} : 9:16 entière dans le viewport`, () => {
        const framing = readerCardFraming({ viewport, safeTop: 0, presentation });
        const width = framing.canvas.width * framing.scale;
        const height = framing.canvas.height * framing.scale;
        expect(framing.canvas.width / framing.canvas.height).toBeCloseTo(9 / 16, 5);
        expect(framing.canvas.width).toBeLessThanOrEqual(viewport.width + 1e-6);
        expect(framing.canvas.height).toBeLessThanOrEqual(viewport.height + 1e-6);
        expect(framing.scale).toBeLessThanOrEqual(1);
        const centerX = framing.canvas.x + framing.canvas.width / 2;
        const centerY = framing.canvas.y + framing.canvas.height / 2 + framing.offsetY;
        expect(centerX - width / 2).toBeGreaterThanOrEqual(-1e-6);
        expect(centerX + width / 2).toBeLessThanOrEqual(viewport.width + 1e-6);
        expect(centerY - height / 2).toBeGreaterThanOrEqual(-1e-6);
        expect(centerY + height / 2).toBeLessThanOrEqual(viewport.height + 1e-6);
      });
    }
  }

  test('en plein écran, un des deux côtés touche le bord — le plus grand 9:16 qui tient', () => {
    for (const viewport of viewports) {
      const { canvas } = readerCardFraming({ viewport, safeTop: 0, presentation: 'free' });
      const touches = Math.abs(canvas.width - viewport.width) < 1e-6 || Math.abs(canvas.height - viewport.height) < 1e-6;
      expect(touches).toBe(true);
    }
  });
});

/**
 * `readerCardBoxStyle` (#6926) — LE SITE UNIQUE de la boîte du plateau.
 * La scène v3 (`[data-story-scene-box]`) et le chemin v1
 * (`[data-story-media-box]`) doivent poser EXACTEMENT les mêmes champs :
 * position, bornes intrinsèques, échelle/décalage, origine, transition,
 * rayon compensé et masquage. Si chaque chemin recopie sa géométrie, ils
 * divergent au premier ajustement ; le helper rend la divergence impossible.
 */
describe('readerCardBoxStyle — la boîte partagée du plateau', () => {
  /* Chargé dynamiquement : tant que le helper n’existe pas, ces témoins
     échouent sur SON absence, et les témoins de `readerCardFraming` ci-dessus
     restent verts au lieu de mourir avec le chargement du fichier. */
  async function loadReaderCardBoxStyle(): Promise<(framing: ReaderCardFraming) => CSSProperties> {
    const module = await import('./framing');
    const candidate = (module as unknown as { readonly readerCardBoxStyle?: unknown }).readerCardBoxStyle;
    expect(typeof candidate).toBe('function');
    return candidate as (framing: ReaderCardFraming) => CSSProperties;
  }

  test('carded (390×844, safeTop 47) : les bornes intrinsèques 9:16, l’échelle et le décalage de la carte', async () => {
    const framing = readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'carded' });
    const style = (await loadReaderCardBoxStyle())(framing);

    expect(style.position).toBe('absolute');
    expect(style.left as number).toBeCloseTo(0, 5);
    expect(style.top as number).toBeCloseTo((844 - 390 / (9 / 16)) / 2, 5);
    expect(style.width as number).toBeCloseTo(390, 5);
    expect(style.height as number).toBeCloseTo(390 / (9 / 16), 5);
    expect(style.transform).toBe(`translateY(${framing.offsetY}px) scale(${framing.scale})`);
    expect(style.transformOrigin).toBe('center');
    expect(style.transition).toBe('transform 180ms ease, border-radius 180ms ease');
    expect(style.overflow).toBe('hidden');
    // L’échelle tient dans la région [47+72 … 844−64] × [8 … 390−8] :
    // elle est strictement inférieure à 1 et le décalage recentre la carte.
    expect(framing.scale).toBeLessThan(1);
    expect(framing.offsetY).toBeCloseTo(27.5, 5);
    expect(style.borderRadius as number).toBeCloseTo(framing.cornerRadius, 5);
    expect((style.borderRadius as number) * framing.scale).toBeCloseTo(READER_CARD_CORNER_RADIUS, 5);
  });

  test('free (appui long / plein écran) : identité sur les mêmes bornes, coins droits', async () => {
    const carded = readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'carded' });
    const free = readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'free' });
    const style = (await loadReaderCardBoxStyle())(free);

    expect(style.position).toBe('absolute');
    expect(style.left as number).toBeCloseTo(carded.canvas.x, 5);
    expect(style.top as number).toBeCloseTo(carded.canvas.y, 5);
    expect(style.width as number).toBeCloseTo(carded.canvas.width, 5);
    expect(style.height as number).toBeCloseTo(carded.canvas.height, 5);
    expect(style.transform).toBe('translateY(0px) scale(1)');
    expect(style.transformOrigin).toBe('center');
    expect(style.transition).toBe('transform 180ms ease, border-radius 180ms ease');
    expect(style.borderRadius).toBe(0);
    expect(style.overflow).toBe('hidden');
  });

  test('carded et free ne diffèrent que par l’échelle, le décalage et les coins — jamais par les bornes', async () => {
    const readerCardBoxStyle = await loadReaderCardBoxStyle();
    const cardedStyle = readerCardBoxStyle(readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'carded' }));
    const freeStyle = readerCardBoxStyle(readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'free' }));
    expect({ left: cardedStyle.left, top: cardedStyle.top, width: cardedStyle.width, height: cardedStyle.height }).toEqual({
      left: freeStyle.left,
      top: freeStyle.top,
      width: freeStyle.width,
      height: freeStyle.height,
    });
    expect(cardedStyle.transform).not.toBe(freeStyle.transform);
    expect(cardedStyle.borderRadius).not.toBe(freeStyle.borderRadius);
  });

  test('un viewport non mesuré (0×0) ⇒ identité sans `NaN`, comme le v3', async () => {
    const style = (await loadReaderCardBoxStyle())(readerCardFraming({ viewport: { width: 0, height: 0 }, safeTop: 0, presentation: 'carded' }));
    expect(style).toEqual({
      position: 'absolute',
      left: 0,
      top: 0,
      width: 0,
      height: 0,
      transform: 'translateY(0px) scale(1)',
      transformOrigin: 'center',
      transition: 'transform 180ms ease, border-radius 180ms ease',
      borderRadius: 0,
      overflow: 'hidden',
    });
    for (const value of [style.left, style.top, style.width, style.height, style.borderRadius]) {
      expect(Number.isFinite(value as number)).toBe(true);
    }
  });
});
