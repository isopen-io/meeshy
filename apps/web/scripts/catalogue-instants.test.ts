/**
 * LE TÉMOIN DE L'INDEX DES INSTANTS DU CATALOGUE (#23589) — `instants.json`
 * dit, pour chaque dessin qui écrit sa donnée, quelles lignes il réécrit et
 * dans quel style. Ce témoin le confronte au catalogue et aux polices servies.
 *
 * Le remède est toujours la même commande : `bun scripts/catalogue-instants.ts`.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { StickerCatalogueEntry } from '@meeshy/shared/types/sticker-catalogue';
import { STICKER_INSTANT_MAX_DATA } from '@meeshy/shared/types/sticker-instant-tabs';
import {
  STICKER_CATALOGUE_INSTANTS_VERSION,
  catalogueInstantSlots,
  type CatalogueInstantIndex,
} from '@meeshy/shared/types/sticker-catalogue-instants';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));
const index = JSON.parse(readFileSync(join(CATALOGUE, 'instants.json'), 'utf8')) as CatalogueInstantIndex;
const entries = (JSON.parse(readFileSync(join(CATALOGUE, 'core.json'), 'utf8')) as { readonly stickers: readonly StickerCatalogueEntry[] }).stickers;
const byId = new Map(entries.map((entry) => [entry.id, entry]));
const items = Object.entries(index.items);

describe('l’index des Instants du catalogue', () => {
  test('il est à la version que lisent les clients', () => {
    expect(index.v).toBe(STICKER_CATALOGUE_INSTANTS_VERSION);
    expect(index.box).toBe(240);
  });

  test('chaque Instant est un dessin du catalogue qui déclare une donnée', () => {
    const strays = items.filter(([id]) => byId.get(id)?.r !== 'svg' || byId.get(id)?.d === undefined).map(([id]) => id);
    expect(strays).toEqual([]);
  });

  test('chaque Instant a une à trois données, et chaque ligne a sa police servie', () => {
    const wrong = items.filter(([, item]) => {
      const slots = catalogueInstantSlots(item);
      return slots.length === 0 || slots.length > STICKER_INSTANT_MAX_DATA || item.lines.some((line) => index.fonts[line.font] === undefined);
    });
    expect(wrong.map(([id]) => id)).toEqual([]);
    const missing = Object.values(index.fonts).filter((font) => !existsSync(join(CATALOGUE, font.file)));
    expect(missing).toEqual([]);
  });

  test('le texte par défaut d’une ligne est dit par le titre du sticker', () => {
    const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase('fr').replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
    const unsaid = items.flatMap(([id, item]) =>
      catalogueInstantSlots(item)
        .filter((slot) => !fold(byId.get(id)?.t ?? '').includes(fold(slot.text)))
        .map((slot) => `${id} ${slot.slot}=${slot.text}`),
    );
    expect(unsaid).toEqual([]);
  });

  test('la donnée qui vit (l’heure) est relue sur des dessins qui écrivent une heure', () => {
    expect(items.some(([, item]) => item.lines.some((line) => line.datum === 'heure'))).toBe(true);
  });
});
