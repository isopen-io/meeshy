/**
 * Les DONNÉES des témoins du registre officiel des packs de stickers (#23143,
 * #23144) : des manifestes de version que `readStickerPackRevision` admet, leur
 * entrée de registre et le magasin adressé par contenu qui les garde.
 *
 * Un manifeste est sérialisé UNE fois : ses octets sont ceux du magasin, son
 * empreinte celle que le registre grave — un témoin compare ce que la route
 * sert à CES octets, jamais à une resérialisation.
 */
import { createHash } from 'node:crypto';
import type { PackAssetRef } from '@meeshy/shared/types/content-pack';
import { MEESHY_PUBLISHER } from '@meeshy/shared/types/pack-publisher';

export const sha256Hex = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');

/** L'empreinte d'un actif fictif, déterministe par graine. */
export const assetSha = (seed: string): string => sha256Hex(`actif:${seed}`);

type ItemSeed = { readonly key: string; readonly variants: readonly { readonly lang: string; readonly format: 'lottie' | 'webp'; readonly seed: string }[] };

const itemOf = ({ key, variants }: ItemSeed) => ({
  key,
  titles: { fr: `Titre ${key}`, en: `Title ${key}` },
  alt: '🙂',
  meaning: { keywords: { fr: [key] } },
  variants: variants.map(({ lang, format, seed }) => ({ lang, format, sha256: assetSha(seed), bytes: format === 'lottie' ? 6144 : 30720 })),
});

/** Trois items (le plancher d'un pack) : deux films pour tout le monde, et une image qui a une variante française. */
export const DEFAULT_ITEMS: readonly ItemSeed[] = [
  { key: 'coucou', variants: [{ lang: '*', format: 'lottie', seed: 'coucou' }] },
  {
    key: 'bravo',
    variants: [
      { lang: 'fr', format: 'webp', seed: 'bravo-fr' },
      { lang: '*', format: 'webp', seed: 'bravo' },
    ],
  },
  { key: 'merci', variants: [{ lang: '*', format: 'lottie', seed: 'merci' }] },
];

export type StickerManifestSeed = { readonly pack: string; readonly rev: number; readonly items?: readonly ItemSeed[]; readonly name?: string };

/** Un manifeste de version admis, publié par Meeshy : ses octets tels que le magasin les garde. */
export const stickerManifestBytes = ({ pack, rev, items = DEFAULT_ITEMS, name = 'Coucou' }: StickerManifestSeed): Buffer =>
  Buffer.from(
    JSON.stringify({
      pack,
      rev,
      publisher: MEESHY_PUBLISHER,
      names: { fr: { name, description: 'Des stickers pour dire coucou.' } },
      items: items.map(itemOf),
    }),
    'utf8',
  );

/** La référence d'un fichier du magasin : `<sha16>.<ext>`, son poids et son empreinte. */
export const storeRef = (bytes: Buffer, ext: string): PackAssetRef => {
  const sha256 = sha256Hex(bytes);
  return { src: `${sha256.slice(0, 16)}.${ext}`, bytes: bytes.length, sha256 };
};

/** Le fichier que désigne une variante : `<sha16>.<format>`. */
export const variantFile = (seed: string, format: 'lottie' | 'webp'): string => `${assetSha(seed).slice(0, 16)}.${format}`;

const COVER: PackAssetRef = { src: `${'c0'.repeat(8)}.webp`, bytes: 2048, sha256: 'c0'.repeat(32) };

/** L'entrée de registre d'un pack de stickers officiel : `version` = sa version, `contract` = son manifeste. */
export const stickerRegistryEntry = (slug: string, version: number, contract: PackAssetRef, over: Record<string, unknown> = {}) => ({
  slug,
  domain: 'sticker',
  origin: 'official',
  version,
  order: 0,
  installedByDefault: true,
  removable: true,
  hidden: false,
  contractSchema: 1,
  cover: COVER,
  preview: null,
  contract,
  strings: {},
  downloadBytes: { story: 36_864, square: null },
  names: { fr: { name: 'Coucou', description: 'Des stickers pour dire coucou.' } },
  ...over,
});

/** Le magasin, en mémoire : `<sha16>.<ext>` → octets. */
export type MemoryStore = Map<string, Buffer>;

/** Range un manifeste dans le magasin et rend sa référence, celle que grave le registre. */
export const shelve = (store: MemoryStore, bytes: Buffer): PackAssetRef => {
  const ref = storeRef(bytes, 'json');
  store.set(ref.src, bytes);
  return ref;
};
