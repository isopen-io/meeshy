import type { QueryClient } from '@tanstack/react-query';

import { togglePost } from '@/lib/feed/interactions';
import { withStoryBookmarkCount, withStoryBookmarked } from '@/lib/stories/bookmark';
import { STORY_DEFAULT_REACTION, withStoryLiked } from '@/lib/stories/reaction';

import { updateCardPost, writeCardCache } from './card-caches';
import type { FeedPost } from './feed-pages';
import { STORY_FEED_QUERY_KEY, storyPostQueryKey, type StoryFeedPost } from './stories';

/**
 * **UNE STORY, DEUX VISAGES, UN SEUL J'AIME** (#22630). Retour porteur :
 * « quand j'ouvre une story reçue, je n'ai pas le nombre de j'aime de la
 * story et mes j'aime ne sont pas reconnus ».
 *
 * La CARTE d'une story (bulle de conversation, citation, fil) lit la forme du
 * Flux dans les caisses de cartes (`card-caches.ts`, `['posts', id]` compris) :
 * `isLikedByMe`, `likeCount`. Le LECTEUR lit la forme des stories dans son
 * corpus (`STORY_FEED_QUERY_KEY`) et sa fiche (`storyPostQueryKey`) :
 * `currentUserReactions`, `reactionCount`. La passerelle sert les quatre champs
 * (`PostService.getPostById`, `PostFeedService.fetchAndEnrichStories`) et tient
 * `likeCount = reactionCount` (`PostReactionService`) — mais chaque geste ne
 * basculait que SA forme : un cœur posé sur la carte laissait le lecteur dire
 * « pas aimée », un cœur posé dans le lecteur laissait la carte éteinte.
 *
 * Ce module est le PONT, dans les deux sens, et la projection carte → story
 * qui permet au lecteur de s'ouvrir tout de suite sur la carte déjà en main.
 */

/**
 * La story que la CARTE connaît, lue comme le lecteur la lit. Les deux formes
 * viennent du MÊME `GET /posts/:id` : seul le j'aime se réconcilie, et c'est
 * la carte qui fait foi, puisque c'est elle que les gestes du Flux basculent.
 */
export function storyFromCard(card: FeedPost): StoryFeedPost {
  const served = card as FeedPost & Pick<StoryFeedPost, 'currentUserReactions' | 'reactionCount'>;
  const mine = served.currentUserReactions ?? [];
  const liked = card.isLikedByMe ?? mine.length > 0;
  const reactions = liked ? (mine.length > 0 ? mine : [STORY_DEFAULT_REACTION]) : [];
  /* Même charge JSON que `loadStoryPost` : `FeedPost` et `StoryFeedPost` en
     déclarent deux sous-ensembles, jamais deux formes. */
  const asStory = card as unknown as StoryFeedPost;
  return { ...asStory, currentUserReactions: reactions, reactionCount: card.likeCount ?? served.reactionCount ?? 0 };
}

/**
 * **LES DEUX CACHES DU LECTEUR, UN SEUL PARCOURS** — le corpus et la fiche.
 * Une liste dont aucune story ne change reste la MÊME liste (le lecteur ne se
 * re-rend pas pour une story qu'il ne regarde pas), et un cache absent ne se
 * fabrique pas. Site unique : le pont ci-dessous ET le temps réel
 * (`reaction-realtime.ts`) y passent.
 */
export function writeReaderStories(queryClient: QueryClient, storyId: string, apply: (story: StoryFeedPost) => StoryFeedPost): void {
  writeCardCache<readonly StoryFeedPost[]>(queryClient, STORY_FEED_QUERY_KEY, (stories) => {
    if (stories === undefined) return stories;
    const next = stories.map(apply);
    return next.some((story, at) => story !== stories[at]) ? next : stories;
  });
  writeCardCache<StoryFeedPost>(queryClient, storyPostQueryKey(storyId), (story) => (story === undefined ? story : apply(story)));
}

/** Le cœur de la CARTE, posé ou retiré, atteint le corpus et la fiche du lecteur. */
export function writeStoryLiked(queryClient: QueryClient, change: { readonly storyId: string; readonly on: boolean }): void {
  writeReaderStories(queryClient, change.storyId, (story) => withStoryLiked(story, change));
}

/** Le cœur du LECTEUR, posé ou retiré, atteint toute carte qui peint la story. */
export function writeCardLiked(queryClient: QueryClient, change: { readonly storyId: string; readonly on: boolean }): void {
  updateCardPost(queryClient, change.storyId, (post) => togglePost(post, { postId: change.storyId, kind: 'like', on: change.on }));
}

/**
 * **LE MARQUE-PAGE, MÊME PONT** (#22636). La carte lit `isBookmarkedByMe` /
 * `bookmarkCount` dans les caisses de cartes ; le lecteur lit les MÊMES champs
 * dans son corpus et sa fiche. Le geste du fil (`performPostGesture`) bascule
 * les premières ; ces deux écritures portent la bascule — puis le compte servi
 * — jusqu'au lecteur. Une story déjà dans l'état demandé garde son identité :
 * un second écho ne recompte pas.
 */
export function writeStoryBookmarked(queryClient: QueryClient, change: { readonly storyId: string; readonly on: boolean }): void {
  writeReaderStories(queryClient, change.storyId, (story) => withStoryBookmarked(story, change));
}

/** Le compte ABSOLU que la passerelle rend (`bookmarks.ts`) remplace l'optimiste chez le lecteur. */
export function writeStoryBookmarkCount(queryClient: QueryClient, served: { readonly storyId: string; readonly count: number }): void {
  writeReaderStories(queryClient, served.storyId, (story) => withStoryBookmarkCount(story, served));
}
