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

import { strFromU8, unzipSync } from 'fflate';

import { judgePackedFilm } from './sticker-lottie/film-format';
import { filmDigest, filmSourceHash, readFilmIndex } from './sticker-lottie/film-index';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));
const FILM_BUDGET = 96 * 1024;
const CATALOGUE_BUDGET = 24 * 1024 * 1024;

const index = readFilmIndex(CATALOGUE);
const filesOf = (root: string, extension: string): readonly string[] =>
  !existsSync(root)
    ? []
    : readdirSync(root)
        .sort()
        .flatMap((dir) =>
          readdirSync(join(root, dir))
            .filter((file) => file.endsWith(extension))
            .sort()
            .map((file) => `${dir}/${file.slice(0, -extension.length)}`),
        );
const keysOf = (shelf: Readonly<Record<string, Readonly<Record<string, unknown>>>>): readonly string[] =>
  Object.entries(shelf).flatMap(([dir, entries]) => Object.keys(entries).map((name) => `${dir}/${name}`));
const hashOf = (key: string): string => filmSourceHash(readFileSync(join(CATALOGUE, 'svg', `${key}.svg`), 'utf8'));
const entryOf = <T,>(shelf: Readonly<Record<string, Readonly<Record<string, T>>>>, key: string): T | undefined => {
  const [dir = '', name = ''] = key.split('/');
  return shelf[dir]?.[name];
};

type Marker = { readonly cm: string; readonly tm: number };
type Animation = { readonly fr: number; readonly ip: number; readonly op: number; readonly markers?: readonly Marker[] };
const animationOf = (key: string): Animation => {
  const entries = unzipSync(new Uint8Array(readFileSync(join(CATALOGUE, 'films', `${key}.lottie`))));
  const path = Object.keys(entries).find((name) => name.startsWith('animations/'));
  if (path === undefined || entries['manifest.json'] === undefined) throw new Error(`${key} : paquet dotLottie incomplet`);
  return JSON.parse(strFromU8(entries[path] as Uint8Array)) as Animation;
};

const drawings = filesOf(join(CATALOGUE, 'svg'), '.svg');
const filmed = keysOf(index.films);
const missing = keysOf(index.sans);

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
    expect([...filesOf(join(CATALOGUE, 'films'), '.lottie')].sort()).toEqual([...filmed].sort());
  });

  test('chaque film est un dotLottie lisible, à la cadence de l’index, dont la boucle commence dans le film', () => {
    const broken = filmed.filter((key) => {
      const animation = animationOf(key);
      const loopFrom = entryOf(index.films, key)?.[1] ?? -1;
      const marked = animation.markers?.find((marker) => marker.cm === 'boucle')?.tm ?? 0;
      return animation.fr !== index.fps || animation.ip !== 0 || loopFrom < 0 || loopFrom >= animation.op || marked !== loopFrom;
    });
    expect(broken).toEqual([]);
  });

  test('chaque film est écrit dans le vocabulaire du format ouvert : ni coordonnée vide, ni clé inconnue, ni ressource (#22930)', () => {
    const refused = filmed.flatMap((key) => {
      const [refusal] = judgePackedFilm(new Uint8Array(readFileSync(join(CATALOGUE, 'films', `${key}.lottie`))));
      return refusal === undefined ? [] : [`${key} : ${refusal.reason} ${refusal.path}`];
    });
    expect(refused).toEqual([]);
  }, 120_000);

  test('chaque film porte l’empreinte que l’index annonce (celle qu’un client vérifie)', () => {
    const altered = filmed.filter((key) => filmDigest(new Uint8Array(readFileSync(join(CATALOGUE, 'films', `${key}.lottie`)))) !== entryOf(index.films, key)?.[2]);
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

  test('un film reste léger, et le catalogue de films tient dans son budget', () => {
    const sizes = filmed.map((key) => [key, readFileSync(join(CATALOGUE, 'films', `${key}.lottie`)).byteLength] as const);
    expect(sizes.filter(([, bytes]) => bytes > FILM_BUDGET).map(([key]) => key)).toEqual([]);
    expect(sizes.reduce((sum, [, bytes]) => sum + bytes, 0)).toBeLessThan(CATALOGUE_BUDGET);
  });
});
