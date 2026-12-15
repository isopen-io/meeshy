// LE RECADRAGE D'UN DESSIN QUI SORT DE SA TOILE (#24022, demande du porteur du 2026-12-15) : un sticker animé ne
// déborde jamais de sa scène, sur toute sa durée. Ce script corrige le DESSIN (le SVG du catalogue), jamais le film :
// le film se retourne ensuite depuis le dessin (`apps/web/scripts/catalogue-films.ts`), et le relevé des Instants se
// rejoue (`apps/web/scripts/catalogue-instants.ts`), si bien que les zones de texte suivent le dessin.
//
// Deux corrections, dans cet ordre :
// 1. Un TAMPON qui s'abat (`@keyframes slam`, 66 dessins fait main) partait d'une échelle 2,3 : ses premières images
//    couvraient trois fois la toile. Il part désormais d'une échelle qui tient (`SLAM_FROM`) ; le geste reste un coup.
// 2. Tout autre dépassement : le dessin entier est mis à l'échelle autour du centre de la toile, et recentré, pour que
//    la boîte qu'il couvre sur TOUTE son animation (mesurée par `mesure.mjs`) tienne dans la toile, à `MARGIN` près.
//
//   node tools/stickers-generateurs/cadre/recadre.mjs <mesures.json> [--dry]
//   mesures = la sortie de `mesure.mjs` pour les films `films/<dossier>/[<langue>/]<nom>.lottie` du catalogue
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const CATALOGUE = join(REPO, 'apps/web/public/stickers/catalogue');
export const MARGIN = 0.015;
export const SLAM_FROM = 1.12;
const r3 = (n) => Math.round(n * 1000) / 1000;
const r2 = (n) => Math.round(n * 100) / 100;

/** La mise à l'échelle et le décalage, en fraction de toile, qui ramènent la boîte `box` dans la toile. */
export function fitOf(box, margin = MARGIN) {
  const [x0, y0, x1, y1] = box;
  const k = Math.min(1, (1 - 2 * margin) / (x1 - x0), (1 - 2 * margin) / (y1 - y0));
  const scaled = [0.5 + k * (x0 - 0.5), 0.5 + k * (y0 - 0.5), 0.5 + k * (x1 - 0.5), 0.5 + k * (y1 - 0.5)];
  const shift = (low, high) => (low < margin ? margin - low : high > 1 - margin ? 1 - margin - high : 0);
  return { k, dx: shift(scaled[0], scaled[2]), dy: shift(scaled[1], scaled[3]) };
}

const viewBoxOf = (svg) => {
  const match = /viewBox="([^"]+)"/.exec(svg);
  if (match === null) throw new Error('dessin sans viewBox');
  return match[1].trim().split(/[\s,]+/).map(Number);
};

/** Le dessin entier sous un groupe qui le met à l'échelle `k` autour du centre de la toile, puis le décale. */
export function wrapped(svg, { k, dx, dy }) {
  const [vx, vy, vw, vh] = viewBoxOf(svg);
  const cx = vx + vw / 2;
  const cy = vy + vh / 2;
  const open = svg.indexOf('>', svg.indexOf('<svg')) + 1;
  const close = svg.lastIndexOf('</svg>');
  const body = svg.slice(open, close);
  const head = /^(\s*<style>[\s\S]*?<\/style>)?(\s*<defs>[\s\S]*?<\/defs>)?/.exec(body)[0];
  const transform = `translate(${r2(cx + dx * vw)} ${r2(cy + dy * vh)}) scale(${r3(k)}) translate(${r2(-cx)} ${r2(-cy)})`;
  const rest = body.slice(head.length);
  const cut = dieCutScene(rest);
  if (cut !== null) return `${svg.slice(0, open)}${head}${cut.open}<g data-cadre="" transform="${transform}">${cut.inner}</g></g>${svg.slice(close)}`;
  return `${svg.slice(0, open)}${head}<g data-cadre="" transform="${transform}">${rest}</g>${svg.slice(close)}`;
}

/**
 * La scène DÉCOUPÉE d'un dessin (`svg > g[filter]`, le liseré blanc) : le tournage la reconnaît à cette place
 * (`sticker-lottie/page-prepare.ts`). Le recadrage se pose donc DEDANS : le liseré suit le dessin réduit.
 */
function dieCutScene(rest) {
  const match = /^<g\b[^>]*\bfilter="[^"]*"[^>]*>/.exec(rest);
  if (match === null || !rest.endsWith('</g>')) return null;
  const inner = rest.slice(match[0].length, -4);
  let depth = 0;
  for (const tag of inner.matchAll(/<(\/?)g\b[^>]*?(\/?)>/g)) {
    if (tag[2] === '/') continue;
    depth += tag[1] === '/' ? -1 : 1;
    if (depth < 0) return null;
  }
  return depth === 0 ? { open: match[0], inner } : null;
}

/** Le tampon part d'une échelle qui tient dans la toile. */
export const slamTamed = (svg) => svg.replace(/(@keyframes slam\{0%\{transform:scale\()([\d.]+)(\))/, (_, a, from, b) => `${a}${Math.min(Number(from), SLAM_FROM)}${b}`);

/** Le SVG d'un film du catalogue : `films/<dossier>/[<langue>/]<nom>.lottie` → `svg/<dossier>/[<langue>/]<nom>.svg`. */
export const svgOfFilm = (id) => join(CATALOGUE, 'svg', id.replace(/^films(-instants)?\//, '').replace(/\.lottie$/, '.svg'));

function main() {
  const [, , measures, flag] = process.argv;
  const dry = flag === '--dry';
  const results = JSON.parse(readFileSync(measures, 'utf8')).filter((result) => result.out > 0 && /^films(-instants)?\//.test(result.id));
  const boxes = new Map();
  for (const result of results) {
    const file = svgOfFilm(result.id);
    const seen = boxes.get(file);
    boxes.set(file, seen === undefined ? result.box : [Math.min(seen[0], result.box[0]), Math.min(seen[1], result.box[1]), Math.max(seen[2], result.box[2]), Math.max(seen[3], result.box[3])]);
  }
  const done = new Map([...boxes].map(([file, box]) => {
    const before = readFileSync(file, 'utf8');
    const slam = /@keyframes slam\{0%\{transform:scale\(([\d.]+)\)/.exec(before);
    return [file, slam !== null && Number(slam[1]) > SLAM_FROM ? slamTamed(before) : wrapped(before, fitOf(box))];
  }));
  const changed = [...done].filter(([file, svg]) => readFileSync(file, 'utf8') !== svg);
  if (!dry) changed.forEach(([file, svg]) => writeFileSync(file, svg));
  process.stdout.write(`${results.length} films hors toile → ${changed.length} dessins recadrés${dry ? ' (à blanc)' : ''}\n`);
  process.stdout.write(`${changed.map(([file]) => file.slice(CATALOGUE.length + 5)).join('\n')}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
