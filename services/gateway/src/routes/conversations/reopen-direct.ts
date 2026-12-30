import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isMemberCreator } from '@meeshy/shared/types/role-types';

import { enhancedLogger } from '../../utils/logger-enhanced';
import { withoutRequestColumns } from '../../services/messaging/messageRequests';
import { directLookupWheres, firstSharedFound, type DirectPair } from '../../services/conversations/directPair';
import { highestRankedConversation } from '../../services/conversations/highestRanked';
import { directReopeningFor, nascentRegimeDeps, sealReopenedDirect } from '../../services/conversations/creationRegime';
import { announceConversationNew } from '../../services/conversations/obsoleteCapability';

const logger = enhancedLogger.child({ module: 'conversations/core' });

/**
 * Idempotence DM — une conversation directe entre deux users est
 * UNIQUE : on rouvre l'existante (200) au lieu d'en créer une deuxième.
 * Les archivées comptent. Groupes : jamais dédupliqués (même-membres légitime).
 *
 * #12966 — une paire a au plus UN tête-à-tête `e2ee` et au plus UN
 * que le serveur lit. Sans précision, le chiffré d'abord, puis le plus
 * récemment actif (inchangé tant qu'une paire n'a qu'un régime) ;
 * `plaintext: true` ne rouvre que le lisible, et en crée un à côté du
 * chiffré s'il n'y en a pas.
 *
 * Extraite de `core-lifecycle.ts` (#8682) : pur déplacement, aucune règle changée.
 */
export async function reopenDirect(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  { regimeRequest, pair }: { readonly regimeRequest: Parameters<typeof directReopeningFor>[0]; readonly pair: DirectPair },
) {
  const { userId } = pair;
  const reopening = directReopeningFor(regimeRequest);
  const lookups = directLookupWheres(pair, { plaintext: reopening === 'readable', endToEnd: reopening === 'end-to-end' });
  // Des doublons historiques existent (5 DM atabeth↔jcnm datant d'avant ce
  // fix) : rouvrir la plus RÉCEMMENT ACTIVE, pas une arbitraire — sinon
  // l'utilisateur retombe sur une DM morte.
  //
  // #19835 — « active » est le RANG (max(`lastMessageAt`,
  // `lastActivityAt`), #9026), pas le dernier message : le doublon où l'on
  // vient de réagir, de s'appeler ou d'épingler est le vivant.
  //
  // **L'ORDRE DES DEUX DÉCISIONS EST STRUCTUREL : `firstSharedFound` DEHORS (le
  // régime), le rang DEDANS** (#12966, #12949). L'inverse confie le régime
  // à DEUX résolutions indépendantes — un flux par colonne, lancés
  // ensemble — et un `e2ee` apparu entre les deux lectures fait servir LE
  // CLAIR. Mesuré, avec les deux imbrications :
  // `__tests__/unit/services/conversations/conversation-reopen-regime-before-rank.test.ts`.
  const existingDirect = await firstSharedFound(prisma, pair, lookups, (where) => highestRankedConversation((stream) => prisma.conversation.findFirst({
    where: { ...where, ...stream.where },
    orderBy: stream.orderBy,
    // #20103 — sans `where` : lecture d'IDENTITÉ (l'appelant, le créateur), pas une audience.
    include: {
      participants: {
        include: {
          user: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatar: true,
              banner: true
            }
          }
        }
      }
    }
  })));
  if (!existingDirect) return null;

  const callerParticipant = existingDirect.participants.find((p: any) => p.userId === userId);
  const creatorParticipant = existingDirect.participants.find((p: any) => isMemberCreator(p.role ?? 'member'));
  // `!firstMessageSentAt` est ambigu (absent ET null donnent `null`
  // côté client JS) mais sans risque ici : le flip ci-dessous est
  // gardé par un `updateMany({ where: { firstMessageSentAt: null } })`
  // qui ne matche jamais un champ absent (legacy) — 0 ligne, no-op.
  // Ne jamais retirer ce garde sans revoir cette ambiguïté.
  const isEmptyDirect = existingDirect.type === 'direct' && !existingDirect.firstMessageSentAt;

  if (isEmptyDirect && creatorParticipant && !isMemberCreator(callerParticipant?.role ?? 'member')) {
    // Le destinataire silencieux réinitie lui-même la conversation —
    // intention mutuelle aussi explicite qu'un message. On la rend
    // visible désormais des deux côtés (Prisme design doc 2026-08-04).
    const flip = await prisma.conversation.updateMany({
      where: { id: existingDirect.id, firstMessageSentAt: null },
      data: { firstMessageSentAt: new Date() }
    });
    if (flip.count > 0) {
      existingDirect.firstMessageSentAt = new Date();
      try {
        const socketIOHandler = fastify.socketIOHandler;
        const io = socketIOHandler?.getManager()?.getIO();
        if (io && creatorParticipant.userId) {
          announceConversationNew(prisma, {
            io,
            recipientIds: [creatorParticipant.userId],
            payload: {
              conversationId: existingDirect.id,
              conversationType: existingDirect.type,
              title: existingDirect.title,
              creatorId: creatorParticipant.userId,
              participantIds: existingDirect.participants.map((p: any) => p.userId).filter(Boolean),
              createdAt: existingDirect.createdAt instanceof Date
                ? existingDirect.createdAt.toISOString()
                : String(existingDirect.createdAt)
            },
            onError: (error) => logger.warn('error broadcasting CONVERSATION_NEW on DM reinitiation', { conversationId: existingDirect.id, error })
          }).catch((error: unknown) => logger.warn('conversation:new emission failed', { error }));
        }
      } catch (broadcastError) {
        logger.error('error broadcasting CONVERSATION_NEW on DM reinitiation', { error: broadcastError });
      }
    }
  }

  const sealed = await sealReopenedDirect(prisma, nascentRegimeDeps(prisma), { conversation: existingDirect, enabledBy: userId });

  return {
    ...existingDirect,
    participants: withoutRequestColumns(existingDirect.participants),
    ...(sealed ?? {}),
    title: existingDirect.title || null
  };
}
