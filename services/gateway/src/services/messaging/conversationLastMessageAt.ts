import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { BORN_MASKED_SELECT, isBornMasked } from '../../socketio/maskedReaders';
import { withoutCaptureNotices } from './captureNoticeVisibility';

/**
 * `lastMessageAt` ramené au dernier message VIVANT de la conversation.
 *
 * Sans ce recalcul, la liste des conversations reste triée sur l'horodatage
 * d'un message que plus personne ne peut voir. Deux des trois chemins de
 * suppression le faisaient déjà, mot pour mot ; celui qu'empruntent iOS et la
 * vue web ne le faisait pas.
 *
 * Écriture conditionnelle (CAS) : la garde `lastMessageAt` relit la valeur
 * juste avant d'écrire, et l'écriture n'a lieu que si personne ne l'a bougée
 * entretemps. Un `message:new` qui commit pendant ce calcul fait donc échouer
 * la garde plutôt que de faire RECULER le curseur sur le message supprimé.
 *
 * Exporté séparément parce que le balayage des messages vides
 * (`MaintenanceService`) retire en LOT : il n'a que cet effet-là à appliquer,
 * une fois par conversation touchée, et non une fois par message.
 */
export async function recomputeConversationLastMessageAt(
  prisma: PrismaClient,
  conversationId: string,
  /** Ne réécrit pas un rang déjà juste : l'écriture seule avancerait `updatedAt`, que l'autre lit (#26082). */
  options: { readonly onlyIfMoved?: boolean } = {},
): Promise<void> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { lastMessageAt: true, createdAt: true },
  });
  if (!conversation) return;

  const { shared } = await latestLines(prisma, conversationId);
  const latest = shared ?? conversation.createdAt;
  if (options.onlyIfMoved && latest.getTime() === conversation.lastMessageAt?.getTime()) return;

  await prisma.conversation.updateMany({
    where: { id: conversationId, lastMessageAt: conversation.lastMessageAt },
    data: { lastMessageAt: latest },
  });
}

/**
 * La dernière ligne vivante que tous voient, et la dernière que `authorId` a au-dessus d'elle, née masquée (#26042). Le masque se lit
 * ligne à ligne, jamais dans le `where` : un filtre par relation lirait la conversation entière.
 * #9630 — l'horloge du fil ne se pose jamais sur un avis de capture.
 */
export async function latestLines(prisma: PrismaClient, conversationId: string, { authorId, skip = 0 }: { readonly authorId?: string; readonly skip?: number } = {}): Promise<{ readonly shared?: Date; readonly masked?: Date }> {
  const line = await prisma.message.findFirst({
    where: withoutCaptureNotices({ conversationId, deletedAt: null }),
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, senderId: true, ...BORN_MASKED_SELECT },
    ...(skip > 0 ? { skip } : {}),
  });
  if (!line || !isBornMasked(line)) return { shared: line?.createdAt };
  const below = await latestLines(prisma, conversationId, { authorId, skip: skip + 1 });
  return line.senderId === authorId ? { ...below, masked: line.createdAt } : below;
}
