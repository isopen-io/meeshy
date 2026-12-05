import { describe, expect, test } from 'bun:test';

import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import { unreadAttachmentPreview, type UnreadAttachmentMessage } from './unread-below';

const NOW = Date.parse('2026-12-05T10:00:00.000Z');

const message = (patch: Partial<UnreadAttachmentMessage> = {}): UnreadAttachmentMessage => ({
  isEncrypted: false,
  encryptionMode: null,
  deletedAt: null,
  isViewOnce: false,
  viewOnceCount: 0,
  isBlurred: false,
  expiresAt: null,
  effectFlags: 0,
  attachments: [],
  ...patch,
}) as UnreadAttachmentMessage;

const piece = (mimeType: string, extra: Record<string, unknown> = {}) => ({ mimeType, fileUrl: `https://cdn.meeshy.me/${mimeType}`, thumbnailUrl: null, ...extra });

describe('la pièce jointe du dernier non-lu, pour la pastille de retour en bas', () => {
  test('une photo seule donne sa miniature', () => {
    const preview = unreadAttachmentPreview(message({ attachments: [piece('image/jpeg', { thumbnailUrl: 'https://cdn.meeshy.me/thumb.jpg' })] } as Partial<UnreadAttachmentMessage>), NOW);
    expect(preview).toEqual({ kind: 'image', thumbnailUrl: 'https://cdn.meeshy.me/thumb.jpg' });
  });

  test('une photo sans vignette retombe sur son fichier', () => {
    expect(unreadAttachmentPreview(message({ attachments: [piece('image/png')] } as Partial<UnreadAttachmentMessage>), NOW)).toEqual({ kind: 'image', thumbnailUrl: 'https://cdn.meeshy.me/image/png' });
  });

  test('un vocal donne le genre audio, sans miniature', () => {
    expect(unreadAttachmentPreview(message({ attachments: [piece('audio/webm')] } as Partial<UnreadAttachmentMessage>), NOW)).toEqual({ kind: 'audio', thumbnailUrl: null });
  });

  test('un fichier donne son genre, sans miniature', () => {
    expect(unreadAttachmentPreview(message({ attachments: [piece('application/pdf')] } as Partial<UnreadAttachmentMessage>), NOW)).toEqual({ kind: 'file', thumbnailUrl: null });
  });

  test('un vocal à vue unique, un média flouté, un message scellé ou éphémère : rien', () => {
    const attachments = [piece('audio/webm')];
    expect(unreadAttachmentPreview(message({ attachments, isViewOnce: true } as Partial<UnreadAttachmentMessage>), NOW)).toBeNull();
    expect(unreadAttachmentPreview(message({ attachments, effectFlags: MESSAGE_EFFECT_FLAGS.VIEW_ONCE } as Partial<UnreadAttachmentMessage>), NOW)).toBeNull();
    expect(unreadAttachmentPreview(message({ attachments: [piece('image/jpeg')], isBlurred: true } as Partial<UnreadAttachmentMessage>), NOW)).toBeNull();
    expect(unreadAttachmentPreview(message({ attachments, isEncrypted: true, encryptionMode: 'e2ee' } as Partial<UnreadAttachmentMessage>), NOW)).toBeNull();
    expect(unreadAttachmentPreview(message({ attachments, expiresAt: new Date(NOW + 60_000) } as Partial<UnreadAttachmentMessage>), NOW)).toBeNull();
  });

  test('un message sans pièce jointe, ou absent : rien', () => {
    expect(unreadAttachmentPreview(message(), NOW)).toBeNull();
    expect(unreadAttachmentPreview(undefined, NOW)).toBeNull();
  });
});
