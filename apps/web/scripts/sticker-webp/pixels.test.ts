import { describe, expect, test } from 'bun:test';

import { imageDistance, inkOf, pixelGap, restReference, sameImages } from './pixels';

const SIZE = 8;
type Pixel = readonly [number, number, number, number];
const TRANSPARENT: Pixel = [0, 0, 0, 0];
const INK: Pixel = [28, 25, 65, 255];
const WHITE: Pixel = [255, 255, 255, 255];

const image = (paint: (x: number, y: number) => Pixel = () => TRANSPARENT): Uint8Array =>
  Uint8Array.from({ length: SIZE * SIZE * 4 }, (_, at) => paint(Math.floor(at / 4) % SIZE, Math.floor(at / 4 / SIZE))[at % 4] as number);

describe('pixelGap — l’écart de deux images, jugé sur un fond clair et un fond sombre (`parity.ts`)', () => {
  test('deux images identiques ne s’écartent pas', () => {
    const drawing = image((x, y) => (x > 2 && y > 2 ? INK : TRANSPARENT));
    expect(pixelGap(drawing, image((x, y) => (x > 2 && y > 2 ? INK : TRANSPARENT)), SIZE)).toEqual({ ratio: 0, solid: 0 });
  });

  test('un pixel isolé compte dans l’écart, pas dans la masse : un liseré n’est pas une pièce perdue', () => {
    const gap = pixelGap(image(), image((x, y) => (x === 4 && y === 4 ? INK : TRANSPARENT)), SIZE);
    expect(gap).toEqual({ ratio: 1 / 64, solid: 0 });
  });

  test('une pièce perdue compte dans la masse : chaque pixel dont les quatre voisins s’écartent aussi', () => {
    const gap = pixelGap(image(), image((x, y) => (x >= 2 && x <= 4 && y >= 2 && y <= 4 ? INK : TRANSPARENT)), SIZE);
    expect(gap).toEqual({ ratio: 9 / 64, solid: 1 / 64 });
  });

  test('un blanc perdu se voit sur le fond sombre, là où le fond clair l’aurait laissé passer', () => {
    expect(pixelGap(image(), image(() => WHITE), SIZE).ratio).toBe(1);
  });

  test('un écart sous le seuil (40 sur 255) ne compte pas : la compression d’une teinte n’est pas une erreur', () => {
    expect(pixelGap(image(() => [100, 100, 100, 255]), image(() => [130, 130, 130, 255]), SIZE)).toEqual({ ratio: 0, solid: 0 });
  });

  test('deux images qui n’ont pas la taille annoncée sont refusées', () => {
    expect(() => pixelGap(image(), new Uint8Array(12), SIZE)).toThrow('taille');
  });
});

describe('sameImages et imageDistance — ce qui bouge, et de combien', () => {
  test('une suite d’images identiques ne bouge pas ; une seule différence suffit à bouger', () => {
    expect(sameImages([image(), image(), image()])).toBe(true);
    expect(sameImages([image(), image((x) => (x === 0 ? INK : TRANSPARENT))])).toBe(false);
    expect(sameImages([image()])).toBe(true);
  });

  test('la distance compte l’écart de chaque canal, et vaut 0 entre deux images identiques', () => {
    expect(imageDistance(image(), image())).toBe(0);
    expect(imageDistance(image(), image((x, y) => (x === 1 && y === 1 ? [10, 20, 30, 40] : TRANSPARENT)))).toBe(100);
  });
});

describe('inkOf — la part de la toile que l’image couvre', () => {
  test('une toile transparente ne couvre rien ; le moindre alpha compte', () => {
    expect(inkOf(image())).toBe(0);
    expect(inkOf(image((x, y) => (x < 4 && y < 4 ? [0, 0, 0, 1] : TRANSPARENT)))).toBe(16 / 64);
  });
});

describe('restReference — l’image à laquelle la boucle se compare pour choisir son départ', () => {
  const heart = image((x, y) => (x > 1 && y > 1 ? INK : TRANSPARENT));
  const half = image((x, y) => (x > 1 && y > 4 ? INK : TRANSPARENT));

  test('la pose de repos, quand elle montre le dessin', () => {
    const rest = image((x, y) => (x > 2 && y > 2 ? INK : TRANSPARENT));
    expect(restReference(rest, [half, heart])).toBe(rest);
  });

  test('un repos VIDE, celui d’un tracé qui se dessine, cède à l’image la plus pleine : une première image vide ne montre rien', () => {
    expect(restReference(image(), [image(), half, heart, half])).toBe(heart);
  });

  test('un repos qui couvre moins du TIERS de la plus pleine (des initiales dont le cœur se dessine) cède aussi', () => {
    const initials = image((x, y) => (x > 3 && x < 6 && y > 3 && y < 6 ? INK : TRANSPARENT));
    expect(restReference(initials, [initials, half, heart])).toBe(heart);
  });

  test('un repos à qui ne manque qu’un ornement (un soulignement qui se dessine) reste le départ', () => {
    expect(restReference(half, [half, heart])).toBe(half);
  });

  test('à couverture égale, la première des plus pleines', () => {
    const twin = image((x, y) => (x > 1 && y > 1 ? WHITE : TRANSPARENT));
    expect(restReference(image(), [half, heart, twin])).toBe(heart);
  });
});
