import type { QueryClient } from '@tanstack/react-query';

import type { AdminSettableVisibility } from '@meeshy/shared/types/admin-publication-states';
import type { PostVisibility } from '@meeshy/shared/types/post';

import type { VisibilityChange } from '@/lib/view/content-removal';

import { sendAdminPostGesture } from './admin-post-gestures';
import { findCardPost, removeCardPost, snapshotCardPost, updateCardPost, writeCardCache } from './card-caches';
import { apiDeps } from './deps';
import type { PostActionDeps } from './publication-actions';
import { appQueryClient } from './query-client';
import { STORY_FEED_QUERY_KEY, STORY_TRAY_QUERY_KEY, storyPostQueryKey } from './stories';
import { removeStoryFromCaches, snapshotStory } from './story-caches';

/**
 * **LA MODÉRATION CHANGE L'AUDIENCE D'UNE PUBLICATION** (#26974) — optimiste : la visibilité change dans chaque caisse
 * de cartes et de stories avant la réponse, la valeur servie fait foi, un refus rend celle d'avant. Vers `PRIVATE`, la
 * publication quitte les écrans, comme un retrait.
 */
type Listed = { readonly id: string; readonly visibility?: string | null };

const STORY_LISTS = [STORY_TRAY_QUERY_KEY, STORY_FEED_QUERY_KEY] as const;

const heldVisibility = (queryClient: QueryClient, postId: string): string | null | undefined =>
  findCardPost(queryClient, postId)?.visibility ??
  STORY_LISTS.flatMap((queryKey) => queryClient.getQueryData<readonly Listed[]>(queryKey) ?? []).find(({ id }) => id === postId)?.visibility ??
  queryClient.getQueryData<Listed>(storyPostQueryKey(postId))?.visibility;

function writeVisibility(queryClient: QueryClient, postId: string, visibility: string | null): void {
  const apply = <T extends Listed>(post: T): T => (post.id !== postId || post.visibility === visibility ? post : { ...post, visibility });
  updateCardPost(queryClient, postId, (post) => (post.visibility === visibility ? post : { ...post, visibility: visibility as PostVisibility | null }));
  STORY_LISTS.forEach((queryKey) =>
    writeCardCache<readonly Listed[]>(queryClient, queryKey, (stories) =>
      stories?.some((story) => apply(story) !== story) === true ? stories.map(apply) : stories,
    ),
  );
  writeCardCache<Listed>(queryClient, storyPostQueryKey(postId), (story) => (story === undefined ? story : apply(story)));
}

const leaveScreens = (queryClient: QueryClient, postId: string): void => {
  removeCardPost(queryClient, postId);
  removeStoryFromCaches(queryClient, postId);
};

function applyOptimistically(queryClient: QueryClient, postId: string, visibility: AdminSettableVisibility): () => void {
  if (visibility === 'PRIVATE') {
    const restoreCard = snapshotCardPost(queryClient, postId);
    const restoreStory = snapshotStory(queryClient, postId);
    leaveScreens(queryClient, postId);
    return () => {
      restoreCard();
      restoreStory();
    };
  }
  const before = heldVisibility(queryClient, postId) ?? null;
  writeVisibility(queryClient, postId, visibility);
  return () => writeVisibility(queryClient, postId, before);
}

export async function changePostVisibility(params: VisibilityChange & { readonly deps: PostActionDeps }): Promise<boolean> {
  const { postId, visibility, reason, deps } = params;
  const undo = applyOptimistically(deps.queryClient, postId, visibility);
  const result = await sendAdminPostGesture({ source: deps.source, transport: deps.transport, postId, intent: { gesture: 'set-visibility', visibility }, reason }).catch(() => null);
  if (result === null || !result.ok) {
    undo();
    return false;
  }
  /* Une relecture pendant le vol a pu rapporter l'état d'avant : la confirmation se réapplique. */
  if (result.data.visibility === 'PRIVATE') leaveScreens(deps.queryClient, postId);
  else writeVisibility(deps.queryClient, postId, result.data.visibility);
  return true;
}

export const changePostVisibilityAction = (change: VisibilityChange): Promise<boolean> =>
  changePostVisibility({ ...change, deps: { ...apiDeps, queryClient: appQueryClient } });
