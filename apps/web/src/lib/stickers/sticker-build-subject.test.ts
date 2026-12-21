import { describe, expect, test } from 'bun:test';

import type { Attachment, Message } from '@/lib/api/types';

import { stickerBuildSubjectOf } from './sticker-build-subject';

/** Ce qu'un sticker construit prend à une réponse (#22985) : les cinq genres de réponse, et jamais un contenu protégé. */

const NOW = Date.parse('2026-12-08T22:00:00.000Z');

const message = (partial: Partial<Message> = {}): Message =>
  ({
    id: 'm2',
    conversationId: 'c-a',
    senderId: 'u-bob',
    content: '',
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 0,
    readCount: 0,
    reactionCount: 0,
    isEncrypted: false,
    translations: [],
    createdAt: new Date('2026-12-08T09:00:00.000Z'),
    ...partial,
  }) as Message;

const piece = (mimeType: string, fileUrl: string, extra: Partial<Attachment> = {}): Attachment =>
  ({ id: `a-${fileUrl}`, mimeType, fileUrl, isViewOnce: false, isBlurred: false, ...extra }) as Attachment;

const origin = message({ id: 'm1', senderId: 'u-alice', metadata: { sticker: { templateId: 'cat.animes.duo-calin-a' } }, attachments: [piece('image/png', 'https://gate/s.png')] });

const subject = (reply: Partial<Message>, servedText = '', parent: Message | undefined = origin) =>
  stickerBuildSubjectOf({ message: message({ replyToId: 'm1', ...reply }), parent, servedText, now: NOW });

describe('les cinq genres de réponse', () => {
  test('un texte, lu tel que le lecteur le lit', () => {
    expect(subject({ content: 'hello' }, 'bonjour')?.reply).toEqual({ kind: 'text', text: 'bonjour' });
  });

  test('des emoji seuls', () => {
    expect(subject({ content: '😂🔥' }, '😂🔥')?.reply).toEqual({ kind: 'emoji', text: '😂🔥' });
  });

  test('un sticker', () => {
    expect(subject({ metadata: { sticker: { stickerId: 's9' } }, attachments: [piece('image/gif', 'https://gate/r.gif')] })?.reply).toEqual({ kind: 'sticker', url: 'https://gate/r.gif' });
  });

  test('une image', () => {
    expect(subject({ attachments: [piece('image/jpeg', 'https://gate/p.jpg')] })?.reply).toEqual({ kind: 'image', url: 'https://gate/p.jpg' });
  });

  test('une vidéo, avec sa durée en secondes', () => {
    expect(subject({ attachments: [piece('video/mp4', 'https://gate/v.mp4', { duration: 8000 })] })?.reply).toEqual({ kind: 'video', url: 'https://gate/v.mp4', durationSeconds: 8 });
  });

  test('l’origine est l’image du sticker auquel on répond', () => {
    expect(subject({ content: 'x' }, 'x')?.origin).toEqual({ url: 'https://gate/s.png', sticker: { templateId: 'cat.animes.duo-calin-a' } });
  });
});

describe('ce qui ne se construit pas', () => {
  test('une réponse à autre chose qu’un sticker, ou sans parent connu', () => {
    expect(subject({ content: 'x' }, 'x', message({ id: 'm1', content: 'coucou' }))).toBeNull();
    expect(stickerBuildSubjectOf({ message: message({ content: 'x' }), parent: undefined, servedText: 'x', now: NOW })).toBeNull();
  });

  test('une réponse protégée : vue unique, floutée, éphémère, supprimée', () => {
    expect(subject({ content: 'x', isViewOnce: true }, 'x')).toBeNull();
    expect(subject({ content: 'x', isBlurred: true }, 'x')).toBeNull();
    expect(subject({ content: 'x', ephemeralDuration: 30, expiresAt: new Date(NOW + 30_000) }, 'x')).toBeNull();
    expect(subject({ content: 'x', deletedAt: new Date(NOW) }, 'x')).toBeNull();
  });

  test('une origine protégée', () => {
    expect(subject({ content: 'x' }, 'x', { ...origin, isBlurred: true })).toBeNull();
    expect(subject({ content: 'x' }, 'x', { ...origin, isViewOnce: true })).toBeNull();
  });

  test('une pièce protégée dans la réponse', () => {
    expect(subject({ attachments: [piece('image/jpeg', 'https://gate/p.jpg', { isBlurred: true })] })).toBeNull();
  });

  test('un texte vide, ou un document qu’on ne sait pas poser', () => {
    expect(subject({ content: '   ' }, '   ')).toBeNull();
    expect(subject({ attachments: [piece('application/pdf', 'https://gate/d.pdf')] }, '')).toBeNull();
  });
});
