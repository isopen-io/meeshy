import type { PerformReactionDeps, ReactionPlan } from './reactions';
import { createOfflineQueue, type OfflineQueue } from '@/lib/offline-queue';
import type { SafeStorage } from '@/lib/storage';

import { boundToIdentity } from './identity-bound';
import { outcomeOf } from './outcome';
import type { ApiResult } from './http';

/**
 * **LA FILE DE REPRISE DES RÉACTIONS** (#5868) — sans réseau ou sur un 5xx,
 * l'emoji restait posé chez son auteur et n'arrivait jamais chez les autres.
 * Même contrat que les gestes de rangée (`row-gestures.ts`) : une file
 * PERSISTÉE par compte, une entrée par message et par emoji, rejouée en FIFO
 * à chaque (ré)authentification du temps réel et derrière toute réaction qui
 * aboutit ; purgée avec le compte (`purgeAccountLocalData`).
 *
 * Le rejeu ne re-compte rien : l'optimiste posé au toucher est resté. Un ajout
 * déjà posé (200) et un retrait déjà absent (404) sont des succès ; seul un
 * refus tranché défait le geste, une fois.
 */
export type PendingReaction = {
  readonly conversationId: string;
  readonly messageId: string;
  readonly emoji: string;
  readonly plan: Exclude<ReactionPlan, 'refused'>;
};

export type ReactionReplayQueue = OfflineQueue<PendingReaction>;

export const reactionReplayKey = ({ messageId, emoji }: Pick<PendingReaction, 'messageId' | 'emoji'>): string => `${messageId}:${emoji}`;

export const reactionReplayStorageKey = (userId: string): string => `meeshy.reaction-replay.u_${userId}`;

const filled = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** Le stockage est une FRONTIÈRE DE CONFIANCE : une entrée qui n'a pas exactement cette forme est écartée. */
export function parsePendingReaction(raw: unknown): PendingReaction | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { conversationId, messageId, emoji, plan } = raw as Readonly<Record<string, unknown>>;
  if (!filled(conversationId) || !filled(messageId) || !filled(emoji) || (plan !== 'add' && plan !== 'remove')) return null;
  return { conversationId, messageId, emoji, plan };
}

export function reactionReplayQueueFor(storage: SafeStorage, userId: string): ReactionReplayQueue {
  return createOfflineQueue<PendingReaction>({ storage, key: reactionReplayStorageKey(userId), parse: parsePendingReaction });
}

/** Le DERNIER geste commencé sur chaque clé, par file. */
const latestGestures = new WeakMap<ReactionReplayQueue, Map<string, PendingReaction>>();

const latestOf = (queue: ReactionReplayQueue): Map<string, PendingReaction> => {
  const latest = latestGestures.get(queue) ?? new Map<string, PendingReaction>();
  latestGestures.set(queue, latest);
  return latest;
};

/**
 * Un geste NEUF : s'il en remplace un en file, il prend sa place tout de suite
 * — un rejeu parti pendant son envoi ne remet jamais l'intention périmée. Rend
 * de quoi le garder (panne) ou le sortir (issue tranchée), sauf si un geste
 * plus récent a pris la clé entre-temps.
 */
export function beginReaction(queue: ReactionReplayQueue | null | undefined, gesture: PendingReaction): { readonly keep: () => void; readonly settle: () => void } {
  if (queue == null) return { keep: () => undefined, settle: () => undefined };
  const key = reactionReplayKey(gesture);
  const latest = latestOf(queue);
  latest.set(key, gesture);
  if (queue.pending().some((pending) => reactionReplayKey(pending) === key)) queue.enqueue(key, gesture);
  const whenLatest = (act: () => void) => () => {
    if (latest.get(key) === gesture) act();
  };
  return { keep: whenLatest(() => queue.enqueue(key, gesture)), settle: whenLatest(() => queue.remove(key)) };
}

/** Rejoue la file en FIFO, s'arrête à la première panne. */
export async function replayPendingReactions(params: PerformReactionDeps): Promise<void> {
  const queue = params.replay;
  if (queue == null || queue.size() === 0) return;
  /* La file est à son compte (#8682) : lié ici, avant tout chargement, le rejeu s'arrête s'il part. */
  const deps = { ...params, transport: boundToIdentity(params.transport) };
  const { sendReaction, showReaction } = await import('./reactions');
  const latest = latestOf(queue);
  await queue.flush(async (gesture) => {
    const key = reactionReplayKey(gesture);
    if (!latest.has(key)) latest.set(key, gesture);
    let result: ApiResult<unknown>;
    try {
      result = await sendReaction(deps, gesture);
    } catch {
      return false;
    }
    const outcome = outcomeOf(result);
    if (outcome === 'transient') return false;
    if (latest.get(key) !== gesture) return true;
    const refused = outcome === 'permanent' && !(gesture.plan === 'remove' && !result.ok && result.status === 404);
    showReaction(deps.queryClient, refused ? { ...gesture, plan: gesture.plan === 'add' ? 'remove' : 'add' } : gesture, { counted: refused });
    return true;
  });
}
