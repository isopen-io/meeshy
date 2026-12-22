/**
 * LE TÉMOIN DES WEBP DU CATALOGUE (#23144, #23145) — les stickers sans film se
 * servent en WebP, rendus depuis leur SVG par `catalogue-webp.ts`. Ce témoin
 * lit l'index (`catalogue-webp.json`), les dessins et le magasin de la
 * passerelle, et rougit quand ils ne racontent plus la même chose :
 *
 * - l'index couvre EXACTEMENT les dessins sans film de `films-sans.json`, et
 *   leur compte reste celui mesuré (407) ;
 * - chaque WebP sort du dessin d'aujourd'hui (empreinte du SVG) ;
 * - chaque fichier est au magasin sous son adresse, intact, admis par le juge
 *   de la décision, et montre un dessin (sa première image n'est pas vide) ;
 * - ce qu'un lecteur qui aurait tout vu télécharge reste sous son plafond.
 *
 * Le remède est toujours la même commande, qui rend, confronte et écrit :
 * `bun scripts/sticker-webp/catalogue-webp.ts --only <dossier> --ids <nom>,<nom>`.
 */
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PACK_LANGUAGES } from '@meeshy/shared/types/content-pack';
import { judgeStickerWebp } from '@meeshy/shared/utils/sticker-webp-format';

import { readFilmIndex } from '../sticker-lottie/film-index';
import { firstFrameInk } from './encode';
import { catalogueWebpCount, catalogueWebpSources } from './sources';
import { CATALOGUE_WEBP_SIZE, catalogueWebpAsset, catalogueWebpReaderBytes, readCatalogueWebpIndex, type CatalogueWebpEntry } from './webp-index';

const CATALOGUE = fileURLToPath(new URL('../../public/stickers/catalogue', import.meta.url));
const STORE = fileURLToPath(new URL('../../../../services/gateway/assets/packs', import.meta.url));
/**
 * Ce qu'un lecteur qui aurait vu TOUS ces stickers télécharge en WebP, dans sa
 * langue. Mesuré à 65,18 Mio le 2026-12-11 (en, la plus lourde) ; le plafond
 * garde la marge d'un dossier de moqueurs de plus (5,6 Mio), jamais celle d'un
 * encodage deux fois plus lourd.
 */
const READER_BUDGET = 71 * 1024 * 1024;
/**
 * La part de la toile que couvre la première image : 8,29 % pour le plus
 * maigre des dessins le 2026-12-11 (`moqueurs/ar/non-point-lasercut`), la
 * moitié pour plancher. Un tracé caché au départ en couvrait 0 à 2,5 % avant
 * `restReference`, et un lecteur qui ne lit pas l'animation n'y voyait rien.
 */
const INK_FLOOR = 0.04;
/**
 * Le délai du témoin d'encre, mesuré (#25706). Il décode la première image de
 * chaque fichier distinct (383 pour 407 entrées le 2026-12-22) par sharp, le
 * décodeur que la passerelle sert : 9 à 10 ms de processeur chacun, soit 3,5 à
 * 4,1 s de calcul qu'aucun parallélisme ne raccourcit sur un poste saturé.
 * Mesuré sur 4 vCPU : 4,1 s à une charge de 16, 7,0 s à 18, et le délai par
 * défaut de `bun test` (5 s) rougissait 5 fois sur 5 sous charge. Le plafond
 * tient un ralentissement de 7 fois le calcul seul, et garde un blocage du
 * décodeur visible.
 */
const INK_TIMEOUT_MS = 30_000;

const index = readCatalogueWebpIndex();
const stickers: readonly CatalogueWebpEntry[] = index?.stickers ?? [];
const { sources, refused } = catalogueWebpSources(readFilmIndex(CATALOGUE).sans);
const keyOf = (item: Pick<CatalogueWebpEntry, 'id' | 'lang'>): string => `${item.id} ${item.lang}`;
const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

type Stored = { readonly key: string; readonly file: { readonly bytes: Uint8Array; readonly digest: string } | null };

/** Chaque fichier est lu et haché UNE fois, et chaque témoin relit ce qui en a été retenu. */
const stored: readonly Stored[] = stickers.map((entry) => {
  const path = join(STORE, catalogueWebpAsset(entry));
  const bytes = existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
  return { key: keyOf(entry), file: bytes === null ? null : { bytes, digest: sha256(bytes) } };
});

describe('les WebP du catalogue — l’index, les dessins et le magasin racontent la même chose', () => {
  test('l’index existe, et chaque entrée de films-sans.json a un dessin à rendre', () => {
    expect(index === null ? 'index absent : bun scripts/sticker-webp/catalogue-webp.ts' : 'présent').toBe('présent');
    expect(refused).toEqual([]);
  });

  test('les dessins sans film sont 407, dossier par dossier : tout écart se chiffre', () => {
    expect(catalogueWebpCount(sources)).toEqual({ total: 407, expected: 407, gaps: [] });
    expect(index?.count).toBe(sources.length);
  });

  test('l’index couvre exactement les dessins sans film, une variante par langue dessinée', () => {
    const indexed = new Set(stickers.map(keyOf));
    const drawn = new Set(sources.map(keyOf));
    expect(sources.map(keyOf).filter((key) => !indexed.has(key))).toEqual([]);
    expect(stickers.map(keyOf).filter((key) => !drawn.has(key))).toEqual([]);
  });

  test('chaque WebP sort du dessin d’aujourd’hui : un SVG changé sans nouveau rendu rougit', () => {
    const svgOf = new Map(sources.map((source) => [keyOf(source), source.svg]));
    const stale = stickers.filter((entry) => {
      const svg = svgOf.get(keyOf(entry));
      return svg !== undefined && sha256(readFileSync(join(CATALOGUE, svg), 'utf8')) !== entry.svg;
    });
    expect(stale.map(keyOf)).toEqual([]);
  });

  test('chaque fichier est au magasin sous son adresse, intact, au poids et au nombre d’images de l’index', () => {
    const problems = stickers.flatMap((entry, at) => {
      const file = stored[at]?.file ?? null;
      if (file === null) return [`${keyOf(entry)} : ${catalogueWebpAsset(entry)} absent du magasin`];
      const { bytes, digest } = file;
      if (digest !== entry.sha256) return [`${keyOf(entry)} : ${catalogueWebpAsset(entry)} n’a pas l’empreinte de l’index`];
      if (bytes.byteLength !== entry.bytes) return [`${keyOf(entry)} : ${bytes.byteLength} octets au lieu de ${entry.bytes}`];
      const verdict = judgeStickerWebp(bytes);
      if (!verdict.ok) return [`${keyOf(entry)} : refusé (${verdict.refusals.map((refusal) => refusal.reason).join(', ')})`];
      const { width, height, frames } = verdict.image;
      return width === CATALOGUE_WEBP_SIZE && height === CATALOGUE_WEBP_SIZE && frames === entry.frames ? [] : [`${keyOf(entry)} : ${width} × ${height}, ${frames} images`];
    });
    expect(problems).toEqual([]);
  });

  test(
    'chaque WebP montre un dessin : sa première image n’est pas vide',
    async () => {
      const distinct = new Map(stored.flatMap(({ file }) => (file === null ? [] : [[file.digest, file.bytes] as const])));
      const inkOf = new Map(await Promise.all([...distinct].map(async ([digest, bytes]) => [digest, await firstFrameInk(bytes)] as const)));
      const inks = stored.map(({ key, file }) => ({ key, ink: file === null ? 0 : inkOf.get(file.digest) ?? 0 }));
      expect(inks.filter((item) => item.ink < INK_FLOOR).map((item) => `${item.key} : ${(item.ink * 100).toFixed(2)} %`)).toEqual([]);
    },
    INK_TIMEOUT_MS,
  );

  test('ce qu’un lecteur qui aurait tout vu télécharge, dans sa langue, reste sous le plafond', () => {
    const heaviest = Math.max(...PACK_LANGUAGES.map((language) => catalogueWebpReaderBytes(stickers, language)));
    expect(heaviest).toBeLessThanOrEqual(READER_BUDGET);
  });
});
