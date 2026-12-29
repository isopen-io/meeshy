import type { SceneContentRef } from '@meeshy/shared/utils/scene-content-card';
import type { ContentKind } from '@meeshy/shared/utils/content-link';

import type { ContentPostState } from '@/lib/api/content-card';
import type { FeedPost } from '@/lib/api/feed-pages';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { contentCardModelOf } from './content-card';

/**
 * **LA FACE D'UNE PUBLICATION POSÉE SUR UNE SCÈNE** (#26806, miroir
 * `SceneContentCardFace.swift`) — lue par CHAQUE lecteur avec ses droits : la
 * scène ne transporte que l'adresse. Une publication refusée ou éteinte ne
 * montre rien d'elle ; avant la réponse, et sur une panne sans rien de connu,
 * la carte dit la sorte et tient sa place.
 *
 * Les vues se montrent à tous ici : « l'auteur seul lit ses vues » (#24747) ne
 * vaut que pour une carte partagée dans une conversation.
 */
export type SceneContentFace =
  | { readonly state: 'loading' | 'unavailable'; readonly kind: ContentKind }
  | {
      readonly state: 'ready';
      readonly kind: ContentKind;
      readonly author?: string;
      readonly text?: string;
      readonly textLanguage?: string;
      readonly cover?: { readonly src?: string; readonly placeholder?: string };
      readonly counts: { readonly views: number; readonly likes: number; readonly comments: number };
    };

const hasExpired = (post: FeedPost, now: Date): boolean => {
  if (post.expiresAt === null || post.expiresAt === undefined) return false;
  const at = new Date(post.expiresAt).getTime();
  return Number.isFinite(at) && at <= now.getTime();
};

const countOf = (value: number | null | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

export function sceneContentFaceOf(params: {
  readonly target: SceneContentRef;
  readonly state: ContentPostState;
  readonly now: Date;
  readonly preferredLanguages: readonly string[];
  readonly language: InterfaceLanguage;
}): SceneContentFace {
  const { target, state, now, preferredLanguages, language } = params;
  if (state.kind === 'unavailable') return { state: 'unavailable', kind: target.type };
  if (state.kind !== 'card') return { state: 'loading', kind: target.type };
  if (hasExpired(state.post, now)) return { state: 'unavailable', kind: target.type };
  const model = contentCardModelOf(state.post, { preferredLanguages, now, linkType: target.type, language });
  const text = [model.moodEmoji, model.text?.full].filter((part): part is string => part !== undefined && part !== '').join(' ');
  const { media } = model;
  return {
    state: 'ready',
    kind: model.type,
    ...(model.author.name === '' ? {} : { author: model.author.name }),
    ...(text === '' ? {} : { text }),
    ...(model.text === undefined || model.text.language === '' ? {} : { textLanguage: model.text.language }),
    ...(media?.src === undefined && media?.placeholder === undefined
      ? {}
      : { cover: { ...(media.src === undefined ? {} : { src: media.src }), ...(media.placeholder === undefined ? {} : { placeholder: media.placeholder }) } }),
    counts: { views: model.stats.views, likes: model.stats.likes, comments: countOf(state.post.commentCount) },
  };
}
