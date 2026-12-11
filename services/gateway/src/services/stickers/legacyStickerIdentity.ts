/**
 * LES IDENTITÉS HÉRITÉES D'UN STICKER, traduites en référence (#23142, décision #23141 § 8).
 *
 * Avant la référence, un sticker se nommait de sept façons : un glyphe, un gabarit nu, `mee.<id>`,
 * `cat.<dossier>.<nom>`, `pack.<slug>.<clé>`, l'identifiant de LIGNE d'un sticker de bibliothèque, et rien
 * pour KLIPY. Ce module les traduit en `StickerRef`, à la version COURANTE du pack :
 *  - `mee.<id>` et `cat.<dossier>.<nom>` par la table générée (`legacy-sticker-identities.json`, C2b ;
 *    C3 y ajoutera les gabarits) — elle ne quitte JAMAIS la passerelle ;
 *  - `pack.<slug>.<clé>` par le manifeste courant de ce pack ;
 *  - un glyphe par sa clé d'emoji ;
 *  - un sticker de bibliothèque par son `publicId`, pour son PROPRIÉTAIRE seulement : la ligne d'un autre
 *    compte rend `null`, exactement comme une ligne inconnue — aucune existence révélée.
 *
 * Une identité qu'il ne sait pas traduire rend `null`, et elle est COMPTÉE, jamais tue. La route
 * `POST /api/v1/stickers/legacy-identities` sert la migration UNIQUE des favoris et des récents des trois
 * clients ; G5a et G5b (la normalisation et la migration des messages) réutilisent
 * `translateLegacyStickerIdentity`.
 *
 * Les clés de la route sont celles que les clients rangent déjà (`StickerUsageEntry.id` sur iOS) :
 * `emoji:<glyphe>`, `template:<gabarit>`, `mee:<id>`, `catalogue:cat.<dossier>.<nom>`, `library:<id de ligne>`.
 */
import {
  emojiStickerKey,
  isFilledStickerText,
  STICKER_REF_LIMITS,
  type PackStickerRef,
  type StickerRef,
} from '@meeshy/shared/types/sticker-ref';
import legacyTable from './legacy-sticker-identities.json';
import type { StickerPackRevisionFile, StickerPackRevisions } from './StickerPackRevisions';

/** Au plus autant de clés par appel : une migration se fait par lots, jamais d'un trait. */
export const LEGACY_IDENTITY_BATCH_MAX = 200;

/** Une clé de client plus longue n'est pas une identité : elle est refusée avant toute lecture. */
const LEGACY_KEY_MAX_LENGTH = 256;

/** L'emoji de repli d'un sticker de bibliothèque qui n'a pas de description publiable. */
export const LIBRARY_STICKER_FALLBACK_ALT = '🖼️';

export type LegacyStickerIdentity =
  | { readonly family: 'emoji'; readonly glyph: string }
  /** Un gabarit, au sens du descripteur hérité (`MessageSticker.templateId`) : `mee.*`, `cat.*`, `pack.*` ou un gabarit nu. */
  | { readonly family: 'template'; readonly templateId: string }
  /** L'identifiant de LIGNE d'un sticker de bibliothèque (`MessageSticker.stickerId`, ObjectId). */
  | { readonly family: 'library'; readonly stickerId: string };

/** Ce que la traduction lit d'un sticker de bibliothèque possédé. */
export type OwnedLibrarySticker = { readonly publicId: string | null; readonly description: string | null };

export type LegacyStickerIdentityDeps = {
  readonly revisions: Pick<StickerPackRevisions, 'current'>;
  /** Le sticker de LIGNE `rowId` s'il appartient à `ownerId`, vivant et non retiré ; sinon `null`. */
  readonly findOwnedSticker: (ownerId: string, rowId: string) => Promise<OwnedLibrarySticker | null>;
  /** La table des anciennes identités ; la table générée par défaut. */
  readonly table?: ReadonlyMap<string, PackItemAddress>;
};

type PackItemAddress = { readonly pack: string; readonly key: string };

const OBJECT_ID = /^[0-9a-f]{24}$/i;

const isPackItemAddress = (value: unknown): value is PackItemAddress =>
  typeof value === 'object' && value !== null &&
  typeof (value as { pack?: unknown }).pack === 'string' && typeof (value as { key?: unknown }).key === 'string';

/** La table générée, relue sur la forme : une entrée malformée n'existe pas. */
const GENERATED_TABLE: ReadonlyMap<string, PackItemAddress> = new Map(
  Object.entries((legacyTable as { readonly identities?: Readonly<Record<string, unknown>> }).identities ?? {}).filter(
    (entry): entry is [string, PackItemAddress] => isPackItemAddress(entry[1]),
  ),
);

const KEY_FAMILIES: Readonly<Record<string, (value: string) => LegacyStickerIdentity | null>> = {
  emoji: (glyph) => ({ family: 'emoji', glyph }),
  template: (templateId) => ({ family: 'template', templateId }),
  mee: (id) => ({ family: 'template', templateId: `mee.${id}` }),
  catalogue: (templateId) => (templateId.startsWith('cat.') ? { family: 'template', templateId } : null),
  library: (stickerId) => (OBJECT_ID.test(stickerId) ? { family: 'library', stickerId: stickerId.toLowerCase() } : null),
};

/** Lit une clé de client (`<famille>:<valeur>`) ; `null` pour une forme inconnue. */
export function readLegacyIdentityKey(key: unknown): LegacyStickerIdentity | null {
  if (typeof key !== 'string' || key.length === 0 || key.length > LEGACY_KEY_MAX_LENGTH) return null;
  const colon = key.indexOf(':');
  if (colon <= 0) return null;
  const family = KEY_FAMILIES[key.slice(0, colon)];
  const value = key.slice(colon + 1);
  return family === undefined || value.length === 0 ? null : family(value);
}

type CurrentRevisions = (slug: string) => Promise<StickerPackRevisionFile | null>;

/** Les manifestes courants, lus une fois par lot : cent favoris du même pack ne relisent pas cent fois. */
const memoizedCurrent = (revisions: Pick<StickerPackRevisions, 'current'>): CurrentRevisions => {
  const seen = new Map<string, Promise<StickerPackRevisionFile | null>>();
  return (slug) => {
    const known = seen.get(slug);
    if (known !== undefined) return known;
    const loading = revisions.current(slug);
    seen.set(slug, loading);
    return loading;
  };
};

async function packRefAt(current: CurrentRevisions, address: PackItemAddress): Promise<PackStickerRef | null> {
  const file = await current(address.pack);
  const item = file?.manifest.items.find((candidate) => candidate.key === address.key);
  if (file === null || file === undefined || item === undefined) return null;
  return { kind: 'pack', pack: file.manifest.pack, rev: file.manifest.rev, key: item.key, alt: item.alt };
}

/** `pack.<slug>.<clé>` : le slug et la clé, coupés au premier point après le préfixe ; la clé ne porte pas de point. */
const thirdPartyAddress = (templateId: string): PackItemAddress | null => {
  const rest = templateId.slice('pack.'.length);
  const dot = rest.indexOf('.');
  if (dot <= 0 || dot === rest.length - 1) return null;
  return { pack: rest.slice(0, dot), key: rest.slice(dot + 1) };
};

const templateAddress = (table: ReadonlyMap<string, PackItemAddress>, templateId: string): PackItemAddress | null =>
  table.get(templateId) ?? (templateId.startsWith('pack.') ? thirdPartyAddress(templateId) : null);

async function libraryRef(deps: LegacyStickerIdentityDeps, ownerId: string | null, stickerId: string): Promise<StickerRef | null> {
  if (ownerId === null) return null;
  const owned = await deps.findOwnedSticker(ownerId, stickerId);
  if (owned === null || owned.publicId === null) return null;
  const alt = owned.description !== null && isFilledStickerText(owned.description, STICKER_REF_LIMITS.maxAltLength)
    ? owned.description
    : LIBRARY_STICKER_FALLBACK_ALT;
  return { kind: 'user', id: owned.publicId, alt };
}

async function translateWith(
  deps: LegacyStickerIdentityDeps,
  current: CurrentRevisions,
  identity: LegacyStickerIdentity,
  ownerId: string | null,
): Promise<StickerRef | null> {
  switch (identity.family) {
    case 'emoji': {
      const key = emojiStickerKey(identity.glyph);
      return key === null ? null : { kind: 'emoji', key };
    }
    case 'template': {
      const address = templateAddress(deps.table ?? GENERATED_TABLE, identity.templateId);
      return address === null ? null : packRefAt(current, address);
    }
    case 'library':
      return libraryRef(deps, ownerId, identity.stickerId);
  }
}

/**
 * Traduit UNE identité héritée en référence, à la version courante. `ownerId` : le compte qui la
 * demande — seul le propriétaire d'un sticker de bibliothèque le retrouve.
 */
export function translateLegacyStickerIdentity(
  deps: LegacyStickerIdentityDeps,
  identity: LegacyStickerIdentity,
  ownerId: string | null,
): Promise<StickerRef | null> {
  return translateWith(deps, memoizedCurrent(deps.revisions), identity, ownerId);
}

export type LegacyIdentitiesTranslation = {
  /** Une référence par clé, dans l'ordre des clés ; `null` pour ce qui ne se traduit pas. */
  readonly refs: readonly (StickerRef | null)[];
  /** Combien de clés n'ont rien rendu : la migration les compte, jamais en silence. */
  readonly unknown: number;
};

/** Traduit un lot de clés de client, dans leur ordre. L'appelant borne le lot (`LEGACY_IDENTITY_BATCH_MAX`). */
export async function translateLegacyIdentityKeys(
  deps: LegacyStickerIdentityDeps,
  input: { readonly ownerId: string | null; readonly keys: readonly unknown[] },
): Promise<LegacyIdentitiesTranslation> {
  const current = memoizedCurrent(deps.revisions);
  const refs = await Promise.all(
    input.keys.map(async (key) => {
      const identity = readLegacyIdentityKey(key);
      return identity === null ? null : translateWith(deps, current, identity, input.ownerId);
    }),
  );
  return { refs, unknown: refs.filter((ref) => ref === null).length };
}
