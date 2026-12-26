import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { getCacheStore } from '../services/CacheStore';
import { blockCacheKey, BLOCK_CACHE_TTL_SECONDS } from './block-cache';
import { isBlockedBetween } from './blocking';

type BlockReader = Pick<PrismaClient, 'conversation' | 'participant' | 'user'>;

/**
 * Les autres comptes d'un tête-à-tête, vide pour toute autre conversation. Le type se lit d'abord : un groupe ou le
 * salon global chargeait tous ses membres à chaque envoi, pour une liste dont rien ne se servait (#26466).
 */
async function directPeersOf(prisma: BlockReader, conversationId: string, userId: string): Promise<readonly string[]> {
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { type: true } });
  if (conversation?.type !== 'direct' && conversation?.type !== 'dm') return [];
  const members = await prisma.participant.findMany({ where: { conversationId, isActive: true }, select: { userId: true } });
  return members.map((member) => member.userId).filter((id): id is string => id !== null && id !== userId);
}

async function keptVerdict(prisma: BlockReader, userId: string, otherId: string): Promise<boolean> {
  const cacheStore = getCacheStore();
  const cacheKey = blockCacheKey(userId, otherId);
  const cached = await cacheStore.get(cacheKey);
  if (cached !== null) return cached === '1';
  const blocked = await isBlockedBetween(prisma, userId, otherId);
  await cacheStore.set(cacheKey, blocked ? '1' : '0', BLOCK_CACHE_TTL_SECONDS);
  return blocked;
}

const isBlockedWithAny = async (peers: readonly string[], verdict: (otherId: string) => Promise<boolean>): Promise<boolean> => {
  for (const otherId of peers) {
    if (await verdict(otherId)) return true;
  }
  return false;
};

/** Le verdict de blocage d'un tête-à-tête, gardé cinq minutes par paire ; poser ou lever un blocage l'efface. */
export async function isDirectMessageBlocked(prisma: BlockReader, conversationId: string, userId: string): Promise<boolean> {
  return isBlockedWithAny(await directPeersOf(prisma, conversationId, userId), (otherId) => keptVerdict(prisma, userId, otherId));
}

/** Le même verdict, relu en base : l'envoi REST ne s'est jamais fié au verdict gardé. */
export async function isDirectMessageBlockedNow(prisma: BlockReader, conversationId: string, userId: string): Promise<boolean> {
  return isBlockedWithAny(await directPeersOf(prisma, conversationId, userId), (otherId) => isBlockedBetween(prisma, userId, otherId));
}
