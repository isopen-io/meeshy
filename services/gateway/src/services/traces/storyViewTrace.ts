/**
 * Mode fantôme (#25120) — être LISTÉ dans les vues d'une story.
 *
 * « Ne plus être listé dans les vues des stories, sauf si on y réagit »
 * (directive porteur 2026-12-20). La trace est `storyView`, sa clé
 * `showStoryViews`, sa loi `sharesTrace` ; ce module répond pour une story et
 * ses viewers à UNE question : lesquels l'auteur a-t-il le droit de voir NOMMÉS ?
 *
 * - Un viewer qui tait la trace n'est pas nommé…
 * - … sauf s'il a INTERAGI avec la story : réaction, commentaire, réponse
 *   interactive (sondage, quiz), réponse en message. Le geste lève le silence
 *   pour ce qu'il touche, et il a eu lieu : le retirer ne retire pas ce qu'il a
 *   déjà révélé.
 * - RÉCIPROCITÉ : un auteur qui tait ses propres vues de story ne voit nommés
 *   que les viewers qui ont interagi.
 * - FERMÉ : une préférence illisible tait ; une lecture d'interactions qui lève
 *   ne lève le silence de personne.
 * - LE SANG N'EST PAS UN FANTÔME (#25217) : entre l'auteur et un viewer du même
 *   Sang, le silence ne vaut dans aucun sens (`readerTraceGate`).
 *
 * Ce module ne décide que du NOM. Le nombre agrégé (`publicViewCount`,
 * `viewCount`) compte encore la vue d'un fantôme : décision ouverte #25128.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { readerTraceGate, type ReaderTraceDb } from './traceSharing';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'storyViewTrace' });

/** Borne de chaque lecture d'interactions : au-delà, on nomme moins, jamais plus. */
export const STORY_INTERACTION_SCAN_CAP = 5_000;

export type StoryViewTraceDb = ReaderTraceDb &
  Pick<PrismaClient, 'postReaction' | 'postComment' | 'postInteractiveResponse' | 'message' | 'participant'>;

/**
 * Les comptes qui ont répondu à la story en message. Le scalaire `senderId`
 * puis le `Participant` par son id — jamais la relation `sender`, qu'un
 * expéditeur disparu ferait lever (#6516).
 */
async function storyRepliersAmong(
  prisma: StoryViewTraceDb,
  storyId: string,
  among: { readonly in: string[] },
): Promise<string[]> {
  const replies = await prisma.message.findMany({
    where: { storyReplyToId: storyId, sender: { userId: among } },
    select: { senderId: true },
    take: STORY_INTERACTION_SCAN_CAP,
  });
  const senderIds = [...new Set(replies.map((row) => row.senderId))];
  if (senderIds.length === 0) return [];
  const senders = await prisma.participant.findMany({ where: { id: { in: senderIds } }, select: { userId: true } });
  return senders.flatMap((row) => (row.userId ? [row.userId] : []));
}

/** Parmi `userIds`, ceux qui ont interagi avec la story. Lecture tombée ⇒ personne. */
async function storyInteractorsAmong(
  prisma: StoryViewTraceDb,
  storyId: string,
  userIds: ReadonlyArray<string>,
): Promise<ReadonlySet<string>> {
  const among = { in: [...userIds] };
  try {
    const [reactions, comments, responses, replies] = await Promise.all([
      prisma.postReaction.findMany({ where: { postId: storyId, userId: among }, select: { userId: true }, take: STORY_INTERACTION_SCAN_CAP }),
      prisma.postComment.findMany({ where: { postId: storyId, authorId: among }, select: { authorId: true }, take: STORY_INTERACTION_SCAN_CAP }),
      prisma.postInteractiveResponse.findMany({ where: { postId: storyId, userId: among }, select: { userId: true }, take: STORY_INTERACTION_SCAN_CAP }),
      storyRepliersAmong(prisma, storyId, among),
    ]);
    return new Set([
      ...reactions.map((row) => row.userId),
      ...comments.map((row) => row.authorId),
      ...responses.map((row) => row.userId),
      ...replies,
    ]);
  } catch (error) {
    logger.warn('story interactions unreadable — silent viewers stay unnamed', { storyId, count: userIds.length, error });
    return new Set();
  }
}

/**
 * Les viewers d'une story que son auteur peut voir NOMMÉS, parmi ceux que la
 * loi des cercles nomme déjà (`viewerIds`). L'ordre d'entrée est gardé.
 */
export async function storyViewersNamable(
  prisma: StoryViewTraceDb,
  story: { readonly id: string; readonly authorId: string },
  viewerIds: ReadonlyArray<string>,
): Promise<readonly string[]> {
  if (viewerIds.length === 0) return [];
  const gate = await readerTraceGate(prisma, story.authorId, viewerIds, ['storyView']);
  const silent = viewerIds.filter((id) => !gate.visible('storyView', id));
  if (silent.length === 0) return [...viewerIds];
  const interactors = await storyInteractorsAmong(prisma, story.id, silent);
  const silentSet = new Set(silent);
  return viewerIds.filter((id) => !silentSet.has(id) || interactors.has(id));
}
