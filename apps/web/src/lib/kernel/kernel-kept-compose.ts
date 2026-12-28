import { transcriptTranslationTexts } from '@meeshy/shared/types/attachment-audio';
import type { KernelKeptMessageBody, KernelKeptPiece } from '@meeshy/shared/types/kernel-kept';
import type { StickerRef } from '@meeshy/shared/types/sticker-ref';
import { buildPostTranslationRecord } from '@meeshy/shared/utils/conversation-helpers';

import { transcriptionTextOf } from '@/lib/api/prism';
import type { Attachment, Message } from '@/lib/api/types';
import type { SavableMedia } from '@/lib/media/save-piece';
import { pollIsOpen } from '@/lib/polls/poll-view';
import { pieceIsOpen, quotedExitOf } from '@/lib/view/content-exit';
import { forwardAttributionOf } from '@/lib/view/message-badges';
import { moodCitationOf, placeOf, postCitationAuthorOf, stickerOf, storyCitationOf } from '@/lib/view/message-body';
import { metadataOf } from '@/lib/view/message-metadata';

import { linkRestorer } from './kernel-kept-links';
import type { KernelKeptSource } from './kernel-kept-source';
import { optional } from './kernel-manifest';

/** Une pièce dont les octets ne sont pas encore lus : ni place, ni taille, ni vignette. */
export type KeptPieceDraft = Omit<KernelKeptPiece, 'offset' | 'size' | 'preview'>;
export type KeptBodyDraft = Omit<KernelKeptMessageBody, 'pieces'> & { readonly pieces: readonly KeptPieceDraft[] };
/** `media` : le fichier de chaque pièce, au même rang. */
export type KeptComposition = { readonly body: KeptBodyDraft; readonly media: readonly SavableMedia[] };

type Quote = NonNullable<KernelKeptMessageBody['quote']>;
type Translation = { readonly language: string; readonly text: string };

const PLACE_PIN = 'application/x-location';

const filled = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined);
const instant = (date: Date | string | number): string => new Date(date).toISOString();
/** Un message cité n'a pas toujours sa date : la passerelle tait celle d'un avis de capture. */
const instantIfKnown = (date: unknown): string | undefined => {
  const at = date instanceof Date || typeof date === 'string' ? new Date(date) : null;
  return at === null || Number.isNaN(at.getTime()) ? undefined : at.toISOString();
};
const translationsOf = (texts: Readonly<Record<string, string>>): readonly Translation[] =>
  Object.entries(texts)
    .filter(([, text]) => filled(text) !== undefined)
    .map(([language, text]) => ({ language, text }))
    .toSorted((a, b) => (a.language < b.language ? -1 : 1));

type Restore = (text: string) => string;

const textOf = ({ content, originalLanguage, translations }: Message, restored: Restore): KernelKeptMessageBody['text'] => {
  if (filled(content) === undefined) return undefined;
  const readable = (translations ?? []).filter(({ isEncrypted, translatedContent }) => isEncrypted !== true && filled(translatedContent) !== undefined);
  return { content: restored(content), language: originalLanguage, translations: readable.map(({ targetLanguage, translatedContent }) => ({ language: targetLanguage, text: restored(translatedContent) })) };
};

const authorOf = ({ message: { sender }, authorName }: KernelKeptSource): KernelKeptMessageBody['author'] => {
  if (sender?.type === 'anonymous') return { displayName: authorName, isGuest: true };
  return { displayName: authorName, ...optional('userId', filled(sender?.userId ?? sender?.user?.id)), ...optional('username', filled(sender?.user?.username)) };
};

/** Le message cité, tel que le fil et la citation le disent tous deux ; il suffit que l'un le retienne. */
function quotedMessageOf({ message, quoted, keptAtMs }: KernelKeptSource, restored: Restore): Quote {
  const known = [quoted, message.replyTo].filter((one): one is Message => one !== undefined);
  const leaves = known.every((one) => quotedExitOf(one, keptAtMs).leaves && (one.attachments ?? []).every(pieceIsOpen));
  const shown = known[0];
  if (shown === undefined || !leaves) return { kind: 'message', withheld: true };
  const text = filled(shown.content);
  const author = filled(shown.sender?.displayName) ?? filled(shown.sender?.user?.username);
  return { kind: 'message', ...optional('author', author), ...optional('sentAt', instantIfKnown(shown.createdAt)), ...optional('text', text === undefined ? undefined : restored(text)) };
}

function quoteOf(source: KernelKeptSource, restored: Restore): Quote | undefined {
  const { message } = source;
  const mood = moodCitationOf(message);
  if (mood !== null) return { kind: 'mood', ...optional('author', filled(mood.authorName)), emoji: mood.emoji };
  if (storyCitationOf(message) !== null) return { kind: 'story', ...optional('author', filled(postCitationAuthorOf(message))) };
  return message.replyToId === undefined && message.replyTo === undefined ? undefined : quotedMessageOf(source, restored);
}

function keptPlaceOf(message: Message): KernelKeptMessageBody['place'] {
  const place = placeOf(message);
  if (place === null) return undefined;
  const { category } = (message.location ?? metadataOf(message)?.location ?? {}) as { readonly category?: unknown };
  return { latitude: place.latitude, longitude: place.longitude, ...optional('name', filled(place.name)), ...optional('address', filled(place.address)), ...optional('category', filled(category)) };
}

/** Les comptes que l'écran montrait, et mon choix ; jamais qui a voté. */
function keptPollOf({ poll, keptAtMs }: KernelKeptSource): KernelKeptMessageBody['poll'] {
  if (poll === undefined) return undefined;
  const closedAt = pollIsOpen(poll, new Date(keptAtMs)) ? null : (poll.closedAt ?? poll.closesAt);
  return {
    question: poll.question,
    options: poll.options.map(({ id, text, votes }) => ({ text, votes, mine: poll.myOptionIds.includes(id) })),
    ...optional('closedAt', closedAt === null ? null : instant(closedAt)),
  };
}

const packAltOf = (ref: StickerRef | undefined): string | undefined => (ref?.kind === 'pack' ? filled(ref.alt) : undefined);

/** Un sticker de pack, un emoji ou une image de fournisseur se garde par sa référence : son image n'est pas à la personne. */
const keepsFiles = (ref: StickerRef | undefined): boolean => ref === undefined || ref.kind === 'user';

const above0 = (value: number | undefined): number | undefined => (value !== undefined && value > 0 ? Math.round(value) : undefined);

type SpokenWords = { readonly text: unknown; readonly language: unknown; readonly translations: Readonly<Record<string, string>> };

function captionOf({ text, language, translations }: SpokenWords, restored: Restore): KeptPieceDraft['alt'] {
  const words = filled(text);
  if (words === undefined) return undefined;
  const translated = translationsOf(translations).map((translation) => ({ ...translation, text: restored(translation.text) }));
  return { text: restored(words), ...optional('language', filled(language)), ...(translated.length === 0 ? {} : { translations: translated }) };
}

const transcriptOf = ({ transcription, translations }: Attachment, restored: Restore): KeptPieceDraft['transcript'] =>
  captionOf({ text: transcriptionTextOf(transcription), language: transcription?.language, translations: transcriptTranslationTexts(translations) }, restored);

const altOf = ({ alt, altLanguage, altTranslations }: Attachment, restored: Restore): KeptPieceDraft['alt'] =>
  captionOf({ text: alt, language: altLanguage, translations: buildPostTranslationRecord(altTranslations) }, restored);

function pieceOf(attachment: Attachment, messageLanguage: string, restored: Restore): KeptPieceDraft {
  const transcript = transcriptOf(attachment, restored);
  const [title, caption] = [filled(attachment.title), filled(attachment.caption)];
  return {
    role: 'original',
    mimeType: attachment.mimeType,
    ...optional('name', filled(attachment.originalName) ?? filled(attachment.fileName)),
    ...optional('language', transcript?.language),
    ...optional('width', above0(attachment.width)),
    ...optional('height', above0(attachment.height)),
    ...optional('durationMs', above0(attachment.duration)),
    ...optional('title', title === undefined ? undefined : restored(title)),
    ...optional('alt', altOf(attachment, restored)),
    ...optional('caption', caption === undefined ? undefined : { text: restored(caption), language: messageLanguage }),
    ...optional('transcript', transcript),
  };
}

/**
 * Le corps d'un message gardé et les fichiers à lire, composés d'un seul tenant (`KernelKeptComposer` d'iOS). Pur : aucun
 * réseau. Une piste TRADUITE ne se garde que si elle est déjà sur l'appareil ; un navigateur n'en garde aucune, il ne reste
 * donc que son texte.
 */
export function composeKept(source: KernelKeptSource): KeptComposition {
  const { message, keptAtMs, conversationTitle, conversationType, wasE2EE } = source;
  const restored = linkRestorer(message);
  const sticker = stickerOf(message);
  const media = keepsFiles(sticker?.ref) ? (message.attachments ?? []).filter(({ mimeType }) => mimeType !== PLACE_PIN) : [];
  const body: KeptBodyDraft = {
    keptAt: instant(keptAtMs),
    sentAt: instant(message.createdAt),
    ...(message.isEdited && message.editedAt !== undefined ? { editedAt: instant(message.editedAt) } : {}),
    messageType: message.messageType,
    ...optional('text', textOf(message, restored)),
    author: authorOf(source),
    pieces: media.map((attachment) => pieceOf(attachment, message.originalLanguage, restored)),
    ...(sticker === null ? {} : { sticker: { ...optional('ref', sticker.ref), ...optional('emoji', filled(sticker.emoji)), ...optional('alt', packAltOf(sticker.ref)) } }),
    ...optional('place', keptPlaceOf(message)),
    ...optional('poll', keptPollOf(source)),
    ...optional('quote', quoteOf(source, restored)),
    ...(forwardAttributionOf(message) === null ? {} : { forward: {} }),
    ref: { conversationId: message.conversationId, messageId: message.id, ...optional('conversationTitle', filled(conversationTitle)), ...optional('conversationType', filled(conversationType)), wasE2EE },
  };
  return { body, media };
}
