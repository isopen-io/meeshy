import { isCurrentHref } from '@/lib/router';
import { THREAD_ANCHOR_PARAM } from '@/lib/view/thread-anchor';
import { href, navigate } from '@/routes/route-table';

import type { KernelChatsPlace } from './kernel-chats-door';

/** Ouvre la conversation sur le message visé, comme un avis touché (#26055). */
export function openInChats({ conversationId, messageId }: KernelChatsPlace): void {
  const thread = href('thread', { conversation: conversationId });
  const target = messageId === null ? thread : href('thread', { conversation: conversationId }, { [THREAD_ANCHOR_PARAM]: messageId });
  if (messageId === null || !isCurrentHref(target)) return navigate(target);
  /* Le fil est déjà ouvert à cette adresse : la quitter puis y revenir redemande le message. */
  navigate(thread, true);
  setTimeout(() => navigate(target, true));
}
