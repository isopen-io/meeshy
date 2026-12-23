import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { getCacheStore } from '../services/CacheStore';
import { blockCacheKey, BLOCK_CACHE_TTL_SECONDS } from './block-cache';
import { isBlockedBetween } from './blocking';

/** Le verdict de blocage d'un tête-à-tête, gardé cinq minutes par paire ; poser ou lever un blocage l'efface. */
export async function isDirectMessageBlocked(
  prisma: Pick<PrismaClient, 'conversation' | 'user'>,
  conversationId: string,
  userId: string,
): Promise<boolean> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: {
      type: true,
      participants: {
        where: { isActive: true },
        select: { userId: true }
      }
    }
  });
  if (!conversation || (conversation.type !== 'direct' && conversation.type !== 'dm')) {
    return false;
  }
  const otherMemberIds = conversation.participants
    .map(p => p.userId)
    .filter((id): id is string => id !== null && id !== userId);
  if (otherMemberIds.length === 0) {
    return false;
  }
  const cacheStore = getCacheStore();
  for (const otherId of otherMemberIds) {
    const cacheKey = blockCacheKey(userId, otherId);
    const cached = await cacheStore.get(cacheKey);
    let blocked: boolean;
    if (cached !== null) {
      blocked = cached === '1';
    } else {
      blocked = await isBlockedBetween(prisma, userId, otherId);
      await cacheStore.set(cacheKey, blocked ? '1' : '0', BLOCK_CACHE_TTL_SECONDS);
    }
    if (blocked) {
      return true;
    }
  }
  return false;
}
