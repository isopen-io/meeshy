/**
 * LES ALIAS DES STICKERS (#23999, #24015) — la norme du 2026-12-15 nomme chaque sticker `créateur.pack.clé`
 * (`meeshy.humour.fou-rire`) et range le catalogue en packs THÉMATIQUES de 30 à 60. Les noms d'hier ne
 * meurent pas : un message déjà envoyé, un favori, un pack installé ou un ancien client les citent encore.
 * La table d'alias, générée par `tools/stickers-generateurs/packs-thematiques/decoupage.ts`
 * (`design/sticker-packs/aliases.json`) et servie par `GET /api/v1/sticker-packs/aliases`, les traduit :
 *
 * - un ancien PACK (`meeshy-fait-main`) → les packs qui l'ont remplacé (`amour`, `humour`, …) ;
 * - un ancien STICKER, sous chacune de ses formes d'hier — son id de catalogue (`fait-main.combo-fiche-0`),
 *   son gabarit (`cat.fait-main.combo-fiche-0`, `mee.mee-coucou`), sa référence de pack
 *   (`meeshy-fait-main/combo-fiche-0`, `pack.meeshy-fait-main.combo-fiche-0`) → `{ pack, key }`.
 *
 * Une identité d'AUJOURD'HUI (`humour/combo-fiche-0`, `meeshy.humour.combo-fiche-0`) se rend elle-même : un
 * lecteur passe tout ce qu'il garde par `resolveStickerIdentity` sans savoir de quelle époque il date. Une
 * forme qu'il ne reconnaît pas, ou un ancien id que la table ne porte pas, rend `null` — jamais une
 * supposition. La version d'un manifeste reste immuable : un message qui cite `meeshy-fait-main@4` se lit
 * toujours dans CETTE version ; l'alias sert à ce qui désigne un sticker sans version (favoris, récents,
 * gabarits, choix d'installation).
 *
 * Les miroirs : `StickerPackAliases.swift` (SDK iOS), `StickerPackAliases.kt` (Android), qui rejouent
 * `fixtures/sticker-pack-aliases/sticker-pack-aliases.vectors.json`.
 */
import { PACK_SLUG_PATTERN } from './content-pack.js';
import { STICKER_ITEM_KEY_PATTERN } from './sticker-pack.js';

/** La sorte d'un sticker, DÉCLARÉE par le catalogue et le manifeste (#23999). */
export const STICKER_SORTS = ['fixed', 'animated', 'instant', 'live'] as const;
export type StickerSort = (typeof STICKER_SORTS)[number];
export const isStickerSort = (value: unknown): value is StickerSort => typeof value === 'string' && (STICKER_SORTS as readonly string[]).includes(value);

/** `créateur.pack.clé` : trois segments en minuscules, chiffres et tirets. */
export const STICKER_CANONICAL_ID_PATTERN = /^([a-z0-9-]{2,32})\.([a-z0-9-]{2,32})\.([a-z0-9-]{1,48})$/;

export type StickerItemAddress = { readonly pack: string; readonly key: string };
export type StickerCanonicalId = StickerItemAddress & { readonly publisher: string };

export type StickerPackAlias = { readonly dir: string; readonly successors: readonly string[] };

export type StickerPackAliases = {
  readonly version: 1;
  readonly publisher: string;
  readonly packs: Readonly<Record<string, StickerPackAlias>>;
  readonly items: Readonly<Record<string, string>>;
};

/** Les préfixes des gabarits d'hier : ils ne sont pas des créateurs, et passent avant la forme canonique. */
const CATALOGUE_TEMPLATE = 'cat.';
const PACK_TEMPLATE = 'pack.';
const MEE_TEMPLATE = 'mee.';
/** Les dossiers que `mee.<nom>` désignait : Mee, Meo et Mee & Meo. */
const MEE_DIRS = ['mee', 'meo', 'mee-et-meo'] as const;

const isSlug = (value: string): boolean => value.length > 0 && value.length <= 32 && PACK_SLUG_PATTERN.test(value);
const isKey = (value: string): boolean => value.length > 0 && value.length <= 48 && STICKER_ITEM_KEY_PATTERN.test(value);
const hasOwn = (record: object, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const canonicalStickerId = (address: StickerCanonicalId): string => `${address.publisher}.${address.pack}.${address.key}`;

export function parseCanonicalStickerId(value: string): StickerCanonicalId | null {
  const match = STICKER_CANONICAL_ID_PATTERN.exec(value);
  if (match === null) return null;
  const [, publisher, pack, key] = match as unknown as [string, string, string, string];
  return isSlug(publisher) && isSlug(pack) && isKey(key) ? { publisher, pack, key } : null;
}

/** Lit une table servie ou gardée ; `null` si elle n'a pas la forme d'une table d'alias. */
export function parseStickerPackAliases(input: unknown): StickerPackAliases | null {
  if (!isRecord(input) || input.version !== 1 || typeof input.publisher !== 'string' || !isRecord(input.packs) || !isRecord(input.items)) return null;
  const packs = Object.entries(input.packs).flatMap(([slug, alias]) => {
    if (!isRecord(alias) || typeof alias.dir !== 'string' || !Array.isArray(alias.successors)) return [];
    const successors = alias.successors.filter((successor): successor is string => typeof successor === 'string' && isSlug(successor));
    return isSlug(slug) && successors.length > 0 ? [[slug, { dir: alias.dir, successors }] as const] : [];
  });
  const items = Object.entries(input.items).flatMap(([id, target]) => (typeof target === 'string' && addressOf(target) !== null ? [[id, target] as const] : []));
  return { version: 1, publisher: input.publisher, packs: Object.fromEntries(packs), items: Object.fromEntries(items) };
}

/** `pack/clé` → l'adresse, ou `null` si ce n'en est pas une. */
function addressOf(identity: string): StickerItemAddress | null {
  const parts = identity.split('/');
  if (parts.length !== 2) return null;
  const [pack, key] = parts as [string, string];
  return isSlug(pack) && isKey(key) ? { pack, key } : null;
}

const itemOf = (aliases: StickerPackAliases, catalogueId: string): StickerItemAddress | null =>
  hasOwn(aliases.items, catalogueId) ? addressOf(aliases.items[catalogueId]!) : null;

/** Une référence de pack : traduite si son pack est un ancien pack, elle-même sinon. */
function packReference(aliases: StickerPackAliases, address: StickerItemAddress): StickerItemAddress | null {
  if (!hasOwn(aliases.packs, address.pack)) return address;
  return itemOf(aliases, `${aliases.packs[address.pack]!.dir}.${address.key}`);
}

/**
 * Ce que désigne aujourd'hui un sticker nommé sous n'importe laquelle de ses formes, d'hier ou d'aujourd'hui ;
 * `null` pour une forme inconnue ou un ancien id absent de la table.
 */
export function resolveStickerIdentity(aliases: StickerPackAliases, identity: string): StickerItemAddress | null {
  if (identity.includes('/')) {
    const address = addressOf(identity);
    return address === null ? null : packReference(aliases, address);
  }
  if (identity.startsWith(CATALOGUE_TEMPLATE)) return itemOf(aliases, identity.slice(CATALOGUE_TEMPLATE.length));
  if (identity.startsWith(PACK_TEMPLATE)) {
    const rest = identity.slice(PACK_TEMPLATE.length);
    const dot = rest.indexOf('.');
    return dot === -1 ? null : resolveStickerIdentity(aliases, `${rest.slice(0, dot)}/${rest.slice(dot + 1)}`);
  }
  const catalogued = itemOf(aliases, identity);
  if (catalogued !== null) return catalogued;
  if (identity.startsWith(MEE_TEMPLATE)) {
    const name = identity.slice(MEE_TEMPLATE.length);
    return MEE_DIRS.map((dir) => itemOf(aliases, `${dir}.${name}`)).find((address) => address !== null) ?? null;
  }
  const canonical = parseCanonicalStickerId(identity);
  return canonical === null ? null : { pack: canonical.pack, key: canonical.key };
}

/** Les packs qui portent aujourd'hui ce que `slug` portait : ses successeurs pour un ancien pack, lui-même sinon. */
export function stickerPackSuccessors(aliases: StickerPackAliases, slug: string): readonly string[] {
  if (!isSlug(slug)) return [];
  return hasOwn(aliases.packs, slug) ? aliases.packs[slug]!.successors : [slug];
}

/** Vrai si `slug` est un pack d'hier, remplacé par d'autres. */
export const isAliasedStickerPack = (aliases: StickerPackAliases, slug: string): boolean => hasOwn(aliases.packs, slug);
