import { useQueries, useQueryClient } from '@tanstack/react-query';

import type { ContentLinkTarget } from '@meeshy/shared/utils/content-link';

import {
  contentLinkTargetQueryOptions,
  contentPostQueryOptions,
  contentPostStateOf,
  contentTargetStateOf,
  type ContentCardDeps,
} from '@/lib/api/content-card';
import type { FeedPost } from '@/lib/api/feed-pages';
import type { ContentLinkCandidates } from '@/lib/links/content-link';
import { electEmbeddedLink, type EmbeddedCandidateState } from '@/lib/links/embedded-link';

type TrackedTarget = Parameters<typeof contentTargetStateOf>[0]['data'];

/**
 * LE LIEN QUE LA CARTE REPRÉSENTE (#21307) — lu dans les MÊMES requêtes que la
 * carte (`ContentLinkSlot`) : mêmes clés, même cache, donc aucun appel de
 * plus pour le premier candidat, et le texte perd son adresse dans le rendu
 * même où la carte paraît. Seuls les candidats jusqu'à la première adresse
 * directe sont lus : l'élection s'y arrête toujours.
 */
export function useEmbeddedLink(params: {
  readonly candidates: ContentLinkCandidates;
  readonly deps: ContentCardDeps;
  readonly excludePostId?: string;
}): ContentLinkTarget | null {
  const queryClient = useQueryClient();
  const firstDirect = params.candidates.findIndex((candidate) => candidate.kind === 'content');
  const watched = firstDirect === -1 ? params.candidates : params.candidates.slice(0, firstDirect + 1);
  const results = useQueries({
    queries: watched.map((candidate) =>
      candidate.kind === 'content'
        ? contentPostQueryOptions({ ...params.deps, postId: candidate.postId, queryClient })
        : contentLinkTargetQueryOptions(params.deps, candidate.token),
    ),
  });
  const states = watched.map((candidate, index): EmbeddedCandidateState | undefined => {
    const result = results[index];
    if (result === undefined) return undefined;
    return candidate.kind === 'content'
      ? contentPostStateOf({ data: result.data as FeedPost | undefined, error: result.error })
      : contentTargetStateOf({ data: result.data as TrackedTarget, error: result.error }, params.excludePostId);
  });
  return electEmbeddedLink(watched, states);
}
