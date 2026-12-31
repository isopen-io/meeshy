import { safeLocalStorage } from '@/lib/storage';

import { apiDeps } from './deps';
import { appQueryClient } from './query-client';
import { reactionReplayQueueFor, replayPendingReactions, type ReactionReplayQueue } from './reaction-replay';
import { sessionIdentityKey, sessionStore } from './session';

/**
 * LA FILE DE REPRISE DES RÉACTIONS DU COMPTE TENU (#5868) — celle de
 * `reaction-replay.ts` liée aux instances de l'application, une par compte,
 * jamais lue sous un autre (motif `app-row-gestures.ts`). Un invité n'en a pas.
 */
let held: { readonly userId: string; readonly queue: ReactionReplayQueue } | null = null;

export function appReactionReplay(): ReactionReplayQueue | null {
  const { session } = sessionStore.getState();
  if (session.status !== 'authenticated') return null;
  const userId = session.user.id;
  if (held?.userId !== userId) held = { userId, queue: reactionReplayQueueFor(safeLocalStorage(), userId) };
  return held.queue;
}

export function replayAppReactions(): Promise<void> {
  return replayPendingReactions({ ...apiDeps, queryClient: appQueryClient, replay: appReactionReplay() });
}

/* L'identité change : la file se relit depuis le stockage du compte qui arrive. */
let identity = sessionIdentityKey(sessionStore.getState().session);
sessionStore.subscribe((state) => {
  const next = sessionIdentityKey(state.session);
  if (next === identity) return;
  identity = next;
  held = null;
});
