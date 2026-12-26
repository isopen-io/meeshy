import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { unsetOrNull } from '../../utils/prisma-unset';

/**
 * « À effacer tout de suite » (#24284) : une échéance de purge que la purge générale n'écrit jamais. Elle se finit par
 * `resumeForgottenExchanges`, sans attendre les 48 h ni l'interrupteur de la purge générale.
 */
export const PURGE_AT_ONCE = new Date(0);

export type LateMessagePrisma = { readonly conversation: Pick<PrismaClient['conversation'], 'updateMany'> };

/**
 * Un message admis avant la fermeture et écrit APRÈS la purge : `purgeAfter` est redevenu nul, plus rien ne reviendrait
 * l'effacer. La purge se réarme pour lui ; avant elle, l'échéance en cours suffit et ne bouge pas.
 */
export async function rearmPurgeForLateMessage(prisma: LateMessagePrisma, conversationId: string): Promise<void> {
  await prisma.conversation.updateMany({
    where: { id: conversationId, deletedAt: { not: null }, ...unsetOrNull('purgeAfter') },
    data: { purgeAfter: PURGE_AT_ONCE },
  });
}
