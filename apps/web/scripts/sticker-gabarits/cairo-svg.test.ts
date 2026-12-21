import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import { GABARIT_CANVAS, iosReferenceSvg, normalizeCairoSvg, referenceCairoSvg, simplifyStops } from './cairo-svg';
import { descendants, parseSvg, serializeSvg } from './svg-tree';

/** Écrit par `pdftocairo -svg` (poppler 24.02) depuis un PDF à un rectangle arrondi, un dégradé dans un disque, un mot et un trait. */
const CAIRO = readFileSync(new URL('./fixtures/cairo-clipped-gradient.svg', import.meta.url), 'utf8');

const page = (body: string, defs = '', box = '0 0 200 100'): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="200" height="100" viewBox="${box}">\n<defs>\n${defs}\n</defs>\n${body}\n</svg>`;

const clip = (id: string, d: string) => `<clipPath id="${id}">\n<path clip-rule="nonzero" d="${d}"/>\n</clipPath>`;
const GRADIENT = '<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="10" y2="0"><stop offset="0" stop-color="rgb(100%, 0%, 0%)"/></linearGradient>';
const DISC = 'M 60 50 C 60 55.5 55.5 60 50 60 C 44.5 60 40 55.5 40 50 C 40 44.5 44.5 40 50 40 C 55.5 40 60 44.5 60 50 Z';

const art = (svg: string) => parseSvg(svg).children.find((node) => node.name === 'g');
const drawn = (svg: string) => {
  const scene = art(svg);
  return scene === undefined ? [] : descendants(scene).filter((node) => node.name === 'path' || node.name === 'use');
};

describe('normalizeCairoSvg — le SVG de cairo se pose sur la toile du sticker gardé', () => {
  test('la toile devient le carré de 512, et le dessin y est mis à l’échelle et centré sans être rogné', () => {
    const { svg } = normalizeCairoSvg(page('<path fill="rgb(0%, 0%, 0%)" d="M 0 0 L 200 0 L 200 100 Z"/>'));
    expect(parseSvg(svg).attrs['viewBox']).toBe(`0 0 ${GABARIT_CANVAS} ${GABARIT_CANVAS}`);
    expect(art(svg)?.attrs['transform']).toBe('translate(0 128) scale(2.56)');
  });

  test('une boîte de vue illisible est refusée, jamais devinée', () => {
    expect(() => normalizeCairoSvg(page('', '', '0 0 0 100'))).toThrow(/boîte de vue/);
  });

  test('un dégradé peint dans une découpe en disque prend la forme du disque, l’emprise rectangulaire disparaît', () => {
    const body = '<g clip-path="url(#c0)">\n<g clip-path="url(#c1)">\n<path fill-rule="nonzero" fill="url(#g)" d="M 40 60 L 40 40 L 60 40 L 60 60 Z"/>\n</g>\n</g>';
    const { svg, lossy } = normalizeCairoSvg(page(body, `${GRADIENT}\n${clip('c0', 'M 40 40 L 60 40 L 60 60 L 40 60 Z M 40 40')}\n${clip('c1', DISC)}`));
    const [path] = drawn(svg);
    expect(path?.attrs['d']).toBe(DISC);
    expect(path?.attrs['fill']).toBe('url(#g)');
    expect(lossy).toEqual([]);
    expect(svg).not.toContain('clip-path="');
  });

  test('une découpe faite de plusieurs tracés (un mot) devient une seule forme, ses tracés réunis', () => {
    const body = '<g clip-path="url(#w)">\n<path fill="url(#g)" d="M 0 0 L 100 0 L 100 100 Z"/>\n</g>';
    const word = '<clipPath id="w">\n<path clip-rule="nonzero" d="M 1 1 L 5 1 L 5 9 Z"/>\n<path clip-rule="nonzero" d="M 6 1 L 9 1 L 9 9 Z"/>\n</clipPath>';
    const { svg, lossy } = normalizeCairoSvg(page(body, `${GRADIENT}\n${word}`));
    expect(drawn(svg)[0]?.attrs['d']).toBe('M 1 1 L 5 1 L 5 9 Z M 6 1 L 9 1 L 9 9 Z');
    expect(lossy).toEqual([]);
  });

  test('un dégradé peint en <rect> (ce que cairo écrit pour un mot qui découpe un dégradé) prend aussi la forme de sa découpe', () => {
    const body = '<g clip-path="url(#c1)">\n<rect x="-22" y="-9" width="264" height="108" fill="url(#g)"/>\n</g>';
    const { svg, lossy } = normalizeCairoSvg(page(body, `${GRADIENT}\n${clip('c1', DISC)}`));
    const [path] = drawn(svg);
    expect(path?.name).toBe('path');
    expect(path?.attrs['d']).toBe(DISC);
    expect(path?.attrs['width']).toBeUndefined();
    expect(lossy).toEqual([]);
  });

  test('une découpe transformée ne se réduit pas (elle déplacerait le dégradé) : elle reste et se déclare perdue', () => {
    const body = '<g clip-path="url(#t)">\n<path fill="url(#g)" d="M 0 0 L 100 0 L 100 100 Z"/>\n</g>';
    const turned = '<clipPath id="t">\n<path clip-rule="nonzero" transform="matrix(1, 0, 0, -1, 0, 100)" d="M 1 1 L 5 1 L 5 9 Z"/>\n</clipPath>';
    const { svg, lossy } = normalizeCairoSvg(page(body, `${GRADIENT}\n${turned}`));
    expect(svg).toContain('clip-path="url(#t)"');
    expect(lossy).toEqual(['clip-path']);
  });

  test('une découpe de toute la page ne découpe rien : elle disparaît, son contenu reste', () => {
    const body = '<g clip-path="url(#p)">\n<path fill="rgb(0%, 0%, 0%)" d="M 10 10 L 20 10 L 20 20 Z"/>\n</g>';
    const { svg, lossy } = normalizeCairoSvg(page(body, clip('p', 'M 0 0 L 200 0 L 200 100 L 0 100 Z')));
    expect(svg).not.toContain('clip-path="');
    expect(drawn(svg)).toHaveLength(1);
    expect(lossy).toEqual([]);
  });

  test('une découpe autour d’autre chose qu’un dégradé reste, et se déclare perdue pour que le juge tranche', () => {
    const body = '<g clip-path="url(#c1)">\n<path fill="rgb(0%, 0%, 0%)" d="M 0 0 L 100 0 L 100 100 Z"/>\n</g>';
    const { svg, lossy } = normalizeCairoSvg(page(body, clip('c1', DISC)));
    expect(svg).toContain('clip-path="url(#c1)"');
    expect(lossy).toEqual(['clip-path']);
  });

  test('deux découpes en forme qui se croisent : la plus intérieure est gardée, et l’intersection se déclare perdue', () => {
    const body = '<g clip-path="url(#c0)">\n<g clip-path="url(#c1)">\n<path fill="url(#g)" d="M 0 0 L 100 0 L 100 100 Z"/>\n</g>\n</g>';
    const { svg, lossy } = normalizeCairoSvg(page(body, `${GRADIENT}\n${clip('c0', DISC)}\n${clip('c1', `${DISC} M 1 1`)}`));
    expect(drawn(svg)[0]?.attrs['d']).toBe(`${DISC} M 1 1`);
    expect(lossy).toEqual(['clip-path (intersection)']);
  });

  test('sur la sortie réelle de cairo : glyphes laissés au tournage, dégradé en disque, plus aucune découpe', () => {
    const { svg, lossy } = normalizeCairoSvg(CAIRO);
    expect(lossy).toEqual([]);
    expect(svg).not.toContain('clip-path="');
    const paths = drawn(svg);
    expect(paths.filter((node) => node.name === 'use')).toHaveLength(6);
    const gradient = paths.find((node) => node.attrs['fill']?.startsWith('url(#linear'));
    expect(gradient?.attrs['fill-rule']).toBe('evenodd');
    expect(gradient?.attrs['d']).toMatch(/^M 160 70 C/);
  });

  test('un texte hors balise, que cairo n’écrit jamais, arrête la lecture', () => {
    expect(() => normalizeCairoSvg(page('<g>bonjour</g>'))).toThrow(/texte inattendu/);
  });
});

describe('referenceCairoSvg — le juge compare le film au rendu fidèle du PDF', () => {
  test('le document de cairo est gardé entier, seulement recadré au centre du même carré', () => {
    const body = '<g clip-path="url(#c1)">\n<path fill="url(#g)" d="M 0 0 L 100 0 L 100 100 Z"/>\n</g>';
    const reference = parseSvg(referenceCairoSvg(page(body, `${GRADIENT}\n${clip('c1', DISC)}`)));
    expect(reference.attrs['viewBox']).toBe('0 -50 200 200');
    expect(reference.attrs['width']).toBe(String(GABARIT_CANVAS));
    expect(serializeSvg(reference)).toContain('clip-path="url(#c1)"');
  });
});

describe('simplifyStops — un dégradé échantillonné par cairo tient dans le format ouvert', () => {
  const stop = (offset: number, red: number) => ({ name: 'stop', attrs: { offset: String(offset), 'stop-color': `rgb(${red}%, 0%, 0%)`, 'stop-opacity': '1' }, children: [] });

  test('129 arrêts alignés deviennent leurs deux extrémités, sans perte déclarée', () => {
    const lossy = new Set<string>();
    const stops = Array.from({ length: 129 }, (_, i) => stop(i / 128, (i / 128) * 100));
    expect(simplifyStops(stops, lossy).map((s) => s.attrs['offset'])).toEqual(['0', '1']);
    expect([...lossy]).toEqual([]);
  });

  test('un coude au milieu est gardé', () => {
    const stops = Array.from({ length: 129 }, (_, i) => stop(i / 128, i <= 64 ? i : 64));
    expect(simplifyStops(stops, new Set()).map((s) => s.attrs['offset'])).toEqual(['0', '0.5', '1']);
  });

  test('sur la sortie réelle de cairo : au plus 32 arrêts, les deux bouts gardés', () => {
    const { svg } = normalizeCairoSvg(CAIRO);
    const gradient = descendants(parseSvg(svg)).find((node) => node.name === 'linearGradient');
    const offsets = gradient?.children.map((s) => s.attrs['offset']) ?? [];
    expect(offsets.length).toBeLessThanOrEqual(32);
    expect(offsets[0]).toBe('0');
    expect(offsets[offsets.length - 1]).toBe('1');
  });
});

describe('iosReferenceSvg — le rendu iOS ordinaire, sur le même carré que le film', () => {
  test('l’image couvre la page, recadrée au centre du carré comme la référence de cairo', () => {
    const svg = parseSvg(iosReferenceSvg('AAAA', { width: 200, height: 100 }));
    expect(svg.attrs['viewBox']).toBe('0 -50 200 200');
    expect(svg.children[0]?.attrs).toEqual({ href: 'data:image/png;base64,AAAA', x: '0', y: '0', width: '200', height: '100' });
  });
});
