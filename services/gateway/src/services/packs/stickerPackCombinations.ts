/**
 * LA TABLE DES COMBINAISONS DES PACKS PUBLIÉS (#22861) — ce que lit un client
 * pour afficher la fusion de deux moitiés qui viennent d'un pack de créateur.
 *
 * Lire une fusion n'exige pas de posséder le pack : la table est servie à tout
 * compte, et chaque combinaison vient avec le sticker entier qu'elle affiche.
 * Seuls les packs `approved` y entrent, dans l'ordre de leur publication : la
 * première combinaison publiée l'emporte, et la table partagée
 * (`stickerCombinationTable`) écarte ce qu'elle refuse.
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
import { stickerPackItem, type StickerItemRow } from './stickerPackSpec';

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

const declaredBy = (pack: DeclaringPack): readonly StickerCombination[] =>
  publishedStickerPackCombinations(pack.slug, storedStickerPackCombinations(pack.combinations));

export async function publishedStickerCombinations(prisma: PrismaClient): Promise<PublishedStickerCombinations> {
  const approved: readonly DeclaringPack[] = await prisma.stickerPack.findMany({
    where: { status: 'approved' },
    select: { id: true, slug: true, combinations: true },
    orderBy: { reviewedAt: 'asc' },
  });
  const declaring = approved.filter((pack) => declaredBy(pack).length > 0);
  if (declaring.length === 0) return { version: 1, combinations: [] };

  const { combinations } = stickerCombinationTable(declaring.flatMap(declaredBy));
  const fusionKeys = [...new Set(combinations.flatMap(({ fusion }) => parseStickerPackTemplateId(fusion)?.key ?? []))];
  const rows: readonly FusionRow[] = await prisma.stickerPackItem.findMany({
    where: { packId: { in: declaring.map((pack) => pack.id) }, key: { in: fusionKeys } },
    select: ITEM_COLUMNS,
  });
  const packIdOf = new Map(declaring.map((pack) => [pack.slug, pack.id]));
  const fusionOf = (templateId: string): FusionRow | undefined => {
    const named = parseStickerPackTemplateId(templateId);
    return named === null ? undefined : rows.find((row) => row.packId === packIdOf.get(named.slug) && row.key === named.key);
  };

  return {
    version: 1,
    combinations: combinations.flatMap((combination): readonly PublishedStickerCombination[] => {
      const fusion = fusionOf(combination.fusion);
      return fusion === undefined ? [] : [{ ...combination, fusionItem: stickerPackItem(fusion, 'approved') }];
    }),
  };
}

/** Un pack publié peut attendre une minute avant que ses combinaisons se lisent : les clients gardent la table des heures. */
export const STICKER_COMBINATIONS_TTL_MS = 60_000;

export type StickerCombinationsReaderOptions = { readonly ttlMs?: number; readonly now?: () => number };

/**
 * La table, relue de la base au plus une fois par `ttlMs`. Elle est la même pour tout compte : la relire à
 * chaque appel ferait parcourir les packs publiés par quiconque insiste. Une lecture qui échoue n'est pas
 * gardée, et les appels simultanés partagent la même lecture.
 */
export function stickerCombinationsReader(prisma: PrismaClient, options: StickerCombinationsReaderOptions = {}): () => Promise<PublishedStickerCombinations> {
  const ttlMs = options.ttlMs ?? STICKER_COMBINATIONS_TTL_MS;
  const now = options.now ?? Date.now;
  let kept: { readonly at: number; readonly table: Promise<PublishedStickerCombinations> } | null = null;
  return () => {
    const at = now();
    if (kept !== null && at - kept.at < ttlMs) return kept.table;
    const reading = { at, table: publishedStickerCombinations(prisma) };
    kept = reading;
    reading.table.catch(() => {
      if (kept === reading) kept = null;
    });
    return reading.table;
  };
}
