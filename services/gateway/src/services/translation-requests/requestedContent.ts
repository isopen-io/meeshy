/**
 * CE QU'UNE DEMANDE VISE (#26312) — le droit, la version et l'avancement d'un
 * contenu qu'une personne veut lire dans une autre langue.
 *
 * Le contenu rangé fait foi : une étape est prête parce que sa traduction est EN
 * BASE, jamais parce qu'un événement l'a dit. La même lecture sert donc à refuser,
 * à répondre tout de suite, à conclure une demande et à la réconcilier au retour
 * de la personne.
 *
 * Le droit de traduire est le droit de lire, relu à CHAQUE passage : chaque
 * chargeur rejoue la loi de lecture de sa famille. Un contenu inconnu, retiré ou
 * hors d'atteinte rend le même `gone`. Un contenu chiffré de bout en bout, à vue
 * unique, flouté ou éphémère ne se traduit pas ici : rien de lui ne doit lui survivre.
 */
import { createHmac } from 'node:crypto';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { TranslationStage, TranslationTarget } from '@meeshy/shared/types/translation-request';
import { isServerTranslatableLanguage } from '@meeshy/shared/utils/server-translatable-language';
import { normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import { messageProtection } from '@meeshy/shared/utils/message-protection';
import {
  sharedTranslationServerReadsMessage,
  sharedTranslationSourceVersion,
} from '@meeshy/shared/utils/shared-translation-eligibility';
import { mayConsumePost } from '../../routes/posts/postConsumptionGate';
import { detectContentLanguage } from '../../utils/content-language';
import { isEmojiOnly } from '../../utils/emoji-only';
import { isUrlOnly } from '../../utils/url-content';
import { ConsentValidationService } from '../ConsentValidationService';
import { attachmentSideContentIsProducible } from '../attachments/attachmentSideContentAdmission';
import { MESSAGE_PROTECTION_SELECT } from '../messages/push-envelope-protection';
import { gatewayKeyring, translatableTextOf } from '../messaging/atRestTranslationSource';
import { AT_REST_MESSAGE_SELECT } from '../messaging/serverAtRest';
import { readerMayTranslateMessage } from '../messaging/translationReadGate';
import { readerKeySecret } from '../posts/readerKey';
import { admitCommentThread } from '../posts/commentThreadGate';
import { isContentDerivedFromTextObjects, storyTextObjectText } from '../posts/storyContentComposition';
import { storyTranslatableTexts } from '../posts/storyEffectsV3';
import { userIdOfParticipant } from '../voice-cloning-gate';

export const REQUEST_REFUSALS = [
  'gone',
  'protected',
  'encrypted',
  'nothing-to-translate',
  'unsupported-target',
  'unsupported-pair',
  'requester-consent-required',
  'author-consent-required',
] as const;
export type RequestRefusal = (typeof REQUEST_REFUSALS)[number];

export type RequestedContent = {
  readonly sourceLanguage: string | null;
  readonly contentVersion: string;
  /** Ce qui est rangé, étape par étape ; `pending` là où rien n'est encore arrivé. */
  readonly stages: readonly TranslationStage[];
};

export type RequestedContentResult =
  | { readonly found: true; readonly content: RequestedContent }
  | { readonly found: false; readonly refusal: RequestRefusal };

type LoadParams = {
  readonly requesterId: string;
  readonly target: TranslationTarget;
  readonly targetLanguage: string;
  readonly now: Date;
};

type Loader = (prisma: PrismaClient, params: LoadParams) => Promise<RequestedContentResult>;

const refused = (refusal: RequestRefusal): RequestedContentResult => ({ found: false, refusal });

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const entryFor = (translations: unknown, language: string): unknown =>
  isRecord(translations)
    ? Object.entries(translations).find(([key]) => normalizeLanguageForDedup(key) === language)?.[1]
    : undefined;

/** Les deux formes rangées : `{ text }` (messages, publications) et le texte nu (textes de story). */
const hasText = (entry: unknown): boolean =>
  typeof entry === 'string' ? entry.trim() !== '' : isRecord(entry) && typeof entry.text === 'string' && entry.text.trim() !== '';

const stage = (kind: TranslationStage['kind'], isReady: boolean): TranslationStage => ({
  kind,
  state: isReady ? 'ready' : 'pending',
});

const isTranslatableText = (text: string | null | undefined): text is string =>
  typeof text === 'string' && text.trim() !== '' && !isUrlOnly(text) && !isEmojiOnly(text);

const pairRefusal = (source: string, target: string): RequestRefusal | null => {
  if (source === target) return 'nothing-to-translate';
  return isServerTranslatableLanguage(source) && isServerTranslatableLanguage(target) ? null : 'unsupported-pair';
};

type TextRow = {
  readonly text: string | null;
  readonly language: string | null;
  readonly translations: unknown;
  readonly contentVersion: string;
};

const textContent = (row: TextRow, targetLanguage: string): RequestedContentResult => {
  if (!isTranslatableText(row.text)) return refused('nothing-to-translate');
  const sourceLanguage = normalizeLanguageForDedup(row.language ?? detectContentLanguage(row.text));
  const refusal = pairRefusal(sourceLanguage, targetLanguage);
  if (refusal) return refused(refusal);
  return {
    found: true,
    content: {
      sourceLanguage,
      contentVersion: row.contentVersion,
      stages: [stage('text', hasText(entryFor(row.translations, targetLanguage)))],
    },
  };
};

const versionOf = (editedAt: Date | null | undefined): string => sharedTranslationSourceVersion(editedAt) ?? 'original';

/**
 * Une publication, un commentaire et une légende n'ont pas de date d'édition de
 * leur texte : leur version est l'empreinte de ce texte, à clé SECRÈTE — sans la
 * clé, un texte court ne se retrouve pas depuis une copie de la base. Une édition
 * change la version, et la demande d'avant s'éteint.
 */
const versionOfTexts = (...texts: readonly (string | null)[]): string =>
  `text-${createHmac('sha256', readerKeySecret()).update(`translation-request:${JSON.stringify(texts)}`).digest('hex').slice(0, 16)}`;

const CARRIER_SELECT = {
  isEncrypted: true,
  encryptionMode: true,
  editedAt: true,
  ...MESSAGE_PROTECTION_SELECT,
  conversation: { select: { encryptionMode: true } },
} as const;

const isProtected = (row: Parameters<typeof messageProtection>[0]): boolean => {
  const protection = messageProtection(row);
  return protection.viewOnce || protection.blurred || protection.ephemeral;
};

type CarrierRow = {
  readonly isEncrypted: boolean;
  readonly encryptionMode: string | null;
  readonly conversation: { readonly encryptionMode: string | null } | null;
} & Parameters<typeof messageProtection>[0];

const carrierRefusal = (carrier: CarrierRow): RequestRefusal | null => {
  const isServerReadable = sharedTranslationServerReadsMessage({
    conversationEncryptionMode: carrier.conversation?.encryptionMode,
    messageIsEncrypted: carrier.isEncrypted,
    messageEncryptionMode: carrier.encryptionMode,
  });
  if (!isServerReadable) return 'encrypted';
  return isProtected(carrier) ? 'protected' : null;
};

const mayRead = (prisma: PrismaClient, { requesterId, now }: LoadParams, messageId: string) =>
  readerMayTranslateMessage(prisma, { reader: { kind: 'user', userId: requesterId }, messageId, now });

const loadMessage: Loader = async (prisma, params) => {
  if (!(await mayRead(prisma, params, params.target.id))) return refused('gone');
  const row = await prisma.message.findUnique({
    where: { id: params.target.id },
    select: { originalLanguage: true, translations: true, deletedAt: true, content: true, ...AT_REST_MESSAGE_SELECT, ...CARRIER_SELECT },
  });
  if (!row) return refused('gone');
  const refusal = carrierRefusal(row);
  if (refusal) return refused(refusal);
  const text = await translatableTextOf(row, gatewayKeyring(prisma));
  return textContent(
    { text, language: row.originalLanguage, translations: row.translations, contentVersion: versionOf(row.editedAt) },
    params.targetLanguage,
  );
};

/** L'auteur de la VOIX : un transfert garde celle de la première pièce de la chaîne. */
async function voiceAuthorOf(prisma: PrismaClient, attachmentId: string): Promise<string | null> {
  const climb = async (id: string, remaining: number): Promise<string | null> => {
    const piece = await prisma.messageAttachment.findUnique({
      where: { id },
      select: { forwardedFromAttachmentId: true, message: { select: { senderId: true } } },
    });
    if (!piece) return null;
    if (!piece.forwardedFromAttachmentId) {
      return piece.message ? userIdOfParticipant(prisma, piece.message.senderId) : null;
    }
    return remaining === 0 ? null : climb(piece.forwardedFromAttachmentId, remaining - 1);
  };
  return climb(attachmentId, 10);
}

async function voiceConsentRefusal(
  prisma: PrismaClient,
  { requesterId, attachmentId }: { readonly requesterId: string; readonly attachmentId: string },
): Promise<RequestRefusal | null> {
  const consents = new ConsentValidationService(prisma);
  const requester = await consents.getConsentStatus(requesterId);
  if (!requester.canTranscribeAudio || !requester.canTranslateAudio) return 'requester-consent-required';
  const authorId = await voiceAuthorOf(prisma, attachmentId);
  if (!authorId) return 'author-consent-required';
  if (authorId === requesterId) return null;
  return (await consents.getConsentStatus(authorId)).hasVoiceDataConsent ? null : 'author-consent-required';
}

const voiceStages = (transcription: unknown, translations: unknown, targetLanguage: string) => {
  const spoken = isRecord(transcription) && typeof transcription.language === 'string'
    ? normalizeLanguageForDedup(transcription.language)
    : null;
  const isTranscribed = isRecord(transcription) && typeof transcription.text === 'string' && transcription.text.trim() !== '';
  const isAlreadyRead = isTranscribed && spoken === targetLanguage;
  const track = entryFor(translations, targetLanguage);
  const hasTranslatedText = isRecord(track) && typeof track.transcription === 'string' && track.transcription.trim() !== '';
  const hasTrack = isRecord(track) && typeof track.url === 'string' && track.url !== '';
  const translated = (kind: 'text' | 'voice', isReady: boolean): TranslationStage =>
    isAlreadyRead ? { kind, state: 'skipped' } : stage(kind, isReady);
  return {
    spoken,
    stages: [stage('transcription', isTranscribed || hasTranslatedText), translated('text', hasTranslatedText), translated('voice', hasTrack)],
  };
};

const loadAttachment: Loader = async (prisma, params) => {
  const { target, requesterId, targetLanguage } = params;
  const row = await prisma.messageAttachment.findUnique({
    where: { id: target.id },
    select: { messageId: true, mimeType: true, transcription: true, translations: true, message: { select: CARRIER_SELECT } },
  });
  if (!row?.messageId || !row.message || !(await mayRead(prisma, params, row.messageId))) return refused('gone');
  if (!row.mimeType?.startsWith('audio/')) return refused('unsupported-target');
  const refusal = carrierRefusal(row.message);
  if (refusal) return refused(refusal);
  if (!(await attachmentSideContentIsProducible(prisma, target.id))) return refused('protected');
  const consent = await voiceConsentRefusal(prisma, { requesterId, attachmentId: target.id });
  if (consent) return refused(consent);
  if (!isServerTranslatableLanguage(targetLanguage)) return refused('unsupported-pair');
  const { spoken, stages } = voiceStages(row.transcription, row.translations, targetLanguage);
  return { found: true, content: { sourceLanguage: spoken, contentVersion: 'original', stages } };
};

const POST_SELECT = {
  type: true,
  content: true,
  originalLanguage: true,
  detectedLanguage: true,
  translations: true,
  storyEffects: true,
} as const;

const readPost = async (prisma: PrismaClient, { target, requesterId }: LoadParams) =>
  (await mayConsumePost(prisma, target.id, requesterId))
    ? prisma.post.findUnique({ where: { id: target.id }, select: POST_SELECT })
    : null;

const loadPost: Loader = async (prisma, params) => {
  const post = await readPost(prisma, params);
  if (!post) return refused('gone');
  return textContent(
    {
      text: post.content,
      language: post.originalLanguage ?? post.detectedLanguage,
      translations: post.translations,
      contentVersion: versionOfTexts(post.content),
    },
    params.targetLanguage,
  );
};

/** Prête quand TOUS ses textes le sont : un texte de scène resté seul en langue d'origine n'est pas une story traduite. */
const loadStoryText: Loader = async (prisma, params) => {
  const post = await readPost(prisma, params);
  if (!post) return refused('gone');
  const { targetLanguage } = params;
  const texts = storyTranslatableTexts(post.storyEffects) ?? [];
  const contentVersion = versionOfTexts(post.content, ...texts.map((object) => storyTextObjectText(object)));
  const isCaption = !isContentDerivedFromTextObjects(post.content, texts);
  const parts = [
    ...texts.map((object) => ({ text: storyTextObjectText(object), language: object.sourceLanguage ?? null, translations: object.translations })),
    ...(isCaption
      ? [{ text: post.content, language: post.originalLanguage ?? post.detectedLanguage, translations: post.translations }]
      : []),
  ].map((part) => textContent({ ...part, contentVersion }, targetLanguage));

  const found = parts.flatMap((part) => (part.found ? [part.content] : []));
  const [first] = found;
  if (!first) return parts.find((part) => !part.found) ?? refused('nothing-to-translate');
  const isReady = found.every((part) => part.stages.every(({ state }) => state === 'ready'));
  return { found: true, content: { sourceLanguage: first.sourceLanguage, contentVersion, stages: [stage('text', isReady)] } };
};

const loadComment: Loader = async (prisma, { target, requesterId, targetLanguage }) => {
  if (!(await admitCommentThread(prisma, target.id, requesterId, 'read'))) return refused('gone');
  const comment = await prisma.postComment.findUnique({
    where: { id: target.id },
    select: { content: true, originalLanguage: true, translations: true, effectFlags: true },
  });
  if (!comment) return refused('gone');
  if (isProtected(comment)) return refused('protected');
  return textContent(
    { text: comment.content, language: comment.originalLanguage, translations: comment.translations, contentVersion: versionOfTexts(comment.content) },
    targetLanguage,
  );
};

const loadMediaCaption: Loader = async (prisma, { target, requesterId, targetLanguage }) => {
  const media = await prisma.postMedia.findUnique({
    where: { id: target.id },
    select: {
      postId: true, commentId: true, caption: true, captionLanguage: true, captionTranslations: true,
      comment: { select: { effectFlags: true } },
    },
  });
  if (!media) return refused('gone');
  const isReadable = media.commentId
    ? (await admitCommentThread(prisma, media.commentId, requesterId, 'read')) !== null
    : media.postId !== null && (await mayConsumePost(prisma, media.postId, requesterId));
  if (!isReadable) return refused('gone');
  if (media.comment && isProtected(media.comment)) return refused('protected');
  return textContent(
    { text: media.caption, language: media.captionLanguage, translations: media.captionTranslations, contentVersion: versionOfTexts(media.caption) },
    targetLanguage,
  );
};

const LOADERS: Readonly<Record<TranslationTarget['kind'], Loader>> = {
  message: loadMessage,
  attachment: loadAttachment,
  post: loadPost,
  // Le son d'une publication se demande encore par son propre chemin (#26315).
  'post-media': async () => refused('unsupported-target'),
  'media-caption': loadMediaCaption,
  comment: loadComment,
  'story-text': loadStoryText,
};

export function loadRequestedContent(prisma: PrismaClient, params: LoadParams): Promise<RequestedContentResult> {
  return LOADERS[params.target.kind](prisma, {
    ...params,
    targetLanguage: normalizeLanguageForDedup(params.targetLanguage),
  });
}
