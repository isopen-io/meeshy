/**
 * LE TÉMOIN DES INSTANTS QUI ÉCRIVENT LA BANDE (#22816) — `instants.json` dit,
 * pour chaque Instant du catalogue que l'appareil sait réécrire, la recette de
 * chaque champ et la donnée de la bande qu'il écrit. iOS réécrit les tracés du
 * film nommés `t:<i>` : un champ écrit dont le film ne porte pas le groupe ne
 * changerait jamais, et le sticker resterait figé sans que rien ne le dise.
 * Le fichier se lit par la loi partagée qui en tire les zones des packs
 * (`@meeshy/shared/utils/sticker-catalogue-instants`) : une police inconnue,
 * une couleur illisible ou une boîte de vue absente y lèvent.
 *
 * Le remède d'un rouge : `node familles/nets/outils-dev/entrer-instants.mjs
 * <dépôt>` dans l'atelier, puis `bun scripts/catalogue-films.ts --only instants`.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseCatalogueInstants } from '@meeshy/shared/utils/sticker-catalogue-instants';

import { openPackedFilm } from './sticker-lottie/film-format';
import { readFilmIndex } from './sticker-lottie/film-index';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));
const BAND_DATA = [
  'heure', 'date', 'duree', 'distance', 'lieu', 'meteo', 'temperature', 'saison', 'batterie',
  'evenement', 'combinaison', 'appareil', 'musique', 'sante', 'jeu', 'texte', 'pas', 'reference',
];
const CHAMPS = ['top', 'big', 'small'];

type Field = { readonly t: number; readonly de: readonly string[]; readonly font: string; readonly kind?: string };
type Recipe = { readonly exemple: Readonly<Record<string, string>>; readonly champs: readonly Field[]; readonly ecrit: Readonly<Record<string, string | null>> };
type Recipes = { readonly version: number; readonly instants: Readonly<Record<string, Recipe>> };
type Json = { readonly [key: string]: unknown };

const recipes = JSON.parse(readFileSync(join(CATALOGUE, 'instants.json'), 'utf8')) as Recipes;
const index = readFilmIndex(CATALOGUE);
const written = (recipe: Recipe): readonly Field[] => recipe.champs.filter((field) => field.de.some((champ) => champ in recipe.ecrit));

const namesIn = (items: unknown): readonly string[] =>
  Array.isArray(items)
    ? items.flatMap((item: Json) => [...(typeof item['nm'] === 'string' ? [item['nm']] : []), ...(item['ty'] === 'gr' ? namesIn(item['it']) : [])])
    : [];

const filmOf = (id: string): Json => {
  const name = id.replace(/^instants\./, '');
  const film = openPackedFilm(readFileSync(join(CATALOGUE, 'films', 'instants', `${name}.lottie`)));
  if (film === undefined) throw new Error(`${id} : film illisible`);
  return film.animation as Json;
};

describe('les Instants du catalogue qui écrivent la bande (#22816)', () => {
  const entries = Object.entries(recipes.instants);

  test('le fichier en déclare, et chacun écrit au moins un champ', () => {
    expect(recipes.version).toBe(1);
    expect(entries.length).toBeGreaterThan(0);
    for (const [id, recipe] of entries) expect({ id, written: written(recipe).length > 0 }).toEqual({ id, written: true });
  });

  test('chaque champ écrit vise une donnée de la bande, ou efface un champ que la donnée rendrait faux', () => {
    for (const [id, recipe] of entries) {
      for (const [champ, datum] of Object.entries(recipe.ecrit)) {
        expect({ id, champ, known: CHAMPS.includes(champ) }).toEqual({ id, champ, known: true });
        expect({ id, champ, datum: datum === null || BAND_DATA.includes(datum) }).toEqual({ id, champ, datum: true });
      }
    }
  });

  test('le fichier se lit par la loi partagée des zones, et chaque champ écrit est une ligne, jamais un arc', () => {
    expect([...parseCatalogueInstants(recipes).keys()]).toEqual(entries.map(([id]) => id));
    for (const [id, recipe] of entries) {
      for (const field of written(recipe)) expect({ id, t: field.t, kind: field.kind ?? 'ligne' }).not.toEqual({ id, t: field.t, kind: 'arc' });
    }
  });

  test('chaque Instant qui écrit a un film, et chaque calque de ce film nomme le tracé de chaque champ écrit', () => {
    for (const [id, recipe] of entries) {
      const name = id.replace(/^instants\./, '');
      expect({ id, film: index.films['instants']?.[name] !== undefined }).toEqual({ id, film: true });
      const layers = filmOf(id)['layers'] as readonly Json[];
      for (const layer of layers) {
        const names = namesIn(layer['shapes']);
        for (const field of written(recipe)) expect({ id, layer: layer['nm'], has: names.includes(`t:${field.t}`) }).toEqual({ id, layer: layer['nm'], has: true });
      }
    }
  });
});
