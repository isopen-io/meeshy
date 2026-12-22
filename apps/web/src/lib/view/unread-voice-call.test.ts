import { describe, expect, test } from 'bun:test';

import { unreadCallOf, unreadVoiceOf, type UnreadAttachmentMessage } from './unread-below';

/**
 * #21803 — la pastille de retour en bas fait écouter le vocal non lu et montre l'appel, comme iOS
 * (`ConversationView+ScrollIndicators.swift` : `onPlayAudio`, `unreadCallIndicator(for:)`).
 */

const NOW = Date.parse('2026-12-21T10:00:00.000Z');

const message = (patch: Partial<UnreadAttachmentMessage> & Record<string, unknown> = {}): UnreadAttachmentMessage =>
  ({
    isEncrypted: false,
    encryptionMode: null,
    deletedAt: null,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    expiresAt: null,
    effectFlags: 0,
    originalLanguage: 'en',
    attachments: [],
    ...patch,
  }) as UnreadAttachmentMessage;

const voice = (extra: Record<string, unknown> = {}) => ({
  id: 'att-voice',
  mimeType: 'audio/mp4',
  fileUrl: 'https://cdn.meeshy.me/voice-en.m4a',
  duration: 12_000,
  ...extra,
});

describe('le vocal non lu qui s’écoute depuis la pastille', () => {
  test('un vocal donne sa piste et sa durée en secondes', () => {
    expect(unreadVoiceOf(message({ attachments: [voice()] }), { preferredLanguages: ['en'], now: NOW })).toEqual({
      id: 'att-voice',
      src: 'https://cdn.meeshy.me/voice-en.m4a',
      durationSeconds: 12,
    });
  });

  test('la piste suit le Prisme du lecteur : la traduction dans la langue du texte servi', () => {
    const piece = voice({
      transcription: { text: 'Hello', language: 'en' },
      translations: { fr: { transcription: 'Bonjour', url: 'https://cdn.meeshy.me/voice-fr.m4a', durationMs: 11_000 } },
    });
    expect(unreadVoiceOf(message({ attachments: [piece] }), { preferredLanguages: ['fr', 'en'], now: NOW })?.src).toBe('https://cdn.meeshy.me/voice-fr.m4a');
  });

  test('une photo, un message protégé ou scellé : rien à écouter', () => {
    expect(unreadVoiceOf(message({ attachments: [{ id: 'p', mimeType: 'image/jpeg', fileUrl: 'https://cdn.meeshy.me/p.jpg' }] }), { preferredLanguages: ['fr'], now: NOW })).toBeNull();
    expect(unreadVoiceOf(message({ isViewOnce: true, attachments: [voice()] }), { preferredLanguages: ['fr'], now: NOW })).toBeNull();
    expect(unreadVoiceOf(message({ attachments: [voice({ isViewOnce: true })] }), { preferredLanguages: ['fr'], now: NOW })).toBeNull();
    expect(unreadVoiceOf(message({ isEncrypted: true, encryptionMode: 'e2ee', attachments: [voice()] } as Partial<UnreadAttachmentMessage>), { preferredLanguages: ['fr'], now: NOW })).toBeNull();
    expect(unreadVoiceOf(undefined, { preferredLanguages: ['fr'], now: NOW })).toBeNull();
  });
});

describe('l’appel non vu dans la pastille', () => {
  const call = (metadata: Record<string, unknown>) => message({ metadata } as Partial<UnreadAttachmentMessage>);

  test('manqué ou refusé : le glyphe de son média, en rouge', () => {
    expect(unreadCallOf(call({ kind: 'call', callType: 'audio', outcome: 'missed' }))).toEqual({ media: 'audio', tone: 'error' });
    expect(unreadCallOf(call({ kind: 'call', callType: 'video', outcome: 'rejected' }))).toEqual({ media: 'video', tone: 'error' });
  });

  test('interrompu : en orange', () => {
    expect(unreadCallOf(call({ kind: 'call', callType: 'audio', outcome: 'failed' }))).toEqual({ media: 'audio', tone: 'warning' });
  });

  test('en cours : le glyphe sans teinte propre, la pastille est déjà accentuée', () => {
    expect(unreadCallOf(call({ kind: 'call-live', callType: 'video', outcome: 'ongoing' }))).toEqual({ media: 'video', tone: null });
  });

  test('abouti, ou un message qui n’est pas un appel : rien', () => {
    expect(unreadCallOf(call({ kind: 'call', callType: 'audio', outcome: 'completed' }))).toBeNull();
    expect(unreadCallOf(message())).toBeNull();
    expect(unreadCallOf(undefined)).toBeNull();
  });
});
