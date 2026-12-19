/**
 * L'INDEX DES FILMS DU CATALOGUE (#22855) — deux fichiers sous
 * `public/stickers/catalogue/`, par dossier puis par nom :
 *
 * - `films.json`, que les CLIENTS téléchargent : `[empreinte du SVG tourné,
 *   image où la boucle commence, empreinte du film]` ;
 * - `films-sans.json`, pour qui retourne : `[empreinte du SVG jugé, cause]` —
 *   un sticker dont le film n'a pas passé la parité. Le client garde l'image ;
 *   la cause dit quoi corriger, et ne voyage pas jusqu'aux téléphones.
 *
 * L'empreinte du SVG lie un film au dessin dont il sort : un SVG changé sans
 * retournage ne lui correspond plus, et le témoin rougit. L'empreinte du film
 * (seize premiers caractères de son SHA-256) est ce que le client vérifie
 * après téléchargement, et ce qui nomme le film dans son cache.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { STICKER_CATALOGUE_PACKS } from '@meeshy/shared/types/sticker-catalogue';

export type FilmEntry = readonly [source: string, loopFrom: number, digest: string];
export type MissingEntry = readonly [source: string, cause: string];

export type FilmIndex = {
  readonly version: 1;
  readonly fps: number;
  readonly films: Readonly<Record<string, Readonly<Record<string, FilmEntry>>>>;
  readonly sans: Readonly<Record<string, Readonly<Record<string, MissingEntry>>>>;
};

export const FILMS_FILE = 'films.json';
export const MISSING_FILE = 'films-sans.json';

/** Où vit un jeu de films : son dossier et ses deux index. */
export type FilmShelf = { readonly dir: string; readonly films: string; readonly missing: string };
export const CATALOGUE_FILMS: FilmShelf = { dir: 'films', films: FILMS_FILE, missing: MISSING_FILE };
/** Les films des Instants SANS leur donnée (#23590) : un jeu à part, les films d'origine restent ceux des anciens clients. */
export const INSTANT_FILMS: FilmShelf = { dir: 'films-instants', films: 'films-instants.json', missing: 'films-instants-sans.json' };

export type FilmVerdict = {
  readonly dir: string;
  readonly name: string;
  readonly hash: string;
  readonly worst: number;
  readonly cut: number;
  readonly mean: number;
  readonly bytes: number;
  readonly frames: number;
  readonly seam: boolean;
  readonly lossy: readonly string[];
  readonly film: { readonly bytes: Uint8Array; readonly loopFrom: number } | null;
  readonly cause: string | null;
};

export const EMPTY_FILM_INDEX: FilmIndex = { version: 1, fps: 30, films: {}, sans: {} };

export const filmSourceHash = (svg: string): string => createHash('sha256').update(svg).digest('hex').slice(0, 8);

export const filmDigest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

export const parseFilmIndex = (films: string | null, missing: string | null): FilmIndex => {
  const shot = films === null ? null : (JSON.parse(films) as Pick<FilmIndex, 'fps' | 'films'>);
  const lost = missing === null ? null : (JSON.parse(missing) as Pick<FilmIndex, 'sans'>);
  return { version: 1, fps: shot?.fps ?? EMPTY_FILM_INDEX.fps, films: shot?.films ?? {}, sans: lost?.sans ?? {} };
};

const textOf = (path: string): string | null => (existsSync(path) ? readFileSync(path, 'utf8') : null);

/** L'index d'un dossier de catalogue, lu de ses deux fichiers ; vide s'ils n'existent pas encore. */
export const readFilmIndex = (catalogue: string, shelf: FilmShelf = CATALOGUE_FILMS): FilmIndex =>
  parseFilmIndex(textOf(join(catalogue, shelf.films)), textOf(join(catalogue, shelf.missing)));

type Shelf<T> = Readonly<Record<string, Readonly<Record<string, T>>>>;

const without = <T,>(shelf: Shelf<T>, dir: string, name: string): Shelf<T> => {
  const rest = Object.fromEntries(Object.entries(shelf[dir] ?? {}).filter(([key]) => key !== name));
  const others = Object.fromEntries(Object.entries(shelf).filter(([key]) => key !== dir));
  return Object.keys(rest).length === 0 ? others : { ...others, [dir]: rest };
};

const withEntry = <T,>(shelf: Shelf<T>, dir: string, name: string, entry: T): Shelf<T> => ({ ...shelf, [dir]: { ...(shelf[dir] ?? {}), [name]: entry } });

const sorted = <T,>(shelf: Shelf<T>): Shelf<T> =>
  Object.fromEntries(
    Object.keys(shelf)
      .sort()
      .map((dir) => [dir, Object.fromEntries(Object.entries(shelf[dir] ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)))]),
  );

export function mergeFilmIndex(index: FilmIndex, verdicts: readonly FilmVerdict[], fps: number): FilmIndex {
  const merged = verdicts.reduce<{ films: Shelf<FilmEntry>; sans: Shelf<MissingEntry> }>(
    (acc, v) =>
      v.film === null
        ? { films: without(acc.films, v.dir, v.name), sans: withEntry(acc.sans, v.dir, v.name, [v.hash, v.cause ?? 'inconnue'] as const) }
        : { films: withEntry(acc.films, v.dir, v.name, [v.hash, v.film.loopFrom, filmDigest(v.film.bytes)] as const), sans: without(acc.sans, v.dir, v.name) },
    { films: index.films, sans: index.sans },
  );
  return { version: 1, fps, films: sorted(merged.films), sans: sorted(merged.sans) };
}

const shelfText = <T,>(shelf: Shelf<T>): string => {
  const lines = Object.entries(shelf).map(([dir, entries]) => `    ${JSON.stringify(dir)}: ${JSON.stringify(entries)}`);
  return lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n  }`;
};

/**
 * Les packs ÉCRITS (#22995) et leurs langues, celle d'écriture en tête : un
 * client y lit, sans connaître les packs, dans quelle langue un lecteur voit
 * chaque sticker — `films/<dossier>/<langue>/<nom>.lottie`, l'original sinon.
 */
const writtenText = (): string => {
  const lines = STICKER_CATALOGUE_PACKS.flatMap((pack) => ('drawnIn' in pack ? [`    ${JSON.stringify(pack.dir)}: ${JSON.stringify(pack.drawnIn)}`] : []));
  return lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n  }`;
};

export const serializeFilms = (index: FilmIndex): string =>
  `{\n  "version": ${index.version},\n  "fps": ${index.fps},\n  "written": ${writtenText()},\n  "films": ${shelfText(sorted(index.films))}\n}\n`;

export const serializeMissing = (index: FilmIndex): string => `{\n  "version": ${index.version},\n  "sans": ${shelfText(sorted(index.sans))}\n}\n`;
