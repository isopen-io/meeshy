import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import type { TranslationTarget } from '@meeshy/shared/types/translation-request';
import { buildPostTranslationRecord } from '@meeshy/shared/utils/conversation-helpers';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { isServerTranslatableLanguage } from '@meeshy/shared/utils/server-translatable-language';
import type { TranslatableContentKind } from '@meeshy/shared/utils/translation-display';

import type { FeedMedia, FeedPost, FeedRepostOf } from '@/lib/api/feed-pages';
import { served } from '@/lib/api/prism';
import type { PostComment } from '@/lib/api/publication-comments';
import type { TranslationPlace } from '@meeshy/shared/utils/translation-request-ledger';

/**
 * CE QU'UNE PUBLICATION OU UN COMMENTAIRE A DE TRADUISIBLE (#26315) — son
 * texte, les légendes de ses médias : une seule action pour le tout, comme un
 * message et ses vocaux. Le premier morceau est celui que l'action nomme.
 */
export type TranslatablePart = {
  readonly target: TranslationTarget;
  readonly originalLanguage: string;
  /** Les langues dans lesquelles ce morceau existe déjà. */
  readonly languages: readonly string[];
};

export type TranslatableContent = {
  readonly id: string;
  readonly kind: TranslatableContentKind;
  readonly place: TranslationPlace;
  readonly originalLanguage: string;
  readonly languages: readonly string[];
  /** Ce qui peut se demander ; vide pour un vocal, dont la piste suit son propre chemin. */
  readonly parts: readonly TranslatablePart[];
};

const isWritten = (text: string | null | undefined): text is string => typeof text === 'string' && text.trim() !== '';

const partOf = (target: TranslationTarget, language: string | null | undefined, translations: unknown): TranslatablePart => ({
  target,
  originalLanguage: language ?? '',
  languages: Object.keys(buildPostTranslationRecord(translations)),
});

const captionPart = (media: FeedMedia): readonly TranslatablePart[] =>
  isWritten(media.caption) ? [partOf({ kind: 'media-caption', id: media.id }, media.captionLanguage, media.captionTranslations)] : [];

/** `undefined` : rien à lire, donc rien à traduire. */
export function translatablePost(post: Pick<FeedPost, 'id' | 'content' | 'originalLanguage' | 'translations' | 'media'> | (FeedRepostOf & { readonly id: string })): TranslatableContent | undefined {
  const parts = [
    ...(isWritten(post.content) ? [partOf({ kind: 'post', id: post.id }, post.originalLanguage, post.translations)] : []),
    ...(post.media ?? []).flatMap(captionPart),
  ];
  const [first] = parts;
  if (first === undefined) return undefined;
  const { originalLanguage, languages } = first;
  return { id: post.id, kind: first.target.kind === 'post' ? 'post' : 'caption', place: { kind: 'post', postId: post.id }, originalLanguage, languages, parts };
}

const PROTECTED = MESSAGE_EFFECT_FLAGS.EPHEMERAL | MESSAGE_EFFECT_FLAGS.BLURRED | MESSAGE_EFFECT_FLAGS.VIEW_ONCE;

/** Le texte d'un commentaire, ou sa voix : `originalLanguage` et `languages`
 * décrivent ce que la rangée montre. `undefined` : protégé, ou pas encore parti. */
export function translatableComment(params: {
  readonly comment: Pick<PostComment, 'id' | 'content' | 'effectFlags' | 'pending'>;
  readonly postId: string;
  readonly originalLanguage: string;
  readonly languages: readonly string[];
}): TranslatableContent | undefined {
  const { comment, postId, originalLanguage, languages } = params;
  if (comment.pending === true || ((comment.effectFlags ?? 0) & PROTECTED) !== 0) return undefined;
  const hasText = isWritten(comment.content);
  return {
    id: comment.id,
    kind: hasText ? 'comment' : 'voice',
    place: { kind: 'post', postId, commentId: comment.id },
    originalLanguage,
    languages,
    parts: hasText ? [{ target: { kind: 'comment', id: comment.id }, originalLanguage, languages }] : [],
  };
}

/** La langue servie à qui lit dans ces langues, dans l'ordre. */
export const displayedLanguageOf = (content: TranslatableContent, languages: readonly string[]): string =>
  served({
    preferredLanguages: languages,
    originalLanguage: content.originalLanguage,
    translations: Object.fromEntries(content.languages.map((language) => [language, language])),
    original: content.originalLanguage,
    ...(content.kind === 'comment' ? { kind: 'comment' as const } : { kind: 'post' as const }),
  }).language;

/** Meeshy connaît la langue de ce morceau : il peut se demander. */
export const canAskFor = (part: TranslatablePart): boolean => isServerTranslatableLanguage(part.originalLanguage);

/** « Traduire » a de quoi s'ouvrir : une version est là, ou se demande (il faut un compte). */
export const hasOtherLanguages = (content: TranslatableContent | undefined, hasAccount: boolean): boolean =>
  content !== undefined && (content.languages.length > 0 || (hasAccount && content.parts.some(canAskFor)));

const ORIGINAL: readonly string[] = [];

/** Les langues à descendre pour un contenu : la version choisie dessus l'emporte sur tout réglage. */
export const chosenLanguages = (chosen: string | undefined, originalLanguage: string | null | undefined, displayLanguages: readonly string[]): readonly string[] =>
  chosen === undefined ? displayLanguages : isSameLanguage(chosen, originalLanguage) ? ORIGINAL : [chosen];
