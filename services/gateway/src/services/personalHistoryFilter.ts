/**
 * The read half of the two per-user history-hiding features.
 *
 * The gateway has shipped both write halves for a long time:
 *   - `POST /api/conversations/:id/clear-history` writes
 *     `UserConversationPreferences.clearHistoryBefore` and broadcasts it to the
 *     user's other devices (`conversationPreferencesSync`);
 *   - `DELETE /api/messages/:id/delete-for-me` (and its bulk sibling) writes a
 *     `UserMessageDeletion` row.
 *
 * Nothing read either one back. Every message-serving query filtered on
 * `deletedAt: null` — the delete-for-EVERYONE tombstone — and on nothing else,
 * so "Message deleted from your view" and "Chat history cleared before X" were
 * both answers the API had no way of honouring: the next list, search, thread
 * or delta-sync served the content straight back. `@meeshy/shared` even ships
 * `filterDeletedMessages`/`getDeletedMessageIds` for exactly this, with zero
 * call sites.
 *
 * This module is the one place those two facts become a Prisma filter, so a
 * future read surface has one thing to call rather than two tables to remember.
 *
 * Two invariants the call sites depend on:
 *
 *   1. **It can only ever shrink a result set.** Callers already carry their own
 *      `createdAt` bounds (share-link history cut-off, `before`/`after` cursors)
 *      and, in `around` mode, an explicit `id: { in: [...] }` allowlist. Merging
 *      by spread would silently DROP the caller's bound when both sides set the
 *      same key; `applyPersonalHistoryHiding` merges bound-by-bound instead, and
 *      subtracts from an id allowlist rather than emitting an `in`/`notIn` pair
 *      whose intersection a reader has to compute in their head.
 *
 *   2. **A user with nothing hidden pays nothing.** The returned object is the
 *      caller's own when the hiding is empty, so the query plan of the
 *      overwhelming majority of reads is byte-identical to before.
 *
 * Failure posture: hiding history is a courtesy, showing a conversation is the
 * product. A lookup that throws degrades to `NO_PERSONAL_HIDING` (log + serve)
 * rather than failing the read — the opposite trade-off from an authorization
 * check, and deliberate.
 *
 * **But that posture belongs to the CALLER, and each axis ships THREE doors**
 * (#20873). An empty map is indistinguishable from a reader who hides nothing,
 * so a caller that must be able to say « I did not conclude » cannot take the
 * courtesy door — and a caller that must keep SERVING cannot take the
 * propagating one. The third door is the one most callers of this kind want:
 *
 * | the caller | the door | a failed lookup |
 * |---|---|---|
 * | SERVES a conversation, nothing to say about ignorance | `loadPersonalHistoryHiding*` | serve unfiltered, log — the courtesy above |
 * | must be able to say « I did not conclude » | `readPersonalHistoryHiding*` | PROPAGATES |
 * | must serve AND say it | `provenPersonalHistoryHiding*` | serves the same fallback, and says `proven: false` |
 *
 * The courtesy door is a PROJECTION of the third — the verdict thrown away —
 * exactly as `computeUnreadCounts` projects `measureUnreadCounts`. There is
 * one `catch` for the whole module, so the fallback cannot drift between the
 * two phrases.
 *
 * Why the third door had to exist, and this is the measured part (#20873): the
 * three unread axes took the COURTESY door, so a failed lookup produced a
 * tally over-counted by everything the reader had removed from their own view
 * — and `complete: true` certified it. Swapping them to the PROPAGATING door
 * fixed the lie and broke something else: `unreadVerdict.ts` promises that the
 * display fallback does not change for the REST readers and the list, and
 * those throw the verdict away, so they would have gone from a slightly-high
 * badge to a ZERO that nothing repairs IN THE INTERVAL (the web list runs at
 * the default `staleTime: 30_000` with `refetchOnMount`/`refetchOnWindowFocus`
 * by predicate — NOT `staleTime: Infinity`, which this comment claimed until
 * #20939 measured it; the iOS app-icon badge, written to disk cache, does
 * survive a restart). Both publics are served only by keeping the count and
 * naming the ignorance beside it.
 *
 * Related but NOT the mechanism used here: `UnreadableHidingPosture`
 * (`messaging/messageReadAccess.ts`) names the same choice as `'serve' |
 * 'refuse'` for the single-reader READ-ACCESS law, where `readingLawOf`
 * — private to that module — picks between the first two doors. The unread
 * axes call these functions directly; a change to that posture type does NOT
 * reach them.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { logger } from '../utils/logger';

export interface PersonalHistoryHiding {
  /** Messages strictly older than this instant are hidden from this user. */
  readonly clearHistoryBefore: Date | null;
  /** Individual messages this user removed from their own view. */
  readonly hiddenMessageIds: readonly string[];
}

export const NO_PERSONAL_HIDING: PersonalHistoryHiding = Object.freeze({
  clearHistoryBefore: null,
  hiddenMessageIds: Object.freeze([]) as readonly string[],
});

export const hidesNothing = (hiding: PersonalHistoryHiding): boolean =>
  hiding.clearHistoryBefore === null && hiding.hiddenMessageIds.length === 0;

/**
 * L'EMPREINTE d'un masquage, pour une clé de cache (#17076).
 *
 * Elle vit ici, avec le type, et pas chez l'appelant : deux appelants qui
 * composeraient leur propre empreinte pourraient se croire d'accord et ne pas
 * l'être. Les ids sont TRIÉS, parce que l'ordre d'une lecture Prisma n'est pas
 * garanti et qu'une empreinte qui dépend de l'ordre rate le cache sans jamais
 * le dire.
 *
 * Un masquage VIDE rend la chaîne vide — le cas écrasant, et celui qui doit
 * coûter le moins.
 */
export const hidingFingerprint = (hiding: PersonalHistoryHiding): string =>
  hidesNothing(hiding)
    ? ''
    : `${hiding.clearHistoryBefore?.toISOString() ?? ''}#${[...hiding.hiddenMessageIds].sort().join(',')}`;

type DateBound = { gte?: Date; gt?: Date; lt?: Date; lte?: Date };
type IdBound = { in?: string[]; notIn?: string[] };

const mergeCreatedAtLowerBound = (existing: unknown, cutoff: Date): DateBound => {
  if (existing === null || existing === undefined || typeof existing !== 'object') {
    return { gte: cutoff };
  }

  const bound = { ...(existing as DateBound) };
  // `gt` and `gte` both express a lower bound. Keeping whichever is stricter is
  // what makes this merge unable to widen: a share link that already starts the
  // history at `joinedAt` never loses that bound to a looser personal cut-off.
  const current = bound.gte ?? bound.gt;
  if (current !== undefined && current.getTime() >= cutoff.getTime()) {
    return bound;
  }

  delete bound.gt;
  return { ...bound, gte: cutoff };
};

const mergeIdBound = (existing: unknown, hiddenMessageIds: readonly string[]): IdBound => {
  const hidden = new Set(hiddenMessageIds);

  // `where.id` is a bare string wherever a route addresses ONE message (thread
  // root, single-message fetch). Replacing it with a `notIn` would widen the
  // query from "this message" to "every message but the hidden ones" — the one
  // way this function could ever return MORE rows than it was given. It becomes
  // a one-element allowlist instead, which the subtraction below empties when
  // that very message is the hidden one.
  if (typeof existing === 'string') {
    return { in: hidden.has(existing) ? [] : [existing] };
  }

  if (existing === null || existing === undefined || typeof existing !== 'object') {
    return { notIn: [...hiddenMessageIds] };
  }

  const bound = { ...(existing as IdBound) };

  // An explicit allowlist (`around` mode builds one) is narrowed in place. An
  // `in` alongside a `notIn` would be correct for Prisma but leaves the real
  // result set implicit; subtracting keeps the query self-describing.
  if (Array.isArray(bound.in)) {
    return { ...bound, in: bound.in.filter((id) => !hidden.has(id)) };
  }

  return {
    ...bound,
    notIn: Array.isArray(bound.notIn) ? [...bound.notIn, ...hiddenMessageIds] : [...hiddenMessageIds],
  };
};

/**
 * Merge the hiding into a Prisma `Message` where clause.
 *
 * Returns the input untouched (same reference) when nothing is hidden, and a
 * new object otherwise — the caller's clause is never mutated.
 */
export function applyPersonalHistoryHiding<W extends Record<string, unknown>>(
  where: W,
  hiding: PersonalHistoryHiding
): W {
  if (hidesNothing(hiding)) return where;

  const next: Record<string, unknown> = { ...where };

  if (hiding.clearHistoryBefore !== null) {
    next.createdAt = mergeCreatedAtLowerBound(where.createdAt, hiding.clearHistoryBefore);
  }

  if (hiding.hiddenMessageIds.length > 0) {
    next.id = mergeIdBound(where.id, hiding.hiddenMessageIds);
  }

  return next as W;
}

/**
 * The history cut-off restated as an EXCLUSIVE lower bound, in integer
 * milliseconds — the shape an in-memory counter can merge with a read floor.
 *
 * `applyPersonalHistoryHiding` emits `createdAt: { gte: cutoff }`: a message
 * written at exactly the cut-off is still visible. The unread counters compare
 * `getTime()` values with a strict `>` (the read floor is exclusive:
 * `createdAt > lastRead`), so the two bounds can only be collapsed into a
 * single `Math.max` once they speak the same language. `Date#getTime()` is an
 * integer number of milliseconds, which makes `>= c` exactly `> c − 1` — an
 * equality, not an approximation.
 */
export const exclusiveFloorMsFor = (hiding: PersonalHistoryHiding): number | null =>
  hiding.clearHistoryBefore === null ? null : hiding.clearHistoryBefore.getTime() - 1;

/**
 * Une lecture de masquage ET son verdict (#20873).
 *
 * `value` est le repli d'AFFICHAGE — le même que la porte de courtoisie sert,
 * fabriqué au même endroit, pour qu'il ne puisse pas diverger entre les deux
 * phrases. `proven: false` dit que ce repli n'est pas une mesure.
 *
 * La forme est celle que le dépôt emploie déjà pour une lecture dont
 * l'incomplétude se dit par le verdict (`MeasuredUnreadCounts`,
 * `LiveParticipantScan<Row>`).
 */
export interface ProvenHiding<T> {
  readonly proven: boolean;
  readonly value: T;
}

const hidingFallback = <T,>(label: string, fallback: T, context: Record<string, unknown>) =>
  (error: unknown): ProvenHiding<T> => {
    logger.warn(`[personalHistoryFilter] ${label}`, {
      ...context,
      error: error instanceof Error ? error.message : String(error),
    });
    return { proven: false, value: fallback };
  };

const proven = <T,>(value: T): ProvenHiding<T> => ({ proven: true, value });

export interface LoadPersonalHistoryHidingParams {
  /** Anonymous callers own neither table — they are served unfiltered. */
  readonly userId: string | undefined | null;
  readonly conversationId: string;
}

/**
 * The same lookup, WITHOUT the courtesy posture: it propagates.
 *
 * Serving a reader their own conversation is the product, so a failed lookup
 * there degrades to "serve" (`loadPersonalHistoryHiding` below). A caller that
 * EXPORTS content on the strength of "this reader can still see it" — a
 * forward (#9579) — cannot conclude anything from a lookup that did not
 * answer, and must be able to tell the two apart. `NO_PERSONAL_HIDING` alone
 * cannot say which one happened.
 */
export async function readPersonalHistoryHiding(
  prisma: PrismaClient,
  { userId, conversationId }: LoadPersonalHistoryHidingParams
): Promise<PersonalHistoryHiding> {
  if (!userId) return NO_PERSONAL_HIDING;

  const [prefs, deletions] = await Promise.all([
    prisma.userConversationPreferences.findFirst({
      where: { userId, conversationId },
      select: { clearHistoryBefore: true },
    }),
    prisma.userMessageDeletion.findMany({
      where: { userId, message: { conversationId } },
      select: { messageId: true },
    }),
  ]);

  const clearHistoryBefore = prefs?.clearHistoryBefore ?? null;
  const hiddenMessageIds = deletions.map((d) => d.messageId);

  if (clearHistoryBefore === null && hiddenMessageIds.length === 0) return NO_PERSONAL_HIDING;

  return { clearHistoryBefore, hiddenMessageIds };
}

/**
 * Serve AND say it: the courtesy fallback, plus the verdict that says it is one.
 */
export function provenPersonalHistoryHiding(
  prisma: PrismaClient,
  params: LoadPersonalHistoryHidingParams
): Promise<ProvenHiding<PersonalHistoryHiding>> {
  return readPersonalHistoryHiding(prisma, params).then(
    proven,
    hidingFallback('hiding lookup failed, serving unfiltered', NO_PERSONAL_HIDING, {
      conversationId: params.conversationId,
    })
  );
}

/** The courtesy door: {@link provenPersonalHistoryHiding} with the verdict thrown away. */
export async function loadPersonalHistoryHiding(
  prisma: PrismaClient,
  params: LoadPersonalHistoryHidingParams
): Promise<PersonalHistoryHiding> {
  return (await provenPersonalHistoryHiding(prisma, params)).value;
}

export interface LoadPersonalHistoryHidingByUserParams {
  /** Anonymous participants own neither table; `null`/`undefined` entries are dropped. */
  readonly userIds: ReadonlyArray<string | null | undefined>;
  readonly conversationId: string;
}

/**
 * The same batched lookup WITHOUT the courtesy posture: it propagates, like
 * `readPersonalHistoryHiding`. A caller that ANNOUNCES something to the readers
 * of a message (a capture notice, #9629) cannot conclude "nothing is hidden"
 * from a lookup that did not answer.
 */
export async function readPersonalHistoryHidingByUser(
  prisma: PrismaClient,
  { userIds, conversationId }: LoadPersonalHistoryHidingByUserParams
): Promise<Map<string, PersonalHistoryHiding>> {
  const result = new Map<string, PersonalHistoryHiding>();
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (ids.length === 0) return result;

  const [prefs, deletions] = await Promise.all([
    prisma.userConversationPreferences.findMany({
      where: { conversationId, userId: { in: ids }, clearHistoryBefore: { not: null } },
      select: { userId: true, clearHistoryBefore: true },
    }),
    prisma.userMessageDeletion.findMany({
      where: { userId: { in: ids }, message: { conversationId } },
      select: { userId: true, messageId: true },
    }),
  ]);

  const cutoffs = new Map<string, Date>();
  for (const row of prefs) {
    if (row.clearHistoryBefore) cutoffs.set(row.userId, row.clearHistoryBefore);
  }

  const hidden = new Map<string, string[]>();
  for (const row of deletions) {
    const bucket = hidden.get(row.userId);
    if (bucket) bucket.push(row.messageId);
    else hidden.set(row.userId, [row.messageId]);
  }

  for (const userId of new Set([...cutoffs.keys(), ...hidden.keys()])) {
    result.set(userId, {
      clearHistoryBefore: cutoffs.get(userId) ?? null,
      hiddenMessageIds: hidden.get(userId) ?? [],
    });
  }

  return result;
}

/**
 * Batched sibling for the surfaces that read ONE conversation on behalf of MANY
 * users at once — the unread fan-out, which recomputes every recipient's badge
 * on every committed message.
 *
 * Mirror image of `loadPersonalHistoryHidingByConversation` (one user, many
 * conversations); same contract, same failure posture, and same absence
 * convention: a user who hides nothing is absent from the map, so the read is
 * `map.get(userId) ?? NO_PERSONAL_HIDING`.
 *
 * A conversation whose participants are ALL anonymous — the normal shape behind
 * a share link — issues no query at all.
 */
export function provenPersonalHistoryHidingByUser(
  prisma: PrismaClient,
  params: LoadPersonalHistoryHidingByUserParams
): Promise<ProvenHiding<Map<string, PersonalHistoryHiding>>> {
  return readPersonalHistoryHidingByUser(prisma, params).then(
    proven,
    hidingFallback(
      'per-user hiding lookup failed, serving unfiltered',
      new Map<string, PersonalHistoryHiding>(),
      { conversationId: params.conversationId }
    )
  );
}

/** The courtesy door: {@link provenPersonalHistoryHidingByUser} with the verdict thrown away. */
export async function loadPersonalHistoryHidingByUser(
  prisma: PrismaClient,
  params: LoadPersonalHistoryHidingByUserParams
): Promise<Map<string, PersonalHistoryHiding>> {
  return (await provenPersonalHistoryHidingByUser(prisma, params)).value;
}

export interface LoadPersonalHistoryHidingByConversationParams {
  readonly userId: string | undefined | null;
  readonly conversationIds: readonly string[];
}

/**
 * The same batched lookup WITHOUT the courtesy posture: it propagates, like
 * `readPersonalHistoryHiding` and `readPersonalHistoryHidingByUser`.
 *
 * A caller that must be able to say "I did not count" — the unread tally,
 * whose verdict both clients read AUTHORITATIVELY (#20873) — cannot conclude
 * "this reader hides nothing in any of these conversations" from a lookup that
 * did not answer. The lookup being batched over every conversation asked for,
 * a failure proves nothing about any single one of them.
 */
export async function readPersonalHistoryHidingByConversation(
  prisma: PrismaClient,
  { userId, conversationIds }: LoadPersonalHistoryHidingByConversationParams
): Promise<Map<string, PersonalHistoryHiding>> {
  const result = new Map<string, PersonalHistoryHiding>();
  if (!userId || conversationIds.length === 0) return result;

  const ids = [...conversationIds];
  const [prefs, deletions] = await Promise.all([
    prisma.userConversationPreferences.findMany({
      where: { userId, conversationId: { in: ids }, clearHistoryBefore: { not: null } },
      select: { conversationId: true, clearHistoryBefore: true },
    }),
    prisma.userMessageDeletion.findMany({
      where: { userId, message: { conversationId: { in: ids } } },
      select: { messageId: true, message: { select: { conversationId: true } } },
    }),
  ]);

  const cutoffs = new Map<string, Date>();
  for (const row of prefs) {
    if (row.clearHistoryBefore) cutoffs.set(row.conversationId, row.clearHistoryBefore);
  }

  const hidden = new Map<string, string[]>();
  for (const row of deletions) {
    const conversationId = row.message?.conversationId;
    if (!conversationId) continue;
    const bucket = hidden.get(conversationId);
    if (bucket) bucket.push(row.messageId);
    else hidden.set(conversationId, [row.messageId]);
  }

  for (const conversationId of new Set([...cutoffs.keys(), ...hidden.keys()])) {
    result.set(conversationId, {
      clearHistoryBefore: cutoffs.get(conversationId) ?? null,
      hiddenMessageIds: hidden.get(conversationId) ?? [],
    });
  }

  return result;
}

/**
 * Batched sibling for the surfaces that read across many conversations at once
 * (conversation list preview, delta sync). Conversations that hide nothing are
 * absent from the map, so `map.get(id) ?? NO_PERSONAL_HIDING` is the read.
 */
export function provenPersonalHistoryHidingByConversation(
  prisma: PrismaClient,
  params: LoadPersonalHistoryHidingByConversationParams
): Promise<ProvenHiding<Map<string, PersonalHistoryHiding>>> {
  return readPersonalHistoryHidingByConversation(prisma, params).then(
    proven,
    hidingFallback(
      'batched hiding lookup failed, serving unfiltered',
      new Map<string, PersonalHistoryHiding>(),
      {}
    )
  );
}

/** The courtesy door: {@link provenPersonalHistoryHidingByConversation} with the verdict thrown away. */
export async function loadPersonalHistoryHidingByConversation(
  prisma: PrismaClient,
  params: LoadPersonalHistoryHidingByConversationParams
): Promise<Map<string, PersonalHistoryHiding>> {
  return (await provenPersonalHistoryHidingByConversation(prisma, params)).value;
}
