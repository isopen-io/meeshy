import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { purgeConversation, type ObsoleteAttachmentRemover, type ObsoletePurgePrisma } from '../../jobs/obsolete-conversation-purge';
import { PURGE_AT_ONCE } from '../conversations/immediatePurge';
import { obsoleteConversation, type ObsoleteConversationDeps } from '../conversations/obsoleteConversation';
import { getSharedDeliveryQueue } from '../delivery-queue-registry';
import { purgeTranslationCacheFor } from '../message-translation/translationCacheRegistry';
import { officialAgentIdEvenDisabled } from './account';
import type { OfficialAssistant } from './assistant';

/**
 * « OUBLIER NOTRE ÉCHANGE » (#24284) — supprimé des deux côtés, tout de suite.
 *
 * La conversation se ferme et reçoit sa marque dans la MÊME écriture, quitte la liste de tous les
 * appareils, la réponse en route s'arrête, puis messages, pièces, notifications et copies en file
 * s'effacent. Où que l'effacement s'arrête, la marque est là et `resumeForgottenExchanges` le finit :
 * il n'attend ni les 48 h ni l'interrupteur de la purge générale
 * (`OBSOLETE_CONVERSATION_PURGE_ENABLED`), qui ne vise que les autres conversations.
 *
 * Un compte d'agent DÉSACTIVÉ n'empêche rien. Un compte introuvable fait échouer le geste : on ne
 * dit jamais « effacé » de ce qu'on n'a pas su chercher.
 */

export const FORGOTTEN_PURGE_AFTER = PURGE_AT_ONCE;

export class AgentAccountNotFound extends Error {}

export type ForgetExchangeDeps = Pick<ObsoleteConversationDeps, 'io' | 'manager' | 'announcer'> & {
  readonly prisma: PrismaClient;
  readonly attachments: ObsoleteAttachmentRemover;
  readonly answering: Pick<OfficialAssistant, 'stop' | 'settled'> | null;
  readonly report: (message: string, error: unknown) => void;
};

/** Tous les têtes-à-têtes de la personne avec l'agent, vivants, fermés ou quittés. */
async function exchangesWith(prisma: PrismaClient, userId: string, agentId: string): Promise<readonly string[]> {
  const seats = await prisma.participant.findMany({
    where: { userId: agentId, conversation: { type: 'direct', participants: { some: { userId } } } },
    select: { conversationId: true },
  });
  return [...new Set(seats.map((seat) => seat.conversationId))];
}

type Eraser = { readonly prisma: PrismaClient; readonly attachments: ObsoleteAttachmentRemover };

const markForgotten = (prisma: PrismaClient, where: { readonly id: string; readonly purgeAfter?: { readonly not: null } }) =>
  prisma.conversation.updateMany({ where, data: { purgeAfter: FORGOTTEN_PURGE_AFTER } });

/**
 * Les copies hors base d'abord (elles se nomment par leurs messages), puis tout le contenu. Rejouable.
 * Un message admis avant la fermeture peut s'écrire pendant la purge : la marque se repose pour lui, et celui
 * qui s'écrit plus tard encore la repose lui-même (`rearmPurgeForLateMessage`).
 */
async function eraseContent({ prisma, attachments }: Eraser, conversationId: string): Promise<boolean> {
  const messages = await prisma.message.findMany({ where: { conversationId }, select: { id: true } });
  const ids = messages.map((message) => message.id);
  purgeTranslationCacheFor(ids);
  const queue = getSharedDeliveryQueue();
  if (queue) await Promise.all(ids.map((id) => queue.purgeMessage(id)));
  if (!(await purgeConversation(prisma as ObsoletePurgePrisma, attachments, conversationId))) return false;
  const late = await prisma.message.findFirst({ where: { conversationId }, select: { id: true } });
  if (late) await markForgotten(prisma, { id: conversationId });
  return late === null;
}

/** Ferme et marque. Rend normalement dès que la marque est posée, même si la suite (annonces, notifications) a échoué. */
async function closeForgotten(deps: ForgetExchangeDeps, conversationId: string, userId: string): Promise<void> {
  const { prisma, report } = deps;
  try {
    await obsoleteConversation(deps, { conversationId, actorId: userId, purgeAfter: FORGOTTEN_PURGE_AFTER });
    await markForgotten(prisma, { id: conversationId, purgeAfter: { not: null } });
  } catch (error) {
    const closed = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { purgeAfter: true } });
    if (closed?.purgeAfter?.getTime() !== FORGOTTEN_PURGE_AFTER.getTime()) throw error;
    report('agent exchange: closed and marked, but not fully announced', error);
  }
}

/** Rend `false` quand un échange est encore en cours d'effacement (la reprise le finira). LÈVE si l'un n'a pas pu être retiré. */
export async function forgetExchange(deps: ForgetExchangeDeps, userId: string): Promise<boolean> {
  const { prisma, answering, report } = deps;
  const agentId = await officialAgentIdEvenDisabled(prisma);
  if (!agentId) throw new AgentAccountNotFound();
  let erased = true;
  for (const conversationId of await exchangesWith(prisma, userId, agentId)) {
    await closeForgotten(deps, conversationId, userId);
    try {
      answering?.stop(userId);
      await answering?.settled(conversationId);
      erased = (await eraseContent(deps, conversationId)) && erased;
    } catch (error) {
      erased = false;
      report('agent exchange: erasure left to its resume', error);
    }
  }
  return erased;
}

export type ForgottenResume = { readonly found: number; readonly erased: number };

const RESUMED_PER_PAGE = 100;

/**
 * Finit les effacements demandés par « Oublier » qu'une panne a interrompus. Ne touche QUE ce
 * qui porte sa marque : un tête-à-tête fermé et effacé, dont l'agent est (ou était) membre.
 * Chaque passe les parcourt TOUS : un échec tenace ne cache jamais les suivants.
 */
export async function resumeForgottenExchanges({ report, ...eraser }: Eraser & Pick<ForgetExchangeDeps, 'report'>): Promise<ForgottenResume> {
  const { prisma } = eraser;
  const agentId = await officialAgentIdEvenDisabled(prisma);
  if (!agentId) return { found: 0, erased: 0 };
  let found = 0;
  let erased = 0;
  let after: string | null = null;
  for (;;) {
    const marked: readonly { readonly id: string; readonly participants: readonly { readonly userId: string | null }[] }[] =
      await prisma.conversation.findMany({
        where: { purgeAfter: FORGOTTEN_PURGE_AFTER, deletedAt: { not: null }, isActive: false, type: 'direct', ...(after ? { id: { gt: after } } : {}) },
        select: { id: true, participants: { select: { userId: true } } },
        orderBy: { id: 'asc' },
        take: RESUMED_PER_PAGE,
      });
    for (const { id } of marked.filter(({ participants }) => participants.length === 0 || participants.some(({ userId }) => userId === agentId))) {
      found += 1;
      try {
        if (await eraseContent(eraser, id)) erased += 1;
      } catch (error) {
        report('agent exchange: erasure still failing, tried again at the next pass', error);
      }
    }
    const last = marked.at(-1);
    if (!last || marked.length < RESUMED_PER_PAGE) return { found, erased };
    after = last.id;
  }
}
