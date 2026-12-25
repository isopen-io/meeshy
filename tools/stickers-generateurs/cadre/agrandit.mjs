// UN DESSIN PETIT DANS SA TOILE EST AGRANDI (#26369, demande du porteur du 2026-12-24 : améliorer le visuel). Un
// sticker s'affiche dans un carré ; un mot manuscrit qui n'en couvre que la moitié paraît deux fois plus petit que
// ses voisins. Ce script corrige le DESSIN, comme `recadre.mjs` : le groupe `data-cadre` le met à l'échelle sous le
// liseré, qui garde donc son épaisseur, puis le film se retourne et les packs montent d'une version.
//
// La mesure est celle de `cadre.json` : la boîte que le film couvre sur TOUTE son animation. Un dessin dont le plus
// grand côté reste sous `FLOOR` est porté à `TARGET`, centré. Trois familles ne bougent pas :
// - les Instants (`instants-lignes.json`) : leur texte est écrit par le client, plus long que l'exemple dessiné ;
// - les moitiés et fusions des stickers à deux (`u` dans `core.json`) : deux moitiés se lisent à la même échelle ;
// - les dessins sans film : leur WebP 512 se rend sur la chaîne gravée dans `catalogue-webp.json`.
//
//   node tools/stickers-generateurs/cadre/agrandit.mjs [--dry]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { wrapped } from './recadre.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const CATALOGUE = join(REPO, 'apps/web/public/stickers/catalogue');
const FILMS = 'apps/web/public/stickers/catalogue/films/';
export const FLOOR = 0.7;
export const TARGET = 0.86;

/** L'échelle et le décalage, en fraction de toile, qui portent le plus grand côté de `box` à `target`, centré. */
export function growthOf(box, target = TARGET) {
  const [x0, y0, x1, y1] = box;
  const k = target / Math.max(x1 - x0, y1 - y0);
  return { k, dx: -k * ((x0 + x1) / 2 - 0.5), dy: -k * ((y0 + y1) / 2 - 0.5) };
}

export const sideOf = (box) => Math.max(box[2] - box[0], box[3] - box[1]);

const json = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** Les dessins qui ne s'agrandissent pas, par identité `<dossier>.<nom>`. */
function heldBack() {
  const instants = Object.keys(json(join(CATALOGUE, 'instants-lignes.json')).items);
  const pairs = json(join(CATALOGUE, 'core.json')).stickers.filter((sticker) => sticker.u !== undefined).map((sticker) => sticker.id);
  return new Set([...instants, ...pairs]);
}

export function smallFilms() {
  const held = heldBack();
  return Object.entries(json(join(REPO, 'tools/stickers-generateurs/cadre/cadre.json')).films)
    .filter(([film, entry]) => film.startsWith(FILMS) && entry.box !== null && sideOf(entry.box) < FLOOR)
    .map(([film, entry]) => ({ id: film.slice(FILMS.length, -'.lottie'.length), box: entry.box }))
    .filter(({ id }) => {
      const [dir, ...rest] = id.split('/');
      return !held.has(`${dir}.${rest[rest.length - 1]}`);
    });
}

function main() {
  const dry = process.argv.includes('--dry');
  const small = smallFilms().filter(({ id }) => existsSync(join(CATALOGUE, 'svg', `${id}.svg`)));
  if (!dry) {
    for (const { id, box } of small) {
      const file = join(CATALOGUE, 'svg', `${id}.svg`);
      writeFileSync(file, wrapped(readFileSync(file, 'utf8'), growthOf(box)));
    }
  }
  process.stdout.write(`${small.length} dessins sous ${FLOOR} de leur toile → portés à ${TARGET}${dry ? ' (à blanc)' : ''}\n${small.map(({ id }) => id).join('\n')}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
