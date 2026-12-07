/**
 * « Mes packs » — le compte des packs que le titulaire POSSÈDE par une ligne
 * (`UserPackOwnership` : achat, jeu, octroi, événement) et qui existent encore
 * (#19398). Un pack retiré du registre ne compte plus : la clé reste en base,
 * mais aucune liste ne la servirait.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { parsePackChoiceKey } from '@meeshy/shared/types/content-pack';
import { BUILTIN_STICKER_PACKS } from '@meeshy/shared/types/sticker-pack';
import type { PackIndex } from './PackIndex';

const BUILTIN_STICKER_SLUGS: ReadonlySet<string> = new Set(BUILTIN_STICKER_PACKS.map((pack) => pack.slug));

export type OwnedPackCountInput = {
  readonly prisma: Pick<PrismaClient, 'userPackOwnership' | 'stickerPack'>;
  readonly index: Pick<PackIndex, 'entries'>;
  readonly userId: string;
};

export async function countOwnedPacks({ prisma, index, userId }: OwnedPackCountInput): Promise<number> {
  const rows = await prisma.userPackOwnership.findMany({ where: { userId }, select: { packKey: true } });
  const keys = [...new Set(rows.map((row) => row.packKey))];
  const parsed = keys.flatMap((key) => {
    const choice = parsePackChoiceKey(key);
    return choice === null ? [] : [choice];
  });

  const stickerSlugs = parsed.filter((choice) => choice.domain === 'sticker').map((choice) => choice.slug);
  const communitySlugs = stickerSlugs.filter((slug) => !BUILTIN_STICKER_SLUGS.has(slug));
  const approved = communitySlugs.length === 0
    ? []
    : await prisma.stickerPack.findMany({ where: { slug: { in: communitySlugs }, status: 'approved' }, select: { slug: true } });

  const stickersKept = stickerSlugs.filter((slug) => BUILTIN_STICKER_SLUGS.has(slug)).length + approved.length;
  const othersKept = parsed
    .filter((choice) => choice.domain !== 'sticker')
    .filter((choice) => index.entries(choice.domain).some((entry) => entry.slug === choice.slug)).length;
  return stickersKept + othersKept;
}
