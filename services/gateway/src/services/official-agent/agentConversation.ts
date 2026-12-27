import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { directLookupWheres, firstSharedFound, type DirectPair } from '../conversations/directPair';
import { officialAgentId } from './account';

/**
 * « Est-ce le tête-à-tête d'une personne avec l'agent ? » (#24284). L'agent n'entre dans
 * aucune autre conversation et n'en change jamais : le verdict d'une conversation est
 * définitif, il se garde. Un compte d'agent encore absent ne prouve rien et ne se garde pas.
 */
type AgentConversationPrisma = Pick<PrismaClient, 'user' | 'participant'>;

const VERDICTS_MAX = 5000;
const verdictsByClient = new WeakMap<object, Map<string, boolean>>();

const verdictsOf = (prisma: object): Map<string, boolean> => {
  const known = verdictsByClient.get(prisma);
  if (known) return known;
  const fresh = new Map<string, boolean>();
  verdictsByClient.set(prisma, fresh);
  return fresh;
};

export async function isAgentConversation(prisma: AgentConversationPrisma, conversationId: string): Promise<boolean> {
  const verdicts = verdictsOf(prisma);
  const known = verdicts.get(conversationId);
  if (known !== undefined) return known;
  const agentId = await officialAgentId(prisma);
  if (!agentId) return false;
  const seat = await prisma.participant.findFirst({
    where: { conversationId, userId: agentId, conversation: { type: 'direct' } },
    select: { id: true },
  });
  verdicts.set(conversationId, seat !== null);
  const oldest = verdicts.size > VERDICTS_MAX ? verdicts.keys().next().value : undefined;
  if (oldest !== undefined) verdicts.delete(oldest);
  return seat !== null;
}

/** Le tête-à-tête vivant de la personne avec l'agent ; `null` tant qu'elle ne l'a pas activé. */
export async function findAgentConversation(prisma: PrismaClient, pair: DirectPair): Promise<string | null> {
  const found = await firstSharedFound(prisma, pair, directLookupWheres(pair, { plaintext: true }), (where) =>
    prisma.conversation.findFirst({ where, orderBy: { createdAt: 'desc' }, select: { id: true } }),
  );
  return found?.id ?? null;
}
