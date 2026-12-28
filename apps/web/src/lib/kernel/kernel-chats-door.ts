import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';
import type { KernelKeptMessageBody } from '@meeshy/shared/types/kernel-kept';

import { anySignal, timeoutSignal } from '@/lib/api/abort';
import { findCachedConversation } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import type { ApiFailure, HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';

import { unstored } from './kernel-unstored';

export type KernelKeptOrigin = Pick<KernelKeptMessageBody['ref'], 'conversationId' | 'messageId'>;
/** Où ouvrir : la conversation, sur ce message s'il y est encore. */
export type KernelChatsPlace = { readonly conversationId: string; readonly messageId: string | null };
/** `message-gone` (#26055) : la conversation est là, le message n'y est plus. */
export type KernelChatsAnswer = 'reachable' | 'message-gone' | 'gone' | 'unreachable';
export type KernelChatsDoor = { readonly answer: (origin: KernelKeptOrigin, signal: AbortSignal) => Promise<KernelChatsAnswer> };

/** Ce que la question du message a pour répondre ; au-delà, on n'affirme rien de lui. */
const PATIENCE_MS = 4_000;
const AROUND = 'limit=5&include_replies=false&include_translations=false';

/** Elle n'existe plus, ou n'est plus à nous : le même refus. Sans le code de la passerelle, il vient d'un intermédiaire et ne prouve rien. */
const isGone = ({ status, code }: ApiFailure): boolean => (status === 404 || status === 410) && code !== undefined;

/** D'un message gardé à sa conversation (`KernelChatsDoor` d'iOS). On ne quitte le Kernel qu'une fois sûr qu'elle existe encore. */
export function createKernelChatsDoor({ transport, isKnown, patienceMs = PATIENCE_MS }: { readonly transport: Pick<HttpTransport, 'request'>; /** L'app la sait active : la passerelle n'a pas à le redire. */ readonly isKnown: (conversationId: string) => boolean; readonly patienceMs?: number }): KernelChatsDoor {
  const { request } = unstored(transport);

  /** `null` : hors ligne ou trop lent. Un message retiré manque à la page qui l'entoure. */
  const holds = ({ conversationId, messageId }: KernelKeptOrigin, leaving: AbortSignal): Promise<boolean | null> => {
    const signal = anySignal([leaving, timeoutSignal(patienceMs)]);
    const asked = request<readonly { readonly id: string }[]>({ method: 'GET', path: `${conversationsEndpoints.byIdMessages(conversationId)}?around=${encodeURIComponent(messageId)}&${AROUND}`, signal });
    const late = new Promise<null>((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
    return Promise.race([asked.then((page) => (page.ok ? page.data.some(({ id }) => id === messageId) : null)), late]);
  };

  return {
    async answer(origin, signal) {
      if (!isKnown(origin.conversationId)) {
        const served = await request<{ readonly isActive?: boolean }>({ method: 'GET', path: `${conversationsEndpoints.byId(origin.conversationId)}?fields=isActive`, signal });
        if (!served.ok) return isGone(served) ? 'gone' : 'unreachable';
        if (served.data.isActive === false) return 'gone';
      }
      return (await holds(origin, signal)) === false ? 'message-gone' : 'reachable';
    },
  };
}

export const kernelChatsDoor = createKernelChatsDoor({ transport: apiDeps.transport, isKnown: (id) => findCachedConversation(appQueryClient, id)?.isActive === true });
