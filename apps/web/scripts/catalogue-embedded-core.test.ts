/**
 * LE TÉMOIN DU NOYAU DE STICKERS EMBARQUÉ (#23101) — les applications copient
 * dans leur paquet les fichiers que `embedded-core.json` désigne. Ce témoin
 * rougit quand la liste ne tient plus ses 3 Mo par forme, désigne un fichier
 * absent ou un sticker qui n'a plus le droit d'y être, ou annonce un poids
 * que le disque ne confirme plus.
 *
 * Le remède : `bun scripts/catalogue-embedded-core.ts`.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { StickerCatalogueEntry } from '@meeshy/shared/types/sticker-catalogue';
import {
  STICKER_EMBEDDED_CORE_BUDGET_BYTES,
  STICKER_EMBEDDED_CORE_FILE,
  isStickerEmbeddedCoreEligible,
  stickerEmbeddedCoreAssets,
} from '@meeshy/shared/utils/sticker-embedded-core';

import { embeddedCoreBytesOnDisk, type EmbeddedCore } from './sticker-lottie/embedded-core-index';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));
const published = JSON.parse(readFileSync(join(CATALOGUE, STICKER_EMBEDDED_CORE_FILE), 'utf8')) as EmbeddedCore;
const entries = new Map(
  (JSON.parse(readFileSync(join(CATALOGUE, 'core.json'), 'utf8')) as { readonly stickers: readonly StickerCatalogueEntry[] }).stickers.map((entry) => [entry.id, entry]),
);
const onDisk = embeddedCoreBytesOnDisk(CATALOGUE, published);

const withinOnePercent = (announced: number, measured: number): boolean => Math.abs(announced - measured) <= measured * 0.01;

describe('le noyau de stickers embarqué', () => {
  test('tient ses 3 Mo par forme, mesurés sur le disque', () => {
    expect(published.budget).toBe(STICKER_EMBEDDED_CORE_BUDGET_BYTES);
    expect(onDisk.svg).toBeLessThanOrEqual(STICKER_EMBEDDED_CORE_BUDGET_BYTES);
    expect(onDisk.film).toBeLessThanOrEqual(STICKER_EMBEDDED_CORE_BUDGET_BYTES);
  });

  test('un sticker de plus ferait rougir la garde : le budget est rempli et il mord', () => {
    const complete = (entry: StickerCatalogueEntry): boolean => {
      const assets = stickerEmbeddedCoreAssets(entry);
      return [...assets.svg, ...assets.film].every((path) => existsSync(join(CATALOGUE, path)));
    };
    const outside = [...entries.values()].find(
      (entry) => isStickerEmbeddedCoreEligible(entry) && complete(entry) && !published.stickers.some((sticker) => sticker.id === entry.id),
    );
    expect(outside).toBeDefined();
    const assets = stickerEmbeddedCoreAssets(outside!);
    const heavier = embeddedCoreBytesOnDisk(CATALOGUE, { ...published, stickers: [...published.stickers, { id: outside!.id, ...assets }] });
    expect(heavier.svg > STICKER_EMBEDDED_CORE_BUDGET_BYTES || heavier.film > STICKER_EMBEDDED_CORE_BUDGET_BYTES).toBe(true);
  });

  test('annonce le poids que le disque mesure', () => {
    expect(withinOnePercent(published.bytes.svg, onDisk.svg)).toBe(true);
    expect(withinOnePercent(published.bytes.film, onDisk.film)).toBe(true);
  });

  test('ne nomme que des stickers validés du catalogue, chacun avec toutes ses formes', () => {
    const refused = published.stickers.filter((sticker) => {
      const entry = entries.get(sticker.id);
      if (entry === undefined || !isStickerEmbeddedCoreEligible(entry)) return true;
      const assets = stickerEmbeddedCoreAssets(entry);
      return JSON.stringify(assets) !== JSON.stringify({ svg: sticker.svg, film: sticker.film });
    });
    expect(refused.map((sticker) => sticker.id)).toEqual([]);
  });

  test('chaque fichier désigné existe', () => {
    const files = [...published.shared.svg, ...published.shared.film, ...published.stickers.flatMap((sticker) => [...sticker.svg, ...sticker.film])];
    expect(files.filter((path) => !existsSync(join(CATALOGUE, path)))).toEqual([]);
  });

  test('chaque humeur a de quoi servir « Pour toi » dès le premier lancement', () => {
    const moods = new Set(published.stickers.map((sticker) => entries.get(sticker.id)?.m));
    const catalogueMoods = new Set([...entries.values()].filter(isStickerEmbeddedCoreEligible).map((entry) => entry.m));
    expect([...catalogueMoods].filter((mood) => !moods.has(mood))).toEqual([]);
  });
});
