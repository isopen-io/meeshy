import type { TranslationTarget } from '@meeshy/shared/types/translation-request';
import { buildPostTranslationRecord } from '@meeshy/shared/utils/conversation-helpers';
import { isSameLanguage, normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';

import type { CanvasDocument } from '@/lib/canvas/document';
import type { TranslatableContent, TranslatablePart } from '@/lib/feed/content-translation';

import { isDerivedCaption } from './caption';
import type { StoryPlaybackMedia, StoryPlaybackStory } from './playback';

/**
 * CE QU'UNE STORY A DE TRADUISIBLE (#26316) — ses textes de scène et sa légende se lisent d'un bloc : une langue n'y
 * est que lorsque TOUS l'ont, comme au serveur (`loadStoryText`). La légende du média suit, avec la même action.
 */
type Piece = { readonly text: string; readonly language: string; readonly versions: Readonly<Record<string, unknown>> };

const isWritten = (text: unknown): text is string => typeof text === 'string' && text.trim() !== '';
const recordOf = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

const scenePieces = (document: CanvasDocument | null, language: string): readonly Piece[] =>
  (document?.scenes ?? []).flatMap(({ objects }) =>
    objects.flatMap(({ kind, payload, locale }) =>
      kind === 'text' && isWritten(payload.text) ? [{ text: payload.text, language: isWritten(locale) ? locale : language, versions: recordOf(payload.translations) }] : [],
    ),
  );

const reads = (piece: Piece, language: string): boolean =>
  isSameLanguage(piece.language, language) || Object.entries(piece.versions).some(([known, text]) => isSameLanguage(known, language) && isWritten(text));

const partOf = (target: TranslationTarget, pieces: readonly Piece[], language: string): readonly TranslatablePart[] => {
  const [first] = pieces;
  if (first === undefined) return [];
  const known = [...new Set(pieces.flatMap(({ versions }) => Object.keys(versions)).map(normalizeLanguageForDedup))];
  return [
    {
      target,
      originalLanguage: language === '' ? first.language : language,
      languages: known.filter((candidate) => pieces.every((piece) => reads(piece, candidate))),
    },
  ];
};

const captionPieces = (story: StoryPlaybackStory, scene: readonly Piece[], language: string): readonly Piece[] =>
  isWritten(story.content) && !isDerivedCaption(story.content, scene.map(({ text }) => text)) ? [{ text: story.content, language, versions: buildPostTranslationRecord(story.translations) }] : [];

const mediaParts = (media: StoryPlaybackMedia | undefined): readonly TranslatablePart[] =>
  media !== undefined && isWritten(media.id) && isWritten(media.caption)
    ? partOf({ kind: 'media-caption', id: media.id }, [{ text: media.caption, language: media.captionLanguage ?? '', versions: buildPostTranslationRecord(media.captionTranslations) }], media.captionLanguage ?? '')
    : [];

/** `scene` : la scène jouée et la story qui la porte — la source, pour une story repartagée sans effets propres. */
export function translatableStory(story: StoryPlaybackStory, scene: { readonly document: CanvasDocument; readonly carrierId: string } | null): TranslatableContent | undefined {
  const language = story.originalLanguage ?? '';
  const isBorrowed = scene !== null && scene.carrierId !== story.id;
  const drawn = scenePieces(scene?.document ?? null, isBorrowed ? '' : language);
  const caption = captionPieces(story, drawn, language);
  const parts = [
    ...(isBorrowed ? partOf({ kind: 'story-text', id: scene.carrierId }, drawn, '') : []),
    ...partOf({ kind: 'story-text', id: story.id }, isBorrowed ? caption : [...drawn, ...caption], language),
    ...mediaParts(story.media?.[0]),
  ];
  const [first] = parts;
  if (first === undefined) return undefined;
  return { id: story.id, kind: 'story', place: { kind: 'story', storyId: story.id }, originalLanguage: first.originalLanguage, languages: first.languages, parts };
}
