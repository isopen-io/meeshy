/**
 * LES DEMANDES CONCLUES DONT LE VOCAL S'EFFACE (#26312) — une demande conclue ne se
 * relit plus d'elle-même : sans cela, celle d'un vocal protégé lui survivrait sept
 * jours. Rend celles dont la pièce a disparu, s'est fermée ou reste protégée ; le
 * service les relit, et la relecture efface celles que la personne n'a plus.
 */
import type { PrismaClient, TranslationRequest as TranslationRequestRow } from '@meeshy/shared/prisma/client';
import { attachmentSideContentSelect } from '../attachments/attachmentIncludes';
import { MESSAGE_SIDE_PROTECTION_SELECT, sideContentAccess } from '../attachments/mediaSideContent';

const SETTLED_STATES = ['ready', 'partial', 'failed'];
const SETTLED_BATCH = 1_000;

export type FadingPage = {
  readonly requests: readonly TranslationRequestRow[];
  /** D'où repartir au prochain passage ; `null` : le tour est fini, on recommence. */
  readonly next: string | null;
};

/** Un passage relit une page, le suivant la suite : aucune demande n'échappe au tour. */
export async function settledRequestsOnFadingPieces(prisma: PrismaClient, after: string | null): Promise<FadingPage> {
  const settled = await prisma.translationRequest.findMany({
    where: { targetKind: 'attachment', state: { in: SETTLED_STATES }, ...(after ? { id: { gt: after } } : {}) },
    orderBy: { id: 'asc' },
    take: SETTLED_BATCH,
  });
  if (settled.length === 0) return { requests: [], next: null };
  const pieces = await prisma.messageAttachment.findMany({
    where: { id: { in: [...new Set(settled.map(({ targetId }) => targetId))] } },
    select: { ...attachmentSideContentSelect, id: true, message: { select: MESSAGE_SIDE_PROTECTION_SELECT } },
  });
  const lasting = new Set(pieces.filter((piece) => sideContentAccess(piece, piece.message) === 'open').map(({ id }) => id));
  return {
    requests: settled.filter(({ targetId }) => !lasting.has(targetId)),
    next: settled.length < SETTLED_BATCH ? null : (settled[settled.length - 1]?.id ?? null),
  };
}
