/**
 * LA CONVERSATION PRIVÉE D'UN BRING (#26042) : le tête-à-tête qu'on ouvrirait en touchant la personne, le chiffré
 * d'abord (`directPair.ts`), et ce que le serveur a le droit d'y apprendre.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { directLookupWheres, firstFound, serverReadsMode, type DirectPair } from '../conversations/directPair';
import { RANK_SELECT, highestRankedConversation } from '../conversations/highestRanked';
import { isConversationClosed } from '../messaging/conversationWriteAdmission';

/** `readable` : le serveur la lit (jamais de bout en bout, ni sous un mode inconnu). `writable` : et elle est ouverte. */
export type BringConversation = { readonly id: string; readonly readable: boolean; readonly writable: boolean };

export async function bringConversationOf(prisma: Pick<PrismaClient, 'conversation'>, pair: DirectPair): Promise<BringConversation | null> {
  const found = await firstFound(directLookupWheres(pair, { plaintext: false }), (where) =>
    highestRankedConversation((stream) => prisma.conversation.findFirst({
      where: { ...where, ...stream.where },
      orderBy: stream.orderBy,
      select: { ...RANK_SELECT, encryptionMode: true, isActive: true, closedAt: true },
    })));
  if (!found) return null;
  const readable = serverReadsMode(found.encryptionMode);
  return { id: found.id, readable, writable: readable && !isConversationClosed(found) };
}

/**
 * Le serveur peut-il apprendre la RÉPONSE choisie ? Non dans une conversation chiffrée de bout en bout (décision du
 * porteur, 2026-12-23), et non quand il n'a pas pu lire le mode. Sans conversation, celle qui naîtrait se lit.
 */
export async function serverMayLearnReply(prisma: Pick<PrismaClient, 'conversation'>, pair: DirectPair, report: (message: string, error: unknown) => void): Promise<boolean> {
  try {
    return (await bringConversationOf(prisma, pair))?.readable ?? true;
  } catch (error) {
    report('Bring conversation mode unreadable', error);
    return false;
  }
}
