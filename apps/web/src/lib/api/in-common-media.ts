import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';

import { unwrap } from './client';
import { decodeInCommon, IN_COMMON_MEDIA_LIMIT, IN_COMMON_STALE_TIME, inCommonQueryKey, type InCommonDeps, type InCommonMedia } from './in-common';

/**
 * **LA SUITE DE NOS MÉDIAS PARTAGÉS** (#20539) — la même porte que « En commun », la partie `media` seule, reprise au
 * curseur que la première page a servi. Rien ne part à l'ouverture de la fiche : l'écran demande une page à la fois,
 * quand le défilement approche du bout de ce qu'il tient.
 */

export type SharedMediaPage = { readonly items: readonly InCommonMedia[]; readonly nextCursor: string | null };

export async function loadSharedMediaPage(params: InCommonDeps & { readonly userId: string; readonly cursor: string; readonly signal?: AbortSignal }): Promise<SharedMediaPage> {
  const query = new URLSearchParams({ parts: 'media', limit: String(IN_COMMON_MEDIA_LIMIT), cursor: params.cursor });
  const served = decodeInCommon(
    unwrap(
      await params.transport.request<unknown>({
        method: 'GET',
        path: `${usersEndpoints.byIdInCommon(params.userId)}?${query.toString()}`,
        ...(params.signal !== undefined ? { signal: params.signal } : {}),
      }),
    ),
  );
  return { items: served.media?.state === 'open' ? served.media.items : [], nextCursor: served.mediaCursor ?? null };
}

export const sharedMediaMoreOptions = (deps: InCommonDeps & { readonly userId: string; readonly cursor: string }) => ({
  queryKey: [...inCommonQueryKey(deps.userId), 'media', deps.cursor] as const,
  staleTime: IN_COMMON_STALE_TIME,
  retry: false,
  enabled: false,
  initialPageParam: deps.cursor,
  queryFn: ({ pageParam, signal }: { readonly pageParam: string; readonly signal: AbortSignal }) => loadSharedMediaPage({ ...deps, cursor: pageParam, signal }),
  getNextPageParam: (last: SharedMediaPage) => last.nextCursor ?? undefined,
});
