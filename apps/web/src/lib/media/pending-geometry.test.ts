import { describe, expect, test } from 'bun:test';

import {
  forgetGeometry,
  geometryOf,
  rememberGeometry,
  reportImageGeometry,
  reportVideoGeometry,
  type ImageSketch,
} from './pending-geometry';

/**
 * LA FORME D'UNE PIÈCE EN ATTENTE (#25136) — la tuile du plateau décode DÉJÀ
 * l'image et lit DÉJÀ les métadonnées de la vidéo pour s'afficher : ce que le
 * navigateur y sait (cotes, ThumbHash) est reporté, jamais re-décodé.
 */
const picture = (naturalWidth: number, naturalHeight: number) => ({ naturalWidth, naturalHeight }) as HTMLImageElement;
const film = (videoWidth: number, videoHeight: number) => ({ videoWidth, videoHeight }) as HTMLVideoElement;

const flatSketch = (width: number, height: number): ImageSketch => ({ width, height, rgba: new Uint8Array(width * height * 4).fill(200) });

describe('reportImageGeometry', () => {
  test('retient les cotes naturelles ET un ThumbHash base64 de l’esquisse', () => {
    reportImageGeometry('pending-g1', picture(1200, 800), () => flatSketch(100, 67));
    const known = geometryOf('pending-g1');
    expect(known?.width).toBe(1200);
    expect(known?.height).toBe(800);
    expect(known?.thumbHash).toMatch(/^[A-Za-z0-9+/]+=*$/u);
  });

  test('sans canevas (esquisse nulle) : les cotes sont gardées, aucun ThumbHash inventé', () => {
    reportImageGeometry('pending-g2', picture(640, 480), () => null);
    expect(geometryOf('pending-g2')).toEqual({ width: 640, height: 480 });
  });

  test('une image non décodée (cotes 0) ne retient RIEN — le repli reste celui du rendu', () => {
    reportImageGeometry('pending-g3', picture(0, 0), () => flatSketch(100, 100));
    expect(geometryOf('pending-g3')).toBeUndefined();
  });

  test('une esquisse qui lève ne perd pas les cotes', () => {
    reportImageGeometry('pending-g4', picture(300, 600), () => {
      throw new Error('canvas tainted');
    });
    expect(geometryOf('pending-g4')).toEqual({ width: 300, height: 600 });
  });
});

describe('reportVideoGeometry', () => {
  test('retient les cotes de la vidéo, sans ThumbHash', () => {
    reportVideoGeometry('pending-g5', film(1920, 1080));
    expect(geometryOf('pending-g5')).toEqual({ width: 1920, height: 1080 });
  });

  test('métadonnées absentes (0×0) ⇒ rien', () => {
    reportVideoGeometry('pending-g6', film(0, 0));
    expect(geometryOf('pending-g6')).toBeUndefined();
  });
});

describe('forgetGeometry', () => {
  test('oublie la forme d’une pièce, idempotent', () => {
    rememberGeometry('pending-g7', { width: 10, height: 20 });
    forgetGeometry('pending-g7');
    forgetGeometry('pending-g7');
    expect(geometryOf('pending-g7')).toBeUndefined();
  });
});
