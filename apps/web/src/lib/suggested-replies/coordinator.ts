import type {
  SuggestedRepliesPlan,
  SuggestedRepliesPlanInput,
  SuggestedReply,
  SuggestedReplyCandidate,
  SuggestedReplySilenceReason,
} from '@meeshy/shared/types/suggested-replies';
import { acceptSuggestedReplies, isSuggestedReplyItemAdmitted, planSuggestedReplies } from '@meeshy/shared/utils/suggested-replies/index';

import type { SuggestedReplyEngine } from './engine';

/**
 * LE COORDINATEUR DES RÉPONSES SUGGÉRÉES (#22910) — UNE liste par ancre : celle du
 * modèle si elle arrive à temps et passe la loi, sinon le plancher à l'échéance, sinon
 * rien. Elle ne se montre que prête et ne change plus jusqu'à l'ancre suivante.
 *
 * Tout vit en mémoire. La génération s'annule à la première frappe, au départ du fil, à
 * une nouvelle ancre et au changement de portée (conversation, régime de chiffrement) ;
 * un résultat tardif est ignoré. La liste meurt quand un élément protégé de son contexte
 * est re-scellé ou expire, et ne revient pas pour cette ancre.
 */
export const SUGGESTED_REPLIES_DEADLINE_MS = 1500;

export type SuggestedRepliesInput = SuggestedRepliesPlanInput & {
  /** Ce qui, en changeant, rend tout caduc : la conversation et son régime de chiffrement. */
  readonly scope: string;
};

export type SuggestedRepliesRow = {
  readonly anchorId: string;
  readonly language: string;
  readonly replies: readonly SuggestedReply[];
};

export type SuggestedRepliesCoordinator = {
  readonly update: (input: SuggestedRepliesInput) => void;
  readonly row: () => SuggestedRepliesRow | null;
  readonly subscribe: (listener: () => void) => () => void;
  readonly dispose: () => void;
};

export type Schedule = (run: () => void, ms: number) => () => void;

type SuggestPlan = Extract<SuggestedRepliesPlan, { readonly kind: 'suggest' }>;

type Entry = {
  readonly anchorId: string;
  readonly language: string;
  readonly protectedIds: readonly string[];
  readonly expiresAt: number | null;
  readonly controller: AbortController;
  readonly cancelTimers: () => void;
  /** `undefined` tant que rien n'est tranché ; `null` : ni le modèle ni le plancher n'ont rien donné. */
  readonly outcome: SuggestedRepliesRow | null | undefined;
};

/** Ces silences masquent la rangée sans la défaire : elle revient, la même, quand ils cessent. */
const PASSING: ReadonlySet<SuggestedReplySilenceReason> = new Set(['composer-not-empty', 'anchor-not-displayed']);

const browserSchedule: Schedule = (run, ms) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

const isAlive = (entry: Entry, input: SuggestedRepliesInput): boolean => {
  if (entry.expiresAt !== null && input.now >= entry.expiresAt) return false;
  const byId = new Map(input.items.map((item) => [item.id, item]));
  return entry.protectedIds.every((id) => {
    const item = byId.get(id);
    return item !== undefined && isSuggestedReplyItemAdmitted(item, input.witness, input.now);
  });
};

export function createSuggestedRepliesCoordinator(deps: {
  readonly engine: SuggestedReplyEngine;
  readonly deadlineMs?: number;
  readonly schedule?: Schedule;
}): SuggestedRepliesCoordinator {
  const deadlineMs = deps.deadlineMs ?? SUGGESTED_REPLIES_DEADLINE_MS;
  const schedule = deps.schedule ?? browserSchedule;
  const listeners = new Set<() => void>();
  let scope: string | null = null;
  let entry: Entry | null = null;
  let retired: string | null = null;
  let shownAnchor: string | null = null;
  let row: SuggestedRepliesRow | null = null;
  let disposed = false;

  const refresh = (): void => {
    const next = entry !== null && entry.anchorId === shownAnchor ? (entry.outcome ?? null) : null;
    if (next === row) return;
    row = next;
    listeners.forEach((listener) => listener());
  };

  const drop = ({ retire }: { readonly retire: boolean }): void => {
    if (entry === null) return;
    entry.controller.abort();
    entry.cancelTimers();
    if (retire) retired = entry.anchorId;
    entry = null;
  };

  const start = (plan: SuggestPlan, incomingText: string | null, now: number): void => {
    const controller = new AbortController();
    const owns = (): boolean => entry !== null && entry.controller === controller;
    const settle = (candidates: readonly SuggestedReplyCandidate[]): void => {
      if (!owns() || entry === null || entry.outcome !== undefined) return;
      const replies = acceptSuggestedReplies({ candidates, replyLanguage: plan.replyLanguage, incomingText, floor: plan.floor });
      controller.abort();
      entry = { ...entry, outcome: replies === null ? null : { anchorId: plan.anchorId, language: plan.replyLanguage, replies } };
      refresh();
    };
    const expire = (): void => {
      if (!owns()) return;
      drop({ retire: true });
      refresh();
    };
    const { expiresAt } = plan.context;
    const cancels = [schedule(() => settle([]), deadlineMs), ...(expiresAt === null ? [] : [schedule(expire, Math.max(0, expiresAt - now))])];
    entry = {
      anchorId: plan.anchorId,
      language: plan.replyLanguage,
      protectedIds: plan.context.protectedIds,
      expiresAt,
      controller,
      cancelTimers: () => cancels.forEach((cancel) => cancel()),
      outcome: undefined,
    };
    deps.engine.generate(plan.context, plan.replyLanguage, controller.signal).then(settle, () => settle([]));
  };

  const keepsThrough = (current: Entry, plan: SuggestedRepliesPlan): boolean => {
    if (plan.kind === 'suggest') return current.anchorId === plan.anchorId && current.language === plan.replyLanguage;
    if (plan.reason === 'composer-not-empty') return current.outcome !== undefined;
    return PASSING.has(plan.reason);
  };

  return {
    update: (input) => {
      if (disposed) return;
      if (input.scope !== scope) {
        drop({ retire: false });
        retired = null;
        scope = input.scope;
      }
      if (entry !== null && !isAlive(entry, input)) drop({ retire: true });
      const plan = planSuggestedReplies(input);
      if (entry !== null && !keepsThrough(entry, plan)) drop({ retire: false });
      shownAnchor = plan.kind === 'suggest' ? plan.anchorId : null;
      if (plan.kind === 'suggest' && entry === null && retired !== plan.anchorId) {
        start(plan, input.items.at(-1)?.text ?? null, input.now);
      }
      refresh();
    },
    row: () => row,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => {
      disposed = true;
      drop({ retire: false });
      shownAnchor = null;
      row = null;
      listeners.clear();
    },
  };
}
