import type { Query } from '@tanstack/react-query';

import { unwrap } from './client';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { viewedStoryIds } from './story-viewed-store';
import { readSurface } from './surface-identity-refs';
import { isWholeReadDue, noteWholeRead } from './whole-reads';

/**
 * **CE QUI A CHANGÉ DANS LES STORIES, EN UNE LECTURE LÉGÈRE** (#26655) — `?updatedSince=` rend les stories créées ou
 * modifiées depuis la plus récente que cet onglet tient, et `meta.deletedIds` celles qui ont disparu. Même forme que
 * `conversations-delta.ts` : la borne vient de l'horloge du SERVEUR, en retrait de cinq secondes, et le corpus tenu se
 * lit à l'ARRIVÉE du delta, pour ne pas défaire un geste posé pendant le vol.
 *
 * Ce que le delta ne dit pas, et qui le dit :
 *  - une story échue (elle ne bouge plus) se retire ici, sauf la mienne, que son archive garde ;
 *  - une VUE ne date pas la story (`postCounters.ts` écrit le compteur sans `updatedAt`) : « vue ici » vient du magasin
 *    de la session, « vue sur un autre appareil » et le compte de vues de mes stories de la lecture entière suivante,
 *    que `story:viewed` devance ;
 *  - une story sortie de mon audience part elle aussi à cette lecture entière.
 */
const LAG_MS = 5_000;
export const SEEN_ELSEWHERE_INTERVAL_MS = 5 * 60_000;
/** Plus court quand une de MES stories est en ligne : on revient voir combien l'ont regardée. */
export const OWN_COUNTS_INTERVAL_MS = 60_000;

export type DeltaStory = {
  readonly id: string;
  readonly createdAt: string | Date;
  readonly updatedAt?: string | Date;
  readonly expiresAt?: string | Date | null;
  readonly isViewedByMe?: boolean;
  readonly author?: { readonly id: string };
};

/** `reader` : l'identité que porte le transport, `u:<id>` pour un compte. */
type Reading = { readonly reader: string | null; readonly now: number };

const instantOf = (value: string | Date | null | undefined): number => (value instanceof Date ? value.getTime() : Date.parse(value ?? ''));
const isMine = ({ author }: Pick<DeltaStory, 'author'>, { reader }: Reading): boolean => author !== undefined && `u:${author.id}` === reader;
const isOver = ({ expiresAt }: Pick<DeltaStory, 'expiresAt'>, { now }: Reading): boolean => instantOf(expiresAt) <= now;

/**
 * CE QUI EST ENCORE EN LIGNE, JUGÉ À LA PEINTURE (#26647) — un corpus tenu par les évènements ne se relit plus à chaque
 * montage, et une échéance ne s'annonce pas : elle se lit ici. La mienne reste, que son archive garde.
 */
export function stillUp<T extends Pick<DeltaStory, 'expiresAt' | 'author'>>(rows: readonly T[], reading: Reading): readonly T[] {
  const kept = rows.filter((row) => !isOver(row, reading) || isMine(row, reading));
  return kept.length === rows.length ? rows : kept;
}

function watermarkOf(held: readonly DeltaStory[]): string | undefined {
  const latest = Math.max(...held.map(({ updatedAt }) => instantOf(updatedAt)).filter((at) => !Number.isNaN(at)));
  return Number.isFinite(latest) ? new Date(latest - LAG_MS).toISOString() : undefined;
}

type Delta<T> = { readonly rows: readonly T[]; readonly gone: ReadonlySet<unknown> };

/** `null` quand la réponse ne prouve pas qu'elle a tout dit : page pleine, retraits tronqués ou tus. */
function deltaOf<T>(result: Extract<ApiResult<readonly T[]>, { readonly ok: true }>): Delta<T> | null {
  const { deletedIds, deletedIdsTruncated } = result.meta ?? {};
  if (!Array.isArray(deletedIds) || deletedIdsTruncated === true || result.pagination?.hasMore === true) return null;
  return { rows: result.data, gone: new Set(deletedIds) };
}

function withDelta<T extends DeltaStory>(held: readonly T[], { rows, gone }: Delta<T>, reading: Reading): readonly T[] {
  const served = new Set(rows.map(({ id }) => id));
  const seen = viewedStoryIds();
  const kept = held.filter((story) => !served.has(story.id) && !gone.has(story.id) && (!isOver(story, reading) || isMine(story, reading)));
  return [...rows, ...kept]
    .map((story) => (seen.has(story.id) && story.isViewedByMe !== true ? { ...story, isViewedByMe: true } : story))
    .sort((a, b) => instantOf(b.createdAt) - instantOf(a.createdAt) || (a.id < b.id ? 1 : -1));
}

/** Le `persister` d'un corpus de stories ; `queryFn` reste sa lecture entière. */
export function rereadsStoriesByDelta<T extends DeltaStory>(transport: HttpTransport, request: HttpRequest, now: () => number = Date.now) {
  return async <C extends { readonly signal: AbortSignal }>(readWhole: (context: C) => readonly T[] | Promise<readonly T[]>, context: C, query: Query): Promise<readonly T[]> => {
    const held = () => (query.state.data as readonly T[] | undefined) ?? [];
    const reading: Reading = { reader: transport.identity?.() ?? null, now: now() };
    const watched = held().some((story) => isMine(story, reading) && !isOver(story, reading));
    const due = isWholeReadDue(query, reading.now, watched ? OWN_COUNTS_INTERVAL_MS : SEEN_ELSEWHERE_INTERVAL_MS);
    const since = due ? undefined : watermarkOf(held());
    if (since !== undefined) {
      const result = await readSurface<readonly T[]>({ transport }, 'feed', { ...request, path: `${request.path}&updatedSince=${encodeURIComponent(since)}`, signal: context.signal });
      if (!result.ok) unwrap(result);
      const delta = result.ok ? deltaOf(result) : null;
      if (delta !== null) return withDelta(held(), delta, reading);
    }
    const whole = await readWhole(context);
    noteWholeRead(query, reading.now);
    return whole;
  };
}
