/**
 * LA TABLE DES COMBINAISONS DES PACKS PUBLIÉS (#22861) — ce que lit un client
 * pour afficher la fusion de deux moitiés qui viennent d'un pack de créateur.
 *
 * Lire une fusion n'exige pas de posséder le pack : la table est servie à tout
 * compte, et chaque combinaison vient avec le sticker entier qu'elle affiche.
 * Seuls les packs `approved` qui déclarent des combinaisons y entrent, dans
 * l'ordre de leur publication : la première combinaison publiée l'emporte, et
 * la table partagée (`stickerCombinationTable`) écarte ce qu'elle refuse.
 *
 * C'est une lecture chaude, la même pour tout compte : elle est relue de la
 * base au plus une fois par minute, bornée, et servie avec son empreinte.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import {
  parseStickerPackTemplateId,
  publishedStickerPackCombinations,
  storedStickerPackCombinations,
  type PublishedStickerCombination,
  type PublishedStickerCombinations,
} from '@meeshy/shared/types/sticker-pack';
import { stickerCombinationTable, type StickerCombination } from '@meeshy/shared/utils/sticker-combinations';
import { computeETag } from '../../utils/etag';
import { stickerPackItem, type StickerItemRow } from './stickerPackSpec';

/**
 * Les bornes de la table. Au-delà, les premières combinaisons publiées restent : la table ne grossit pas sans
 * limite avec la boutique, et la paginer est un lot à ouvrir avant d'en approcher.
 */
export const STICKER_COMBINATIONS_LIMITS = { maxPacks: 500, maxCombinations: 2000 } as const;

/** Un pack publié peut attendre une minute avant que ses combinaisons se lisent : les clients gardent la table des heures. */
export const STICKER_COMBINATIONS_TTL_MS = 60_000;

export type StickerCombinationsLimits = { readonly maxPacks?: number; readonly maxCombinations?: number };

export type StickerCombinationsReaderOptions = StickerCombinationsLimits & { readonly ttlMs?: number; readonly now?: () => number };

/** La table et son empreinte : un client qui la présente (`If-None-Match`) ne la retélécharge pas. */
export type ServedStickerCombinations = { readonly table: PublishedStickerCombinations; readonly etag: string };

type DeclaringPack = { readonly id: string; readonly slug: string; readonly combinations?: Prisma.JsonValue | null };

type FusionRow = StickerItemRow & { readonly packId: string };

const ITEM_COLUMNS = {
  packId: true,
  key: true,
  title: true,
  emoji: true,
  kind: true,
  mimeType: true,
  filePath: true,
  sha256: true,
  sizeBytes: true,
  width: true,
  height: true,
  zones: true,
  position: true,
  filmPath: true,
  filmSha256: true,
  filmBytes: true,
  filmFrames: true,
  filmLoopFrom: true,
} as const;

/** Un pack qui déclare des combinaisons porte la colonne ; l'idiome Mongo d'un champ nullable qui peut aussi être absent. */
const DECLARES_COMBINATIONS = [{ combinations: { isSet: true } }, { combinations: { not: null } }];

const declaredBy = (pack: DeclaringPack): readonly StickerCombination[] =>
  publishedStickerPackCombinations(pack.slug, storedStickerPackCombinations(pack.combinations));

const fusionAddress = (packId: string, key: string): string => `${packId}/${key}`;

export async function publishedStickerCombinations(prisma: PrismaClient, limits: StickerCombinationsLimits = {}): Promise<PublishedStickerCombinations> {
  const maxPacks = limits.maxPacks ?? STICKER_COMBINATIONS_LIMITS.maxPacks;
  const maxCombinations = limits.maxCombinations ?? STICKER_COMBINATIONS_LIMITS.maxCombinations;
  const declaring: readonly DeclaringPack[] = await prisma.stickerPack.findMany({
    where: { status: 'approved', AND: DECLARES_COMBINATIONS },
    select: { id: true, slug: true, combinations: true },
    orderBy: [{ reviewedAt: 'asc' }, { id: 'asc' }],
    take: maxPacks,
  });
  const combinations = stickerCombinationTable(declaring.flatMap(declaredBy)).combinations.slice(0, maxCombinations);
  if (combinations.length === 0) return { version: 1, combinations: [] };

  const packIdOf = new Map(declaring.map((pack) => [pack.slug, pack.id]));
  const addressOf = (templateId: string): string | null => {
    const named = parseStickerPackTemplateId(templateId);
    const packId = named === null ? undefined : packIdOf.get(named.slug);
    return named === null || packId === undefined ? null : fusionAddress(packId, named.key);
  };
  const fusionKeys = [...new Set(combinations.flatMap(({ fusion }) => parseStickerPackTemplateId(fusion)?.key ?? []))];
  const rows: readonly FusionRow[] = await prisma.stickerPackItem.findMany({
    where: { packId: { in: [...packIdOf.values()] }, key: { in: fusionKeys } },
    select: ITEM_COLUMNS,
  });
  const fusions = new Map(rows.map((row) => [fusionAddress(row.packId, row.key), row]));

  return {
    version: 1,
    combinations: combinations.flatMap((combination): readonly PublishedStickerCombination[] => {
      const address = addressOf(combination.fusion);
      const fusion = address === null ? undefined : fusions.get(address);
      return fusion === undefined ? [] : [{ ...combination, fusionItem: stickerPackItem(fusion, 'approved') }];
    }),
  };
}

/**
 * La table, relue de la base au plus une fois par `ttlMs`. Elle est la même pour tout compte : la relire à
 * chaque appel ferait parcourir les packs publiés par quiconque insiste. Son empreinte est calculée une fois
 * par relecture. Une lecture qui échoue n'est pas gardée, et les appels simultanés partagent la même lecture.
 */
export function stickerCombinationsReader(prisma: PrismaClient, options: StickerCombinationsReaderOptions = {}): () => Promise<ServedStickerCombinations> {
  const ttlMs = options.ttlMs ?? STICKER_COMBINATIONS_TTL_MS;
  const now = options.now ?? Date.now;
  const read = async (): Promise<ServedStickerCombinations> => {
    const table = await publishedStickerCombinations(prisma, options);
    return { table, etag: computeETag(table) };
  };
  let kept: { readonly at: number; readonly served: Promise<ServedStickerCombinations> } | null = null;
  return () => {
    const at = now();
    if (kept !== null && at - kept.at < ttlMs) return kept.served;
    const reading = { at, served: read() };
    kept = reading;
    reading.served.catch(() => {
      if (kept === reading) kept = null;
    });
    return reading.served;
  };
}
