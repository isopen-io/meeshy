import type { QueryClient } from '@tanstack/react-query';

import { buildPostTranslationRecord } from '@meeshy/shared/utils/conversation-helpers';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';

import { findCardPost, updateCardText } from '../api/card-caches';
import { commentsQueryKey } from '../api/publication-comments';
import { loadPost, type PublicationDeps } from '../api/publication-detail';

import { loadStoryPost, STORY_FEED_QUERY_KEY, storyPostQueryKey, type StoryFeedPost } from '../api/stories';
import { rereadWhole } from '../api/whole-reads';

import type { TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

/**
 * La story lue reçoit ses textes à sa place : relire tout le corpus reclasserait les auteurs sous le lecteur
 * (`markStoryViewedAction`).
 */
async function refreshTranslatedStory(storyId: string, { source, transport, queryClient }: PublicationDeps & { readonly queryClient: QueryClient }): Promise<void> {
  const read = await loadStoryPost({ source, transport, postId: storyId });
  if (!read.ok) return;
  const { content, originalLanguage, translations, storyEffects, media, repostOf } = read.data;
  const patch = (story: StoryFeedPost): StoryFeedPost =>
    story.id === storyId
      ? {
          ...story,
          ...(content === undefined ? {} : { content }),
          ...(originalLanguage === undefined ? {} : { originalLanguage }),
          ...(translations === undefined ? {} : { translations }),
          ...(storyEffects === undefined ? {} : { storyEffects }),
          ...(media === undefined ? {} : { media }),
          ...(repostOf === undefined ? {} : { repostOf }),
        }
      : story;
  queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, (stories) => stories?.map(patch));
  queryClient.setQueryData<StoryFeedPost>(storyPostQueryKey(storyId), (story) => (story === undefined ? story : patch(story)));
}

/**
 * RELIRE CE QU'UNE DEMANDE VIENT D'OBTENIR (#26315) — le texte traduit arrive
 * d'ordinaire par son événement. Un lecteur hors de la salle de la publication
 * ne le reçoit pas : on relit CETTE publication, ou ses commentaires, sans
 * toucher à l'ordre du fil.
 */
export async function refreshTranslatedPublication({ request, place }: TranslationEntry, deps: PublicationDeps & { readonly queryClient: QueryClient }): Promise<void> {
  if (place?.kind === 'story') return refreshTranslatedStory(place.storyId, deps);
  if (place?.kind !== 'post') return;
  const { queryClient, source, transport } = deps;
  const { postId, commentId } = place;
  if (commentId !== undefined) return rereadWhole(queryClient, { queryKey: commentsQueryKey(postId) });
  const known = Object.keys(buildPostTranslationRecord(findCardPost(queryClient, postId)?.translations));
  if (request.target.kind === 'post' && known.some((language) => isSameLanguage(language, request.targetLanguage))) return;
  const read = await loadPost({ source, transport, postId });
  if (!read.ok) return;
  const fresh = read.data;
  const captions = new Map(fresh.media?.map(({ id, captionTranslations }) => [id, captionTranslations]));
  updateCardText(queryClient, postId, (held) => ({
    ...held,
    ...(fresh.content === undefined ? {} : { content: fresh.content }),
    ...(fresh.originalLanguage === undefined ? {} : { originalLanguage: fresh.originalLanguage }),
    translations: fresh.translations,
    ...(held.media == null ? {} : { media: held.media.map((piece) => ({ ...piece, captionTranslations: captions.get(piece.id) ?? piece.captionTranslations ?? null })) }),
  }));
}
