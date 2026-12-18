import type { QueryClient } from '@tanstack/react-query';

import { togglePost } from '@/lib/feed/interactions';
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

/** Le cœur de la CARTE, posé ou retiré, atteint le corpus et la fiche du lecteur. */
export function writeStoryLiked(queryClient: QueryClient, change: { readonly storyId: string; readonly on: boolean }): void {
  writeCardCache<readonly StoryFeedPost[]>(queryClient, STORY_FEED_QUERY_KEY, (stories) => {
    if (stories === undefined) return stories;
    const next = stories.map((story) => withStoryLiked(story, change));
    return next.some((story, at) => story !== stories[at]) ? next : stories;
  });
  writeCardCache<StoryFeedPost>(queryClient, storyPostQueryKey(change.storyId), (story) => (story === undefined ? story : withStoryLiked(story, change)));
}

/** Le cœur du LECTEUR, posé ou retiré, atteint toute carte qui peint la story. */
export function writeCardLiked(queryClient: QueryClient, change: { readonly storyId: string; readonly on: boolean }): void {
  updateCardPost(queryClient, change.storyId, (post) => togglePost(post, { postId: change.storyId, kind: 'like', on: change.on }));
}
