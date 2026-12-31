import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { maskedAttachment } from '@meeshy/shared/utils/attachment-protection';

import { localMessage, threadPages } from '@/test-support/thread-cache';

import { mediaHubConversationKey } from './media-hub-cache';
import { messagesQueryKey } from './messages';
import { applyTranscriptionReady, graftTranscription } from './realtime-transcription-ready';
import type { Attachment, Message } from './types';

/**
 * `audio:transcription-ready` (#10742, #9280) — la transcription demandée
 * depuis le lecteur arrive SANS rechargement, dans le fil ET dans l'index
 * des médias que `ThreadMediaViewer` relit. Les refus (`accepts`) se jugent
 * sur la rangée de CHAQUE cache : une copie voilée ou déjà transcrite dans
 * l'index refuse, même si le fil accueillerait la greffe.
 */

const piece = (id: string, partial: Partial<Attachment> = {}): Attachment =>
  ({
    id,
    messageId: 'm-1',
    mimeType: 'audio/webm',
    fileUrl: `https://cdn.example/${id}.webm`,
    fileSize: 4096,
    ...partial,
  }) as unknown as Attachment;

const threeVoices = (): Message =>
  localMessage({
    id: 'm-1',
    conversationId: 'c-a',
    content: '',
    messageType: 'audio',
    attachments: [piece('a-1'), piece('a-2'), piece('a-3')],
  });

const seed = (client: QueryClient, message: Message): void => {
  client.setQueryData(messagesQueryKey('c-a'), threadPages([message]));
  client.setQueryData(mediaHubConversationKey('c-a'), threadPages([message]));
};

const hubPiecesOf = (client: QueryClient): readonly Record<string, unknown>[] => {
  const data = client.getQueryData<{ readonly pages: readonly { readonly messages: readonly Message[] }[] }>(mediaHubConversationKey('c-a'));
  const message = data?.pages.flatMap((p) => [...p.messages]).find((m) => m.id === 'm-1');
  return (message?.attachments ?? []) as unknown as readonly Record<string, unknown>[];
};

const threadPiecesOf = (client: QueryClient): readonly Record<string, unknown>[] => {
  const data = client.getQueryData<{ readonly pages: readonly { readonly messages: readonly Message[] }[] }>(messagesQueryKey('c-a'));
  const message = data?.pages.flatMap((p) => [...p.messages]).find((m) => m.id === 'm-1');
  return (message?.attachments ?? []) as unknown as readonly Record<string, unknown>[];
};

const ready = {
  conversationId: 'c-a',
  messageId: 'm-1',
  attachmentId: 'a-2',
  transcription: { id: 't1', text: 'Bonjour à tous', language: 'fr', confidence: 0.9 },
};

describe('audio:transcription-ready (#9280) — la greffe atteint aussi l’index des médias', () => {
  test('le texte est greffé sur la BONNE pièce dans les deux caches', () => {
    const client = new QueryClient();
    seed(client, threeVoices());

    applyTranscriptionReady(client, ready);

    for (const pieces of [threadPiecesOf(client), hubPiecesOf(client)]) {
      expect(pieces[0]?.transcription ?? null).toBeNull();
      expect(pieces[2]?.transcription ?? null).toBeNull();
      expect(pieces[1]?.transcription).toMatchObject({ type: 'audio', transcribedText: 'Bonjour à tous', language: 'fr' });
    }
  });

  test('une pièce voilée dans l’index refuse la greffe là, même si le fil l’accueille', () => {
    const client = new QueryClient();
    const masked = threeVoices();
    seed(client, masked);
    // Seule la copie de l'index est voilée : le fil, lui, est ordinaire.
    client.setQueryData(
      mediaHubConversationKey('c-a'),
      threadPages([
        localMessage({
          ...masked,
          attachments: [piece('a-1'), piece('a-2', { isViewOnce: true }), piece('a-3')],
        }),
      ]),
    );

    applyTranscriptionReady(client, ready);

    expect(threadPiecesOf(client)[1]?.transcription).toMatchObject({ transcribedText: 'Bonjour à tous' });
    const hubPiece = hubPiecesOf(client)[1]!;
    expect(maskedAttachment(hubPiece as never)).toBe(true);
    expect(hubPiece.transcription ?? null).toBeNull();
  });

  test('une pièce déjà transcrite dans l’index garde sa transcription, même si le fil en reçoit une', () => {
    const client = new QueryClient();
    seed(client, threeVoices());
    const already = { type: 'audio', transcribedText: 'Déjà là', language: 'fr', confidence: 0.8, source: 'whisper' } as const;
    client.setQueryData(
      mediaHubConversationKey('c-a'),
      threadPages([
        localMessage({ ...threeVoices(), attachments: [piece('a-1'), piece('a-2', { transcription: already }), piece('a-3')] }),
      ]),
    );

    applyTranscriptionReady(client, ready);

    expect(threadPiecesOf(client)[1]?.transcription).toMatchObject({ transcribedText: 'Bonjour à tous' });
    expect(hubPiecesOf(client)[1]?.transcription).toEqual(already);
  });

  test('une pièce inconnue ou un message inconnu ne touchent ni le fil ni l’index', () => {
    const client = new QueryClient();
    seed(client, threeVoices());

    applyTranscriptionReady(client, { ...ready, attachmentId: 'inconnue' });
    applyTranscriptionReady(client, { ...ready, messageId: 'inconnu' });

    for (const pieces of [threadPiecesOf(client), hubPiecesOf(client)]) {
      expect(pieces.every((p) => p.transcription == null)).toBe(true);
    }
  });

  test('graftTranscription greffe dans l’index, avec la même garde que le temps réel', () => {
    const client = new QueryClient();
    seed(client, threeVoices());

    graftTranscription(client, {
      conversationId: 'c-a',
      messageId: 'm-1',
      attachmentId: 'a-3',
      transcription: { type: 'audio', transcribedText: 'Troisième', language: 'fr', confidence: 0.9, source: 'whisper' },
    });

    expect(hubPiecesOf(client)[2]?.transcription).toMatchObject({ transcribedText: 'Troisième' });
    expect(threadPiecesOf(client)[2]?.transcription).toMatchObject({ transcribedText: 'Troisième' });
  });
});
