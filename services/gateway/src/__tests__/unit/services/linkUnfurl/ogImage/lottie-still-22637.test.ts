/**
 * @jest-environment node
 *
 * LA PREMIÈRE IMAGE D'UN FILM DE CADRE, EN SVG FIXE (#22637).
 *
 * Les cadres illustrés (`decor.back` / `decor.front`) et la couche animée d'un contour
 * (`lottie`) sont des films Lottie de calques de formes. L'image d'aperçu est fixe : elle
 * dessine la PREMIÈRE image du film. Ce qui ne se lit pas (autre calque que des formes,
 * masque, cache, forme inconnue, film illisible) rend `null` — l'anneau fixe la remplace.
 *
 * Les témoins rastérisent le SVG produit et lisent ses pixels.
 */

import { describe, it, expect } from '@jest/globals';
import sharp from 'sharp';
import { lottieStillSvg } from '../../../../../services/linkUnfurl/ogImage/lottieStill';

const fixe = (k: unknown) => ({ a: 0, k });
const TR = { ty: 'tr', p: fixe([0, 0]), a: fixe([0, 0]), s: fixe([100, 100]), r: fixe(0), o: fixe(100) };
const rouge = { ty: 'fl', c: fixe([1, 0, 0, 1]), o: fixe(100), r: 1 };
const bleu = { ty: 'fl', c: fixe([0, 0, 1, 1]), o: fixe(100), r: 1 };
const carre = (x: number, y: number, w: number, h: number) => ({
  ty: 'sh',
  ks: fixe({ c: true, v: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] })
});
const calque = (shapes: readonly unknown[], extra: Record<string, unknown> = {}) => ({
  ty: 4,
  ks: { o: fixe(100), r: fixe(0), p: fixe([0, 0, 0]), a: fixe([0, 0, 0]), s: fixe([100, 100, 100]) },
  ip: 0,
  op: 120,
  shapes,
  ...extra
});
const film = (layers: readonly unknown[]) => ({ v: '5.7.0', fr: 30, ip: 0, op: 120, w: 100, h: 100, layers });

const pixel = async (svg: string, x: number, y: number): Promise<readonly number[]> => {
  const { data, info } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const o = (y * info.width + x) * 4;
  return [data[o], data[o + 1], data[o + 2], data[o + 3]];
};

const rendu = (input: unknown, size = 100): string => {
  const svg = lottieStillSvg(input, size);
  expect(svg).not.toBeNull();
  return svg as string;
};

describe('Un film de calques de formes se dessine à sa première image', () => {
  it('une forme pleine se peint à sa place, à la taille demandée', async () => {
    const svg = rendu(film([calque([{ ty: 'gr', it: [carre(0, 0, 50, 50), rouge, TR] }])]), 200);
    expect(await pixel(svg, 40, 40)).toEqual([255, 0, 0, 255]);
    expect((await pixel(svg, 160, 160))[3]).toBe(0);
  });

  it('une ellipse se peint autour de son centre', async () => {
    const svg = rendu(film([calque([{ ty: 'gr', it: [{ ty: 'el', p: fixe([50, 50]), s: fixe([40, 40]) }, bleu, TR] }])]));
    expect(await pixel(svg, 50, 50)).toEqual([0, 0, 255, 255]);
    expect((await pixel(svg, 50, 25))[3]).toBe(0);
  });

  it('une propriété animée prend sa valeur de la PREMIÈRE image', async () => {
    const couleur = { a: 1, k: [{ t: 0, s: [1, 0, 0, 1] }, { t: 60, s: [0, 0, 1, 1] }] };
    const svg = rendu(film([calque([{ ty: 'gr', it: [carre(0, 0, 100, 100), { ty: 'fl', c: couleur, o: fixe(100), r: 1 }, TR] }])]));
    expect(await pixel(svg, 50, 50)).toEqual([255, 0, 0, 255]);
  });

  it('la transformation d’un groupe déplace ses formes', async () => {
    const tr = { ...TR, p: fixe([50, 50]) };
    const svg = rendu(film([calque([{ ty: 'gr', it: [carre(0, 0, 20, 20), rouge, tr] }])]));
    expect(await pixel(svg, 60, 60)).toEqual([255, 0, 0, 255]);
    expect((await pixel(svg, 10, 10))[3]).toBe(0);
  });

  it('le premier calque se pose AU-DESSUS du suivant, comme dans le lecteur', async () => {
    const svg = rendu(film([calque([{ ty: 'gr', it: [carre(0, 0, 100, 100), rouge, TR] }]), calque([{ ty: 'gr', it: [carre(0, 0, 100, 100), bleu, TR] }])]));
    expect(await pixel(svg, 50, 50)).toEqual([255, 0, 0, 255]);
  });

  it('un trait suit sa couleur et son épaisseur', async () => {
    const trait = { ty: 'st', c: fixe([0, 1, 0, 1]), o: fixe(100), w: fixe(10), lc: 2, lj: 2 };
    const ligne = { ty: 'sh', ks: fixe({ c: false, v: [[0, 50], [100, 50]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] }) };
    const svg = rendu(film([calque([{ ty: 'gr', it: [ligne, trait, TR] }])]));
    expect(await pixel(svg, 50, 50)).toEqual([0, 255, 0, 255]);
    expect((await pixel(svg, 50, 40))[3]).toBe(0);
  });

  it('un dégradé linéaire va d’une couleur à l’autre', async () => {
    const degrade = { ty: 'gf', o: fixe(100), r: 1, s: fixe([0, 50]), e: fixe([100, 50]), t: 1, g: { p: 2, k: fixe([0, 1, 0, 0, 1, 0, 0, 1]) } };
    const svg = rendu(film([calque([{ ty: 'gr', it: [carre(0, 0, 100, 100), degrade, TR] }])]));
    const gauche = await pixel(svg, 2, 50);
    const droite = await pixel(svg, 97, 50);
    expect(gauche[0]).toBeGreaterThan(220);
    expect(droite[2]).toBeGreaterThan(220);
  });

  it('un trait rogné à zéro ne se dessine pas', async () => {
    const trait = { ty: 'st', c: fixe([0, 1, 0, 1]), o: fixe(100), w: fixe(10), lc: 2, lj: 2 };
    const ligne = { ty: 'sh', ks: fixe({ c: false, v: [[0, 50], [100, 50]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] }) };
    const rogne = { ty: 'tm', s: fixe(0), e: fixe(0), o: fixe(0), m: 1 };
    const svg = rendu(film([calque([{ ty: 'gr', it: [ligne, rogne, trait, TR] }])]));
    expect((await pixel(svg, 50, 50))[3]).toBe(0);
  });

  it('un calque caché ou hors de sa fenêtre ne se dessine pas', async () => {
    const svg = rendu(film([calque([{ ty: 'gr', it: [carre(0, 0, 100, 100), rouge, TR] }], { hd: true }), calque([{ ty: 'gr', it: [carre(0, 0, 100, 100), bleu, TR] }], { ip: 30 })]));
    expect((await pixel(svg, 50, 50))[3]).toBe(0);
  });
});

describe('Ce qui ne se lit pas rend null : l’anneau fixe le remplace', () => {
  it.each([
    ['une valeur qui n’est pas un film', 'pas un film'],
    ['un film sans calque', film([])],
    ['un film sans dimension', { layers: [calque([])] }],
    ['un calque d’image', film([{ ty: 2, refId: 'img' }])],
    ['un calque à cache', film([calque([{ ty: 'gr', it: [carre(0, 0, 10, 10), rouge, TR] }], { tt: 1 })])],
    ['un calque masqué', film([calque([{ ty: 'gr', it: [carre(0, 0, 10, 10), rouge, TR] }], { masksProperties: [{}] })])],
    ['un calque à parent', film([calque([{ ty: 'gr', it: [carre(0, 0, 10, 10), rouge, TR] }], { parent: 2 })])],
    ['une forme inconnue', film([calque([{ ty: 'gr', it: [{ ty: 'rp' }, rouge, TR] }])])],
    ['des groupes emboîtés sans fin', film([calque([Array.from({ length: 20_000 }).reduce<unknown>((inner) => ({ ty: 'gr', it: [inner, TR] }), carre(0, 0, 10, 10))])])],
    ['un chemin sans sommet lisible', film([calque([{ ty: 'gr', it: [{ ty: 'sh', ks: fixe({ v: 'x' }) }, rouge, TR] }])])]
  ])('%s', (_, input) => {
    expect(lottieStillSvg(input, 100)).toBeNull();
  });
});
