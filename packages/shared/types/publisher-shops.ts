/**
 * LES BOUTIQUES D'UN CRÉATEUR (#24020, demande porteur du 2026-12-15) — ce que
 * `GET /api/v1/publishers/:slug/shops` sert d'un éditeur de packs (#16274).
 *
 * Trois boutiques, qu'on n'ouvre QUE depuis la fiche du créateur :
 *   - `stickers`      ses packs de stickers ;
 *   - `decorations`   ses décorations de bannière et d'avatar ;
 *   - `achievements`  ses décorations d'achievement — les cadres de gloire, que le jeu récompense.
 *
 * Une boutique n'est servie que si le créateur y a au moins un pack : absente,
 * jamais vide, donc jamais grisée. Chaque pack porte de 3 à 7 exemples (moins
 * seulement s'il en a moins : aucun exemple ne s'invente), son état pour le
 * lecteur (`installed` : Supprimer, sinon Télécharger) et `removable`.
 *
 * La réponse est ADDITIVE à la vitrine unique (`GET /packs/shop`, #10632) : un
 * pack y garde le résumé que cette vitrine sert déjà, plus `examples`. Un ancien
 * client ne l'appelle pas ; un ancien serveur répond 404, et le client retombe
 * sur la vitrine unique filtrée par `publisher.slug`.
 */
import * as z from 'zod/mini';
import { PACK_DOMAINS, type PackAssetRef, type PackDomain, type PackSummaryBase } from './content-pack.js';
import { PackAssetRefSchema } from './content-pack-index.js';
import type { PackPublisherRef } from './pack-publisher.js';

export const PUBLISHER_SHOPS = ['stickers', 'decorations', 'achievements'] as const;
export type PublisherShop = (typeof PUBLISHER_SHOPS)[number];

/** De 3 à 7 exemples par pack : assez pour juger, assez peu pour ne pas tout télécharger. */
export const PUBLISHER_SHOP_EXAMPLE_LIMITS = { min: 3, max: 7 } as const;

const SHOP_OF_DOMAIN: { readonly [D in PackDomain]: PublisherShop | null } = {
  sticker: 'stickers',
  banner: 'decorations',
  'banner-frame': 'decorations',
  'avatar-ring': 'decorations',
  'glory-frame': 'achievements',
  wallpaper: null,
  'capture-frame': null,
  lens: null,
};

/** La boutique de créateur où se range un pack de ce domaine ; `null` pour un domaine qui n'en a pas. */
export const publisherShopOf = (domain: PackDomain): PublisherShop | null => SHOP_OF_DOMAIN[domain];

export const isPublisherShop = (value: unknown): value is PublisherShop =>
  typeof value === 'string' && (PUBLISHER_SHOPS as readonly string[]).includes(value);

/** Les exemples d'un pack, dans son ordre : au plus sept ; un pack plus petit montre tout ce qu'il a. */
export const shopExamples = <T>(items: readonly T[]): readonly T[] => items.slice(0, PUBLISHER_SHOP_EXAMPLE_LIMITS.max);

/**
 * Un exemple : la clé de l'item dans son pack et, quand l'item a sa propre
 * image, son adresse servie (`/api/v1/pack-assets/<sha16>.<ext>`, immuable) —
 * une image fixe (`.webp`) quand le pack en a une, sinon son film (`.lottie`).
 * `image` nul : le client dessine l'item par sa clé depuis le contrat du pack
 * (`contract`), comme il le fait déjà pour un pack installé.
 */
export type PublisherShopExample = { readonly key: string; readonly image: string | null };

export type PublisherShopPack = PackSummaryBase & {
  readonly domain: PackDomain;
  readonly removable: boolean;
  readonly examples: readonly PublisherShopExample[];
  /** Le contrat d'un pack dont les exemples se dessinent par leur clé (bannières, contours d'avatar). */
  readonly contract?: PackAssetRef;
};

export type PublisherShopSection<P = PublisherShopPack> = { readonly shop: PublisherShop; readonly packs: readonly P[] };

export type PublisherShops = {
  readonly publisher: PackPublisherRef;
  readonly shops: readonly PublisherShopSection[];
};

/** Range les packs par boutique, dans l'ordre de `PUBLISHER_SHOPS` ; une boutique sans pack n'est pas servie. */
export const groupPublisherShops = <P extends { readonly domain: string }>(packs: readonly P[]): readonly PublisherShopSection<P>[] =>
  PUBLISHER_SHOPS.flatMap((shop) => {
    const inShop = packs.filter((pack) => isPackDomainValue(pack.domain) && publisherShopOf(pack.domain) === shop);
    return inShop.length === 0 ? [] : [{ shop, packs: inShop }];
  });

const isPackDomainValue = (value: string): value is PackDomain => (PACK_DOMAINS as readonly string[]).includes(value);

/** `?shops=stickers,achievements` ; absent ou vide = toutes. Une boutique inconnue est IGNORÉE, jamais un 400. */
export const parsePublisherShopFilter = (raw: string | undefined): readonly PublisherShop[] | null => {
  if (raw === undefined || raw.trim() === '') return null;
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(isPublisherShop);
};

const exampleSchema = z.object({ key: z.string(), image: z.nullable(z.string()) });

const packSchema = z.looseObject({
  domain: z.enum(PACK_DOMAINS),
  slug: z.string(),
  name: z.string(),
  installed: z.boolean(),
  removable: z.boolean(),
  examples: z.array(exampleSchema),
  contract: z.optional(PackAssetRefSchema),
});

/** Ce qu'un client garde d'un pack servi : les champs dont la boutique a besoin, les autres conservés tels quels. */
export type ParsedPublisherShopPack = z.infer<typeof packSchema>;

export type ParsedPublisherShops = {
  readonly publisher: PackPublisherRef;
  readonly shops: readonly PublisherShopSection<ParsedPublisherShopPack>[];
};

const publisherSchema = z.object({ slug: z.string(), name: z.string(), verified: z.boolean(), official: z.boolean() });

const envelopeSchema = z.object({
  publisher: publisherSchema,
  shops: z.array(z.object({ shop: z.string(), packs: z.array(z.unknown()) })),
});

/**
 * Lit la réponse côté client, fermé par défaut : sans éditeur, rien. Une
 * boutique que ce client ne connaît pas se retire, un pack illisible aussi —
 * jamais la réponse entière.
 */
export const parsePublisherShops = (input: unknown): ParsedPublisherShops | null => {
  const envelope = envelopeSchema.safeParse(input);
  if (!envelope.success) return null;
  const shops = envelope.data.shops.flatMap((section) => {
    if (!isPublisherShop(section.shop)) return [];
    const packs = section.packs.flatMap((candidate) => {
      const parsed = packSchema.safeParse(candidate);
      return parsed.success ? [parsed.data] : [];
    });
    return packs.length === 0 ? [] : [{ shop: section.shop, packs }];
  });
  return { publisher: envelope.data.publisher, shops };
};
