/**
 * LES BOUTIQUES D'UN CRÉATEUR (#24020) — ce que `GET /publishers/:slug/shops`
 * sert : ses packs, par boutique (stickers, décorations, achievements), chacun
 * avec de 3 à 7 exemples et son état pour le lecteur.
 *
 * Aucune loi propre de visibilité : les packs sont ceux que la vitrine unique
 * (`GET /packs/shop`, #10632) montre AU MÊME LECTEUR (masqués, fenêtres,
 * ciblages et installés compris), restreints à l'éditeur demandé. La seule
 * chose ajoutée est `examples`, lue au contenu même du pack :
 *   - stickers : les premiers items de sa version courante (`StickerPackRevisions`),
 *     ceux du premier successeur pour un ancien pack (#23999), ceux de sa table
 *     pour un pack tiers d'avant les versions ;
 *   - cadres de gloire : la vignette de ses premiers cadres, lue à son contrat ;
 *   - bannières et contours : les clés de ses premiers modèles, que le client
 *     dessine depuis le contrat servi à côté (`contract`).
 *
 * Une version de pack officiel est immuable : ses exemples se calculent une
 * fois par version et se gardent (autant d'entrées que de packs du registre).
 */
import { createHash } from 'node:crypto';
import type { PackAssetRef, PackDomain } from '@meeshy/shared/types/content-pack';
import type { PackIndexEntry } from '@meeshy/shared/types/content-pack-index';
import { parseGloryFramePackContract } from '@meeshy/shared/types/glory-frame-pack';
import type { PackPublisherRef } from '@meeshy/shared/types/pack-publisher';
import {
  PUBLISHER_SHOPS,
  groupPublisherShops,
  publisherShopOf,
  shopExamples,
  type PublisherShop,
  type PublisherShopExample,
  type PublisherShops,
} from '@meeshy/shared/types/publisher-shops';
import { stickerAssetPath, type StickerPackItem, type StickerPackVariant } from '@meeshy/shared/types/sticker-pack-revision';
import { PACK_DOMAINS } from '@meeshy/shared/types/content-pack';

import type { StickerPackRevisions } from '../stickers/StickerPackRevisions';
import type { PackIndex } from './PackIndex';
import { PACK_ASSET_PATH } from './gloryFramePackSpec';

export type PackExamples = { readonly examples: readonly PublisherShopExample[]; readonly contract?: PackAssetRef };

const NO_EXAMPLES: PackExamples = { examples: [] };

/** Les exemples d'un pack, d'après son domaine et son adresse. */
export type PackExamplesSource = (pack: { readonly domain: PackDomain; readonly slug: string }) => Promise<PackExamples>;

/** Les packs d'un domaine tels que la vitrine unique les sert au lecteur (`servedShopPacks`). */
export type ServedShopPacks = (userId: string, domains: readonly PackDomain[]) => Promise<readonly { readonly domain: PackDomain; readonly packs: readonly object[] }[]>;

export type PublisherShopsDeps = {
  readonly shopPacks: ServedShopPacks;
  readonly examples: PackExamplesSource;
};

const publisherSlugOfPack = (pack: object): string | undefined => (pack as { readonly publisher?: { readonly slug?: unknown } }).publisher?.slug as string | undefined;

/** Les boutiques de `publisher` pour le lecteur `userId`, réduites à `wanted` (`null` = toutes). */
export async function publisherShops(
  deps: PublisherShopsDeps,
  query: { readonly publisher: PackPublisherRef; readonly userId: string; readonly wanted: readonly PublisherShop[] | null },
): Promise<PublisherShops> {
  const shops = query.wanted ?? PUBLISHER_SHOPS;
  const domains = PACK_DOMAINS.filter((domain) => {
    const shop = publisherShopOf(domain);
    return shop !== null && shops.includes(shop);
  });
  const served = await deps.shopPacks(query.userId, domains);
  const own = served.flatMap(({ domain, packs }) =>
    packs.filter((pack) => publisherSlugOfPack(pack) === query.publisher.slug).map((pack) => ({ domain, pack })),
  );
  const packs = await Promise.all(
    own.map(async ({ domain, pack }) => {
      const { slug } = pack as { readonly slug: string };
      const { examples, contract } = await deps.examples({ domain, slug });
      return { ...pack, domain, examples, ...(contract === undefined ? {} : { contract }) };
    }),
  );
  return { publisher: query.publisher, shops: groupPublisherShops(packs) as PublisherShops['shops'] };
}

// ── Les exemples, lus au contenu des packs ──────────────────────────────

/** L'image d'un sticker en vitrine : son image fixe universelle, sinon une image fixe, sinon son film. */
const stillVariant = (item: StickerPackItem): StickerPackVariant | undefined =>
  item.variants.find((variant) => variant.format === 'webp' && variant.lang === '*') ??
  item.variants.find((variant) => variant.format === 'webp') ??
  item.variants[0];

export const stickerItemExample = (item: StickerPackItem): PublisherShopExample => {
  const variant = stillVariant(item);
  return { key: item.key, image: variant === undefined ? null : stickerAssetPath(variant) };
};

/** Un item d'un pack tiers d'avant les versions (`StickerPackItem` de la table) : sa clé et l'adresse qu'il sert déjà. */
export type LegacyStickerItems = (slug: string) => Promise<readonly { readonly key: string; readonly fileUrl: string | null }[]>;

/** Les modèles d'un pack d'apparence tiers : leurs clés et le contrat qui les dessine ; `null` s'il n'est pas publié. */
export type CommunityAppearanceItems = (domain: PackDomain, slug: string) => Promise<{ readonly keys: readonly string[]; readonly contract: PackAssetRef } | null>;

/** Lit un fichier du magasin adressé par contenu ; `null` s'il manque. */
export type PackStoreReader = (ref: PackAssetRef) => Promise<Buffer | null>;

export type DefaultPackExamplesDeps = {
  readonly index: Pick<PackIndex, 'entries' | 'itemKeys'>;
  readonly revisions: StickerPackRevisions;
  /** Les successeurs d'un ancien pack de stickers (#23999) ; `null` pour un slug qui n'en est pas un. */
  readonly successorsOf: (slug: string) => readonly string[] | null;
  readonly readStore: PackStoreReader;
  readonly legacyStickerItems?: LegacyStickerItems;
  readonly communityAppearance?: CommunityAppearanceItems;
};

const APPEARANCE_SHOP_DOMAINS: ReadonlySet<PackDomain> = new Set<PackDomain>(['banner', 'banner-frame', 'avatar-ring']);

/** Une version de pack du registre est immuable : la clé de ses exemples. */
const versionKey = (entry: PackIndexEntry): string => `${entry.domain}/${entry.slug}@${entry.version}`;

const verified = (bytes: Buffer | null, ref: PackAssetRef): Buffer | null =>
  bytes !== null && createHash('sha256').update(bytes).digest('hex') === ref.sha256 ? bytes : null;

export function defaultPackExamples(deps: DefaultPackExamplesDeps): PackExamplesSource {
  const memo = new Map<string, Promise<PackExamples>>();
  const remembered = (key: string, compute: () => Promise<PackExamples>): Promise<PackExamples> => {
    const known = memo.get(key);
    if (known !== undefined) return known;
    const computing = compute().catch(() => {
      memo.delete(key);
      return NO_EXAMPLES;
    });
    memo.set(key, computing);
    return computing;
  };
  const entryOf = (domain: PackDomain, slug: string): PackIndexEntry | undefined => deps.index.entries(domain).find((entry) => entry.slug === slug);

  const currentStickers = async (slug: string): Promise<readonly PublisherShopExample[] | null> => {
    const file = await deps.revisions.current(slug);
    return file === null ? null : shopExamples(file.manifest.items).map(stickerItemExample);
  };

  const stickerExamples = async (slug: string): Promise<PackExamples> => {
    const own = await currentStickers(slug);
    if (own !== null) return { examples: own };
    for (const successor of deps.successorsOf(slug) ?? []) {
      const examples = await currentStickers(successor);
      if (examples !== null) return { examples };
    }
    const legacy = deps.legacyStickerItems === undefined ? [] : await deps.legacyStickerItems(slug);
    return { examples: shopExamples(legacy).map((item) => ({ key: item.key, image: item.fileUrl })) };
  };

  const gloryExamples = async (entry: PackIndexEntry): Promise<PackExamples> => {
    const bytes = verified(await deps.readStore(entry.contract), entry.contract);
    if (bytes === null) return NO_EXAMPLES;
    const frames = parseGloryFramePackContract(JSON.parse(bytes.toString('utf8')) as unknown)?.contract.frames ?? [];
    return { examples: shopExamples(frames).map((frame) => ({ key: frame.id, image: `${PACK_ASSET_PATH}/${frame.thumb.src}` })) };
  };

  const appearanceExamples = async (domain: PackDomain, slug: string): Promise<PackExamples> => {
    const entry = entryOf(domain, slug);
    if (entry !== undefined) return { examples: shopExamples(deps.index.itemKeys(entry)).map((key) => ({ key, image: null })), contract: entry.contract };
    const community = deps.communityAppearance === undefined ? null : await deps.communityAppearance(domain, slug);
    return community === null ? NO_EXAMPLES : { examples: shopExamples(community.keys).map((key) => ({ key, image: null })), contract: community.contract };
  };

  return async ({ domain, slug }) => {
    if (domain === 'sticker') {
      const entry = entryOf('sticker', slug);
      if (entry !== undefined) return remembered(versionKey(entry), () => stickerExamples(slug));
      return deps.successorsOf(slug) === null ? stickerExamples(slug) : remembered(`sticker/${slug}@successors`, () => stickerExamples(slug));
    }
    if (domain === 'glory-frame') {
      const entry = entryOf('glory-frame', slug);
      return entry === undefined ? NO_EXAMPLES : remembered(versionKey(entry), () => gloryExamples(entry));
    }
    if (APPEARANCE_SHOP_DOMAINS.has(domain)) return appearanceExamples(domain, slug);
    return NO_EXAMPLES;
  };
}
