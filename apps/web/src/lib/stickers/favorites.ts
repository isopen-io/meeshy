import { stickerCatalogueIdOf } from '@meeshy/shared/types/sticker-catalogue';
import { stickerPackTemplateId, type StickerPackDetail, type StickerPackItem } from '@meeshy/shared/types/sticker-pack';

import { safeLocalStorage } from '@/lib/storage';
import type { SafeStorage } from '@/lib/storage';

/**
 * LES FAVORIS DE LA FEUILLE DE STICKERS (#9070) — la jumelle web de
 * `StickerUsageStore` (iOS, `packages/MeeshySDK/.../StickerUsageStore.swift`).
 *
 * Un favori est un RENVOI : sa nature et son identifiant, jamais l'image.
 * Un sticker retiré de la bibliothèque ou du catalogue laisse une entrée sans
 * cible, simplement ignorée à l'affichage — la purger effacerait un favori
 * qu'une version suivante pourrait rendre. Le plus récemment épinglé est en
 * tête : un raccourci ne réordonne pas ce que l'auteur a construit.
 *
 * Stockés sur l'appareil (`localStorage`), comme iOS les garde dans ses
 * réglages locaux.
 */

export type StickerFavorite = {
  /**
   * `library` : un sticker de « Mes stickers » ; `mee` : un Mee ou un Meo ;
   * `template` (#22968) : un sticker du catalogue (`cat.<id>`) ou d'un pack
   * (`pack.<slug>.<clé>`), désigné par son `templateId` — la nature
   * `template` d'iOS (`StickerUsageEntry.Kind.template`).
   */
  readonly kind: 'library' | 'mee' | 'template';
  readonly value: string;
};

export const STICKER_FAVORITES_KEY = 'meeshy.sticker.favorites';

const KINDS: ReadonlySet<string> = new Set(['library', 'mee', 'template']);

const MEE_TEMPLATE_PREFIX = 'mee.';

/**
 * Le favori d'un sticker à gabarit. Un Mee reste un Mee (`mee.<id>` ⇒ son
 * identifiant), qu'on l'épingle depuis son onglet ou depuis le catalogue :
 * son étoile est la même partout.
 */
export const favoriteOfTemplate = (templateId: string): StickerFavorite =>
  templateId.startsWith(MEE_TEMPLATE_PREFIX)
    ? { kind: 'mee', value: templateId.slice(MEE_TEMPLATE_PREFIX.length) }
    : { kind: 'template', value: templateId };

const isEntry = (candidate: unknown): candidate is StickerFavorite =>
  typeof candidate === 'object' &&
  candidate !== null &&
  KINDS.has(String(Reflect.get(candidate, 'kind'))) &&
  typeof Reflect.get(candidate, 'value') === 'string' &&
  Reflect.get(candidate, 'value') !== '';

const same = (a: StickerFavorite, b: StickerFavorite): boolean => a.kind === b.kind && a.value === b.value;

/** Un sticker du catalogue (`cat.<id>`) est-il épinglé ? — « Favoris » ne charge le catalogue que dans ce cas. */
export const hasCatalogueFavorite = (list: readonly StickerFavorite[]): boolean =>
  list.some((entry) => entry.kind === 'template' && stickerCatalogueIdOf(entry.value) !== null);

/** Les stickers épinglés d'un pack installé, dans l'ordre du pack. */
export const pinnedPackItems = (pack: Pick<StickerPackDetail, 'slug' | 'items'>, list: readonly StickerFavorite[]): readonly StickerPackItem[] =>
  pack.items.filter((item) => isFavorite(list, favoriteOfTemplate(stickerPackTemplateId(pack.slug, item.key))));

export function parseFavorites(raw: string | null): readonly StickerFavorite[] {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isEntry).map((entry) => ({ kind: entry.kind, value: entry.value })) : [];
  } catch {
    return [];
  }
}

export const isFavorite = (list: readonly StickerFavorite[], entry: StickerFavorite): boolean => list.some((item) => same(item, entry));

/** Épingler place en tête ; ré-épingler retire. */
export const toggleFavorite = (list: readonly StickerFavorite[], entry: StickerFavorite): readonly StickerFavorite[] =>
  isFavorite(list, entry) ? list.filter((item) => !same(item, entry)) : [entry, ...list];

export const readFavorites = (storage: SafeStorage = safeLocalStorage()): readonly StickerFavorite[] =>
  parseFavorites(storage.getItem(STICKER_FAVORITES_KEY));

export function writeFavorites(list: readonly StickerFavorite[], storage: SafeStorage = safeLocalStorage()): void {
  storage.setItem(STICKER_FAVORITES_KEY, JSON.stringify(list));
}
