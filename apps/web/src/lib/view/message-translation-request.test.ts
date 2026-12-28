import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { attachmentDefaults, message, minutesAgo } from '@/lib/api/fixtures-base';
import type { Attachment, Message } from '@/lib/api/types';

import { requestMessageTranslation, type MessageTranslationPorts } from './message-translation-request';

const row = (over: Partial<Message> = {}): Message =>
  message({ id: 'm-1', conversationId: 'c-a', senderId: 'u-other', content: 'See you tomorrow', originalLanguage: 'en', translations: [], createdAt: minutesAgo(1), ...over });

const voice = (id: string): Attachment =>
  ({ ...attachmentDefaults, id, messageId: 'm-1', fileName: `${id}.webm`, originalName: `${id}.webm`, mimeType: 'audio/webm', fileSize: 10, fileUrl: `https://cdn/${id}.webm`, uploadedBy: 'u-other', createdAt: '2026-12-24T09:00:00.000Z' }) as Attachment;

/** Ce que chaque destinataire a reçu : l'appareil, Meeshy, ou les réglages. */
async function ask(params: { readonly message?: Message; readonly encryptionMode?: string | null; readonly mayLeaveDevice?: boolean; readonly hasDevice?: boolean; readonly granted?: boolean; readonly language?: string }) {
  const seen: string[] = [];
  const ports: MessageTranslationPorts = {
    queryClient: new QueryClient(),
    device: {
      granted: async () => params.granted ?? true,
      offer: async (_client, offer) => void seen.push(`appareil:${offer.messages.map((m) => m.id).join()}:${offer.preferredLanguages.join()}`),
      openSettings: () => void seen.push('réglages'),
    },
    requests: async () => ({
      request: ({ target, language }) => void seen.push(`meeshy:${target.kind}:${target.id}:${language}`),
      followDevice: ({ target, mayLeaveDevice }) => void seen.push(`suivi:${target.id}:${mayLeaveDevice ? 'relais possible' : 'reste ici'}`),
    }),
  };
  await requestMessageTranslation(
    {
      message: params.message ?? row(),
      language: params.language ?? 'fr',
      conversationId: 'c-a',
      viewerId: 'u-me',
      encryptionMode: params.encryptionMode ?? null,
      mayLeaveDevice: params.mayLeaveDevice ?? true,
      hasDevice: params.hasDevice ?? true,
    },
    ports,
  );
  return seen;
}

describe('qui traduit un message demandé (#26314)', () => {
  test('l’appareil d’abord, dès qu’il est accepté et connaît la paire', async () => {
    expect(await ask({})).toEqual(['suivi:m-1:relais possible', 'appareil:m-1:fr']);
  });

  test('Meeshy quand l’appareil n’est pas accepté, absent, ou ignore la paire', async () => {
    expect(await ask({ granted: false })).toEqual(['meeshy:message:m-1:fr']);
    expect(await ask({ hasDevice: false })).toEqual(['meeshy:message:m-1:fr']);
    expect(await ask({ language: 'xx' })).toEqual(['meeshy:message:m-1:xx']);
  });

  test('chaque vocal se demande, avec le texte s’il y en a un', async () => {
    const attachments = [voice('a-1'), voice('a-2')];
    expect(await ask({ message: row({ content: '', attachments }), hasDevice: false })).toEqual(['meeshy:attachment:a-1:fr', 'meeshy:attachment:a-2:fr']);
    expect(await ask({ message: row({ attachments: [voice('a-1')] }), hasDevice: false })).toEqual(['meeshy:message:m-1:fr', 'meeshy:attachment:a-1:fr']);
  });
});

describe('chiffré de bout en bout : rien ne part au serveur (#26314)', () => {
  const sealed = { encryptionMode: 'e2ee', mayLeaveDevice: false } as const;

  test('l’appareil traduit, et le suivi ne pourra jamais relayer à Meeshy', async () => {
    expect(await ask(sealed)).toEqual(['suivi:m-1:reste ici', 'appareil:m-1:fr']);
  });

  test('sans accord, le geste mène au réglage de l’appareil', async () => {
    expect(await ask({ ...sealed, granted: false })).toEqual(['réglages']);
  });

  test('un appareil incapable ne demande rien à personne, vocal compris', async () => {
    expect(await ask({ ...sealed, hasDevice: false })).toEqual([]);
    expect(await ask({ ...sealed, message: row({ content: '', attachments: [voice('a-1')] }) })).toEqual([]);
  });
});
