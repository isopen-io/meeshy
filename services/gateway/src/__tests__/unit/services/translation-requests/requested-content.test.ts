/**
 * Ce qu'une demande a le droit de viser (#26312) : le droit de traduire est le
 * droit de lire, un contenu protégé ou chiffré de bout en bout ne se traduit pas
 * au serveur, une voix ne se traite pas sans l'accord de son auteur, et une étape
 * n'est prête que si elle est rangée.
 *
 * @jest-environment node
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { TranslationTarget } from '@meeshy/shared/types/translation-request';
import { loadRequestedContent } from '../../../../services/translation-requests/requestedContent';

const mockReadsMessage = jest.fn<() => Promise<boolean>>();
const mockReadsPost = jest.fn<() => Promise<boolean>>();
const mockReadsComment = jest.fn<() => Promise<unknown>>();
const mockConsents = jest.fn<(userId: string) => Promise<object>>();
jest.mock('../../../../services/messaging/translationReadGate', () => ({ readerMayTranslateMessage: () => mockReadsMessage() }));
jest.mock('../../../../routes/posts/postConsumptionGate', () => ({ mayConsumePost: () => mockReadsPost() }));
jest.mock('../../../../services/posts/commentThreadGate', () => ({ admitCommentThread: () => mockReadsComment() }));
jest.mock('../../../../services/attachments/attachmentSideContentAdmission', () => ({ attachmentSideContentIsProducible: async () => true }));
jest.mock('../../../../services/ConsentValidationService', () => ({
  ConsentValidationService: class {
    getConsentStatus(userId: string) {
      return mockConsents(userId);
    }
  },
}));

const READER = '507f1f77bcf86cd799439001';
const AUTHOR = '507f1f77bcf86cd799439002';
const ID = '507f1f77bcf86cd799439011';

const messageRow = (over: object = {}) => ({
  content: 'Bonjour tout le monde',
  originalLanguage: 'fr',
  translations: null,
  deletedAt: null,
  editedAt: null,
  conversationId: 'c1',
  isEncrypted: false,
  encryptionMode: null,
  encryptedContent: null,
  encryptionMetadata: null,
  isViewOnce: false,
  isBlurred: false,
  effectFlags: 0,
  expiresAt: null,
  ephemeralDuration: null,
  conversation: { encryptionMode: null },
  senderId: 'p-author',
  ...over,
});

const prismaWith = (rows: Record<string, object | null>) =>
  Object.fromEntries(
    Object.entries({ participant: { userId: AUTHOR }, ...rows }).map(([model, row]) => [model, { findUnique: async () => row }]),
  ) as unknown as PrismaClient;

const load = (rows: Record<string, object | null>, kind: TranslationTarget['kind'], targetLanguage = 'en') =>
  loadRequestedContent(prismaWith(rows), { requesterId: READER, target: { kind, id: ID }, targetLanguage, now: new Date() });

beforeEach(() => {
  [mockReadsMessage, mockReadsPost].forEach((mock) => mock.mockReset().mockResolvedValue(true));
  mockReadsComment.mockReset().mockResolvedValue({ postId: 'p' });
  mockConsents.mockReset().mockResolvedValue({ canTranscribeAudio: true, canTranslateAudio: true, hasVoiceDataConsent: true });
});

describe('un message', () => {
  it('attend son texte, et le dit prêt dès qu’il est rangé', async () => {
    expect(await load({ message: messageRow() }, 'message')).toEqual({
      found: true,
      content: { sourceLanguage: 'fr', contentVersion: 'original', stages: [{ kind: 'text', state: 'pending' }] },
    });
    const translated = messageRow({ translations: { en: { text: 'Hello everyone' } } });
    expect(await load({ message: translated }, 'message', 'en-GB')).toMatchObject({ content: { stages: [{ kind: 'text', state: 'ready' }] } });
  });

  it.each([
    ['à vue unique', { isViewOnce: true }],
    ['flouté', { isBlurred: true }],
    ['éphémère', { expiresAt: new Date(Date.now() + 60_000) }],
  ])('%s, ne se traduit pas', async (_name, over) => {
    expect(await load({ message: messageRow(over) }, 'message')).toEqual({ found: false, refusal: 'protected' });
  });

  it.each([
    ['la conversation', { conversation: { encryptionMode: 'e2ee' } }],
    ['le message', { isEncrypted: true, encryptionMode: 'e2ee' }],
  ])('chiffré de bout en bout par %s, ne part jamais au serveur', async (_name, over) => {
    expect(await load({ message: messageRow(over) }, 'message')).toEqual({ found: false, refusal: 'encrypted' });
  });

  it('que la personne ne lit pas est introuvable, comme un message inconnu', async () => {
    mockReadsMessage.mockResolvedValue(false);
    expect(await load({ message: messageRow() }, 'message')).toEqual({ found: false, refusal: 'gone' });
    mockReadsMessage.mockResolvedValue(true);
    expect(await load({ message: null }, 'message')).toEqual({ found: false, refusal: 'gone' });
  });

  it.each([
    ['déjà dans cette langue', { originalLanguage: 'en-US' }, 'nothing-to-translate'],
    ['fait d’un seul lien', { content: 'https://meeshy.me/x' }, 'nothing-to-translate'],
    ['dans une langue que le serveur ne traduit pas', { originalLanguage: 'byv' }, 'unsupported-pair'],
  ])('%s, ne lance rien', async (_name, over, refusal) => {
    expect(await load({ message: messageRow(over) }, 'message')).toEqual({ found: false, refusal });
  });

  it('réécrit change de version', async () => {
    const editedAt = new Date('2026-12-24T09:00:00.000Z');
    expect(await load({ message: messageRow({ editedAt }) }, 'message')).toMatchObject({ content: { contentVersion: editedAt.toISOString() } });
  });
});

describe('un vocal', () => {
  const voice = (over: object = {}) => ({
    messageId: 'm1',
    mimeType: 'audio/mp4',
    transcription: null,
    translations: null,
    forwardedFromAttachmentId: null,
    message: messageRow(),
    ...over,
  });

  it('suit transcription, texte et voix comme trois étapes d’une demande', async () => {
    const attachment = voice({
      transcription: { text: 'Bonjour', language: 'fr' },
      translations: { en: { transcription: 'Hello' } },
    });
    expect(await load({ messageAttachment: attachment }, 'attachment')).toMatchObject({
      content: {
        sourceLanguage: 'fr',
        stages: [{ kind: 'transcription', state: 'ready' }, { kind: 'text', state: 'ready' }, { kind: 'voice', state: 'pending' }],
      },
    });
  });

  it('parlé dans la langue demandée n’attend que sa transcription', async () => {
    const attachment = voice({ transcription: { text: 'Hello', language: 'en' } });
    expect(await load({ messageAttachment: attachment }, 'attachment')).toMatchObject({
      content: { stages: [{ state: 'ready' }, { state: 'skipped' }, { state: 'skipped' }] },
    });
  });

  it('ne se traite pas sans l’accord de son auteur', async () => {
    mockConsents.mockImplementation(async (userId) => ({
      canTranscribeAudio: true, canTranslateAudio: true, hasVoiceDataConsent: userId !== AUTHOR,
    }));
    expect(await load({ messageAttachment: voice() }, 'attachment')).toEqual({ found: false, refusal: 'author-consent-required' });
  });

  it('d’un auteur qu’on ne retrouve pas est refusé', async () => {
    expect(await load({ messageAttachment: voice(), participant: null }, 'attachment')).toEqual({ found: false, refusal: 'author-consent-required' });
  });

  it('demande aussi l’accord de la personne qui lit', async () => {
    mockConsents.mockResolvedValue({ canTranscribeAudio: false, canTranslateAudio: false, hasVoiceDataConsent: true });
    expect(await load({ messageAttachment: voice() }, 'attachment')).toEqual({ found: false, refusal: 'requester-consent-required' });
  });

  it('protégé ou chiffré ne se transcrit pas', async () => {
    const once = voice({ message: messageRow({ isViewOnce: true }) });
    const sealed = voice({ message: messageRow({ conversation: { encryptionMode: 'e2ee' } }) });
    expect(await load({ messageAttachment: once }, 'attachment')).toEqual({ found: false, refusal: 'protected' });
    expect(await load({ messageAttachment: sealed }, 'attachment')).toEqual({ found: false, refusal: 'encrypted' });
  });

  it('une image n’est pas un vocal', async () => {
    expect(await load({ messageAttachment: voice({ mimeType: 'image/png' }) }, 'attachment')).toEqual({ found: false, refusal: 'unsupported-target' });
  });
});

describe('une publication', () => {
  const post = (over: object = {}) => ({
    type: 'POST', content: 'Bonjour à tous', originalLanguage: 'fr', detectedLanguage: null, translations: null, storyEffects: null, ...over,
  });

  it('change de version quand son texte change, pas quand le reste change', async () => {
    const versionOf = async (row: object) => {
      const loaded = await load({ post: row }, 'post');
      return loaded.found ? loaded.content.contentVersion : null;
    };
    const before = await versionOf(post());
    expect(await versionOf(post({ translations: { es: { text: 'Hola' } } }))).toBe(before);
    expect(await versionOf(post({ content: 'Bonsoir à tous' }))).not.toBe(before);
    expect(before).not.toContain('Bonjour');
  });

  it('hors d’atteinte est introuvable', async () => {
    mockReadsPost.mockResolvedValue(false);
    expect(await load({ post: post() }, 'post')).toEqual({ found: false, refusal: 'gone' });
  });

  it.each([
    ['v1', (translations: object[]) => ({ textObjects: translations.map((t, i) => ({ text: `Texte ${i}`, sourceLanguage: 'fr', translations: t })) })],
    ['v3', (translations: object[]) => ({
      v: 3,
      scenes: [{ objects: translations.map((t, i) => ({ id: `o${i}`, kind: 'text', locale: 'fr', payload: { text: `Texte ${i}`, translations: t } })) }],
    })],
  ])('une story %s n’est traduite que quand tous ses textes le sont', async (_name, effects) => {
    const story = (translations: object[]) => post({ type: 'STORY', content: null, storyEffects: effects(translations) });
    expect(await load({ post: story([{ en: 'Text 0' }, {}]) }, 'story-text')).toMatchObject({ content: { stages: [{ state: 'pending' }] } });
    expect(await load({ post: story([{ en: 'Text 0' }, { en: 'Text 1' }]) }, 'story-text')).toMatchObject({ content: { stages: [{ state: 'ready' }] } });
  });

  it('un commentaire suit le droit de son fil', async () => {
    const postComment = { content: 'Bravo à vous', originalLanguage: 'fr', translations: { en: { text: 'Well done' } } };
    expect(await load({ postComment }, 'comment')).toMatchObject({ content: { stages: [{ state: 'ready' }] } });
    mockReadsComment.mockResolvedValue(null);
    expect(await load({ postComment }, 'comment')).toEqual({ found: false, refusal: 'gone' });
  });

  it.each([['éphémère', 1], ['flouté', 2], ['à vue unique', 4]])('un commentaire %s ne se traduit pas, sa légende non plus', async (_name, effectFlags) => {
    const postComment = { content: 'Bravo à vous', originalLanguage: 'fr', translations: null, effectFlags };
    const postMedia = { postId: null, commentId: 'c', caption: 'Au bord de la mer', captionLanguage: 'fr', captionTranslations: null, comment: { effectFlags } };
    expect(await load({ postComment }, 'comment')).toEqual({ found: false, refusal: 'protected' });
    expect(await load({ postMedia }, 'media-caption')).toEqual({ found: false, refusal: 'protected' });
  });

  it('une légende suit le droit de sa publication', async () => {
    const postMedia = { postId: 'p', commentId: null, caption: 'Au bord de la mer', captionLanguage: 'fr', captionTranslations: null };
    expect(await load({ postMedia }, 'media-caption')).toMatchObject({ content: { stages: [{ state: 'pending' }] } });
    mockReadsPost.mockResolvedValue(false);
    expect(await load({ postMedia }, 'media-caption')).toEqual({ found: false, refusal: 'gone' });
  });
});
