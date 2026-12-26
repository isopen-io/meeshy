import { transcriptTranslationTexts } from '@meeshy/shared/types/attachment-audio';
import { buildPostTranslationRecord } from '@meeshy/shared/utils/conversation-helpers';

import type { FeedMedia } from '@/lib/api/feed-pages';
import { electServedAudio, type Served, type ServedTrack } from '@/lib/api/prism';
import type { PostComment } from '@/lib/api/publication-comments';
import { chosenLanguages } from '@/lib/feed/content-translation';
import { resolveFeedText } from '@/lib/feed/text';
import type { ReadContent } from '@/lib/translation/standing-choice';

/**
 * **LE PRISME D'UN COMMENTAIRE, TEXTE ET VOCAL** (#16541) — la jumelle, pour
 * une rangée de commentaire, de ce que la bulle d'un message résout
 * (`servedRowLanguage`, `electServedAudio`) : UNE descente, d'où sortent le
 * texte servi et la langue que la rangée sert VRAIMENT (le texte, ou la
 * transcription d'un vocal sans texte). La version choisie dessus passe avant
 * les réglages (`chosenLanguages`).
 *
 * La piste d'un vocal est élue par la langue de SA transcription servie,
 * jamais par une descente parallèle (cycle 128 du `CLAUDE.md` racine).
 */
const isAudio = (media: FeedMedia): boolean => media.mimeType?.startsWith('audio/') === true && media.fileUrl !== '';

const audioPieceOf = (media: FeedMedia) => ({
  fileUrl: media.fileUrl,
  originalName: '',
  ...(media.transcription === undefined || media.transcription === null ? {} : { transcription: media.transcription }),
  ...(media.translations === undefined || media.translations === null ? {} : { translations: media.translations }),
  ...(typeof media.alt === 'string' ? { alt: media.alt } : {}),
});

/**
 * LE VOCAL D'UN COMMENTAIRE, SERVI (#24125) — sa transcription dans la langue
 * élue par le prisme de la rangée, ET la piste qui parle cette langue : une
 * seule descente pour les deux, comme la bulle d'un message.
 */
export function servedCommentVoice(params: { readonly media: FeedMedia; readonly prism: readonly string[]; readonly fallbackLanguage: string }): {
  readonly described: Served;
  readonly track: ServedTrack;
} {
  return electServedAudio({ preferredLanguages: params.prism, attachment: audioPieceOf(params.media), fallbackLanguage: params.fallbackLanguage });
}

/** La piste d'un vocal de commentaire, dans la langue de sa transcription servie. */
export function servedCommentAudio(params: { readonly media: FeedMedia; readonly prism: readonly string[]; readonly fallbackLanguage: string }): ServedTrack {
  return servedCommentVoice(params).track;
}

/** Les langues dans lesquelles ce commentaire EXISTE traduit — son texte et ses vocaux. */
export function commentTranslatedLanguages(comment: Pick<PostComment, 'translations' | 'media'>): readonly string[] {
  const audio = (comment.media ?? []).filter(isAudio).flatMap((media) => Object.keys(transcriptTranslationTexts(media.translations ?? undefined)));
  return [...new Set([...Object.keys(buildPostTranslationRecord(comment.translations)), ...audio])];
}

type ReadComment = Pick<PostComment, 'content' | 'originalLanguage' | 'translations' | 'media'>;

const voiceOf = (comment: ReadComment): FeedMedia | undefined => (comment.content.trim() === '' ? (comment.media ?? []).find(isAudio) : undefined);

/** Ce que la rangée donne à lire : la langue de son texte, ou celle de sa voix. */
export const readComment = (comment: ReadComment & Pick<PostComment, 'id'>): ReadContent => ({
  id: comment.id,
  originalLanguage: voiceOf(comment)?.transcription?.language ?? comment.originalLanguage ?? '',
  languages: commentTranslatedLanguages(comment),
});

export type CommentPrism = {
  /** Les langues descendues — remises aux vocaux de la rangée. */
  readonly prism: readonly string[];
  /** Le TEXTE servi. */
  readonly text: Served;
  /** La langue d'origine de ce que la rangée montre (le texte, sinon le vocal). */
  readonly originalLanguage: string;
  /** La langue que la rangée sert VRAIMENT. */
  readonly servedLanguage: string;
};

export function commentPrism(params: {
  readonly comment: ReadComment;
  readonly displayLanguages: readonly string[];
  /** La version choisie sur ce commentaire ; elle l'emporte sur les réglages. */
  readonly chosen: string | undefined;
}): CommentPrism {
  const { comment, displayLanguages, chosen } = params;
  const commentLanguage = comment.originalLanguage ?? '';
  const voice = voiceOf(comment);
  const originalLanguage = voice?.transcription?.language ?? commentLanguage;
  const prism = chosenLanguages(chosen, originalLanguage, displayLanguages);
  const text = resolveFeedText({ preferredLanguages: prism, originalLanguage: comment.originalLanguage, translations: comment.translations, content: comment.content, kind: 'comment' });
  const described =
    voice === undefined ? null : electServedAudio({ preferredLanguages: prism, attachment: audioPieceOf(voice), fallbackLanguage: commentLanguage }).described;
  const servedLanguage = described !== null && described.text !== '' ? described.language : text.language;
  return { prism, text, originalLanguage, servedLanguage };
}
