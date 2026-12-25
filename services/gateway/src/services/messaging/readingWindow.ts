import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { participationEstVivante } from '@meeshy/shared/utils/participation-vivante';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, loadHistoryFloor, type HistoryReader } from '../historyFloor';
import { shareLinkHasExpired } from '../shareLinkReadGate';
import { entryLinkOf } from './messageReadAccess';

/**
 * CE QU'UNE PERSONNE A PU LIRE D'UNE CONVERSATION, encore là ou partie (#26373).
 *
 * `openedByHistory` juge qui lit MAINTENANT. Signaler porte sur ce qu'on A LU :
 * on quitte souvent une conversation parce qu'on y est harcelé. Partie, retirée
 * ou bannie, la personne garde le droit de signaler ce qu'elle y a lu, et rien
 * de plus.
 *
 * La fenêtre s'ouvre au plancher d'historique, la loi du fil, et se ferme à la
 * PREMIÈRE fin de sa lecture : son départ, son exclusion, la conversation
 * retirée de sa liste, ou l'échéance du lien par lequel elle est entrée. Une
 * participation finie dont rien ne date la fin n'ouvre rien.
 *
 * Elle ne sert aucun contenu : qui LIT un message passe par `messageReadAccess`.
 */
export type ReadingWindow = {
  readonly participantId: string;
  /** Nul : depuis le premier message. */
  readonly from: Date | null;
  /** Nul : elle y est encore. */
  readonly until: Date | null;
};

const PARTICIPATION_SPAN_SELECT = {
  id: true,
  isActive: true,
  leftAt: true,
  bannedAt: true,
  deletedForMe: true,
  ...HISTORY_FLOOR_PARTICIPANT_SELECT,
} as const satisfies Prisma.ParticipantSelect;

/** Large exprès : la ligne se lit partie ou bannie comprise, et la fenêtre se juge en code. */
const seatOf = (prisma: Pick<PrismaClient, 'participant'>, reader: HistoryReader, conversationId: string) =>
  reader.kind === 'anonymous'
    ? prisma.participant.findFirst({ where: { id: reader.participantId, conversationId }, select: PARTICIPATION_SPAN_SELECT })
    : prisma.participant.findFirst({ where: { conversationId, userId: reader.userId }, select: PARTICIPATION_SPAN_SELECT });

const earliest = (dates: readonly (Date | null | undefined)[]): Date | null =>
  dates.reduce<Date | null>((first, date) => (date && (first === null || date < first) ? date : first), null);

/** `null` : jamais venue, ou partie sans qu'on sache quand. */
export async function readingWindowOf(
  prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>,
  reader: HistoryReader | null,
  conversationId: string,
  now: Date = new Date(),
): Promise<ReadingWindow | null> {
  const seat = reader ? await seatOf(prisma, reader, conversationId) : null;
  if (!seat) return null;

  const present = participationEstVivante(seat);
  const departure = present ? null : earliest([seat.leftAt, seat.bannedAt, seat.deletedForMe]);
  if (!present && departure === null) return null;

  const link = await entryLinkOf(prisma, seat);
  return {
    participantId: seat.id,
    from: await loadHistoryFloor(prisma, seat, { link }),
    until: earliest([departure, shareLinkHasExpired(link, now) ? link?.expiresAt : null]),
  };
}

/** Écrit pendant que cette personne lisait. */
export const writtenWithin = ({ from, until }: Pick<ReadingWindow, 'from' | 'until'>, createdAt: Date): boolean =>
  (from === null || createdAt >= from) && (until === null || createdAt <= until);

/** La même borne pour une requête ; `since` la resserre encore. */
export const datesWithin = ({ from, until }: Pick<ReadingWindow, 'from' | 'until'>, since: Date): { readonly gte: Date; readonly lte?: Date } => ({
  gte: from !== null && from > since ? from : since,
  ...(until === null ? {} : { lte: until }),
});
