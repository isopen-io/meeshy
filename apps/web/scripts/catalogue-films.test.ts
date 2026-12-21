/**
 * LE TÉMOIN DE SYNCHRONISATION DES FILMS DU CATALOGUE (#22855) — iOS joue les
 * films `.lottie` que `scripts/catalogue-films.ts` tourne depuis les SVG du
 * web. Un film n'est juste que pour le dessin dont il sort : ce témoin lit
 * l'index `films.json`, les dessins et les films, et rougit quand ils ne
 * racontent plus la même chose.
 *
 * Le remède est toujours la même commande, qui retourne et rejuge :
 * `bun scripts/catalogue-films.ts --only <dossier> --ids <nom>,<nom>`.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { STICKER_CATALOGUE_PACKS } from '@meeshy/shared/types/sticker-catalogue';

import { judgeOpenedFilm, openPackedFilm } from './sticker-lottie/film-format';
import { filmDigest, filmSourceHash, readFilmIndex } from './sticker-lottie/film-index';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));
const FILM_BUDGET = 96 * 1024;
/**
 * Ce qu'un lecteur qui aurait TOUT vu aurait téléchargé, dans sa langue.
 * Relevé de 24 à 32 Mio le 2026-12-09 (#23123) : 24,29 Mio mesurés avec les
 * neuf packs du jour (589 films, 6 Ko en moyenne). Le plafond reste SOUS celui
 * du dossier des films sur l'appareil (40 Mio, `StickerFilmStore.ceiling`,
 * #23108) : tant que c'est le cas, un lecteur ne perd aucun film déjà vu.
 */
const CATALOGUE_BUDGET = 32 * 1024 * 1024;

const index = readFilmIndex(CATALOGUE);
/** `<dossier>/<nom>`, ou `<dossier>/<langue>/<nom>` pour la variante d'un sticker écrit (#22995). */
const filesOf = (root: string, extension: string, prefix = ''): readonly string[] =>
  !existsSync(root)
    ? []
    : readdirSync(root, { withFileTypes: true })
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .flatMap((entry) =>
          entry.isDirectory()
            ? filesOf(join(root, entry.name), extension, `${prefix}${entry.name}/`)
            : entry.name.endsWith(extension) && prefix !== ''
              ? [`${prefix}${entry.name.slice(0, -extension.length)}`]
              : [],
        );
const keysOf = (shelf: Readonly<Record<string, Readonly<Record<string, unknown>>>>): readonly string[] =>
  Object.entries(shelf).flatMap(([dir, entries]) => Object.keys(entries).map((name) => `${dir}/${name}`));
const hashOf = (key: string): string => filmSourceHash(readFileSync(join(CATALOGUE, 'svg', `${key}.svg`), 'utf8'));
const entryOf = <T,>(shelf: Readonly<Record<string, Readonly<Record<string, T>>>>, key: string): T | undefined => {
  const cut = key.lastIndexOf('/');
  return shelf[key.slice(0, cut)]?.[key.slice(cut + 1)];
};

type Marker = { readonly cm: string; readonly tm: number };
type Animation = { readonly fr: number; readonly ip: number; readonly op: number; readonly markers?: readonly Marker[] };
type FilmReading = {
  readonly key: string;
  readonly bytes: number;
  readonly digest: string;
  /** `null` : le paquet n'a pas la forme d'un dotLottie de l'exporteur. */
  readonly timing: { readonly fr: number; readonly ip: number; readonly op: number; readonly loopMark: number } | null;
  readonly refusal: string | null;
};

/**
 * Chaque film est lu, ouvert et jugé UNE fois, et chaque témoin relit ce qui
 * en a été retenu : ouvrir deux mille films coûte des secondes, et la suite du
 * web n'en a pas à donner deux fois.
 */
const readFilm = (key: string): FilmReading => {
  const packed = new Uint8Array(readFileSync(join(CATALOGUE, 'films', `${key}.lottie`)));
  const opened = openPackedFilm(packed);
  const animation = opened?.animation as Animation | undefined;
  const [refusal] = judgeOpenedFilm(opened, packed.length);
  return {
    key,
    bytes: packed.byteLength,
    digest: filmDigest(packed),
    timing:
      animation === undefined
        ? null
        : { fr: animation.fr, ip: animation.ip, op: animation.op, loopMark: animation.markers?.find((marker) => marker.cm === 'boucle')?.tm ?? 0 },
    refusal: refusal === undefined ? null : `${refusal.reason} ${refusal.path}`,
  };
};

const drawings = filesOf(join(CATALOGUE, 'svg'), '.svg');
const filmed = keysOf(index.films);
const missing = keysOf(index.sans);
const onDisk = new Set(filesOf(join(CATALOGUE, 'films'), '.lottie'));
const readings: readonly FilmReading[] = filmed.filter((key) => onDisk.has(key)).map(readFilm);

describe('les films du catalogue de stickers', () => {
  test('le catalogue a été tourné (le témoin ne passe pas à vide)', () => {
    expect(drawings.length).toBeGreaterThan(2000);
    expect(filmed.length).toBeGreaterThan(1000);
    expect(index.fps).toBe(30);
  });

  test('chaque dessin a son verdict : un film, ou la cause de son absence', () => {
    const judged = new Set([...filmed, ...missing]);
    expect(drawings.filter((key) => !judged.has(key))).toEqual([]);
  });

  test('aucun verdict ne porte sur un dessin disparu, ni deux verdicts sur le même', () => {
    const known = new Set(drawings);
    expect([...filmed, ...missing].filter((key) => !known.has(key))).toEqual([]);
    expect(filmed.filter((key) => missing.includes(key))).toEqual([]);
  });

  test('chaque verdict a été rendu sur le dessin d’aujourd’hui (un dessin changé se retourne)', () => {
    const stale = [...filmed.map((key) => [key, entryOf(index.films, key)?.[0]] as const), ...missing.map((key) => [key, entryOf(index.sans, key)?.[0]] as const)]
      .filter(([key, hash]) => hash !== hashOf(key))
      .map(([key]) => key);
    expect(stale).toEqual([]);
  });

  test('chaque film de l’index est sur le disque, et aucun film n’y traîne sans index', () => {
    expect([...onDisk].sort()).toEqual([...filmed].sort());
    expect(readings.length).toBe(filmed.length);
  });

  test('chaque film est un dotLottie lisible, à la cadence de l’index, dont la boucle commence dans le film', () => {
    const broken = readings
      .filter(({ key, timing }) => {
        const loopFrom = entryOf(index.films, key)?.[1] ?? -1;
        return timing === null || timing.fr !== index.fps || timing.ip !== 0 || loopFrom < 0 || loopFrom >= timing.op || timing.loopMark !== loopFrom;
      })
      .map(({ key }) => key);
    expect(broken).toEqual([]);
  });

  test('chaque film est écrit dans le vocabulaire du format ouvert : ni coordonnée vide, ni clé inconnue, ni ressource (#22930)', () => {
    const refused = readings.flatMap(({ key, refusal }) => (refusal === null ? [] : [`${key} : ${refusal}`]));
    expect(refused).toEqual([]);
  });

  test('chaque film porte l’empreinte que l’index annonce (celle qu’un client vérifie)', () => {
    const altered = readings.filter(({ key, digest }) => digest !== entryOf(index.films, key)?.[2]).map(({ key }) => key);
    expect(altered).toEqual([]);
  });

  test('les animés tiennent tous en film, les fusions des stickers à deux aussi, et une entrée précède au moins une boucle', () => {
    const animes = drawings.filter((key) => key.startsWith('animes/'));
    expect(animes.length).toBeGreaterThanOrEqual(62);
    expect(animes.filter((key) => entryOf(index.films, key) === undefined)).toEqual([]);
    const core = JSON.parse(readFileSync(join(CATALOGUE, 'core.json'), 'utf8')) as { readonly stickers: readonly { readonly id: string; readonly u?: { readonly role: string } }[] };
    const duo = core.stickers.filter((entry) => entry.u !== undefined).map((entry) => entry.id.replace('.', '/'));
    expect(duo.length).toBeGreaterThanOrEqual(15);
    expect(duo.filter((key) => entryOf(index.films, key) === undefined)).toEqual([]);
    expect(filmed.some((key) => (entryOf(index.films, key)?.[1] ?? 0) > 0)).toBe(true);
  });

  test('un film reste léger, et ce qu’un lecteur peut télécharger dans sa langue tient dans le budget', () => {
    expect(readings.filter(({ bytes }) => bytes > FILM_BUDGET).map(({ key }) => key)).toEqual([]);
    /* Un pack écrit (#22995) se lit dans UNE langue par lecteur : ses originaux comptent pour la leur, chaque variante pour la sienne. */
    const written = new Set(readings.filter(({ key }) => key.split('/').length === 3).map(({ key }) => key.split('/')[0]));
    const languageOf = (key: string): string | null => {
      const parts = key.split('/');
      if (parts.length === 3) return parts[1] ?? null;
      return written.has(parts[0]) ? 'original' : null;
    };
    const total = (lang: string | null) => readings.filter(({ key }) => languageOf(key) === lang).reduce((sum, { bytes }) => sum + bytes, 0);
    const shared = total(null);
    const languages = [...new Set(readings.map(({ key }) => languageOf(key)).filter((lang): lang is string => lang !== null))];
    expect(shared).toBeLessThan(CATALOGUE_BUDGET);
    expect(languages.filter((lang) => shared + total(lang) >= CATALOGUE_BUDGET)).toEqual([]);
  });

  test('l’index dit aux clients dans quelles langues chaque pack écrit est dessiné, sa langue d’écriture en tête (#22995)', () => {
    const served = (JSON.parse(readFileSync(join(CATALOGUE, 'films.json'), 'utf8')) as { readonly written?: unknown }).written;
    const declared = Object.fromEntries(STICKER_CATALOGUE_PACKS.flatMap((pack) => ('drawnIn' in pack ? [[pack.dir, pack.drawnIn]] : [])));
    expect(Object.keys(declared).length).toBeGreaterThan(0);
    expect(served).toEqual(declared);
  });
});
