import type { QueryClient } from '@tanstack/react-query';

import { appQueryClient } from '@/lib/api/query-client';
import type { Message } from '@/lib/api/types';
import { opusMtSupports } from '@/lib/device-translation/opus-mt-routes';

import { deviceTranslationPorts, deviceTranslationWanted, loadDeviceTranslationSupport, type DeviceTranslationPorts } from './device-translation-request';
import { kindOf } from './message';

type Live = Pick<(typeof import('@/lib/translation/live'))['translationRequests'], 'request' | 'followDevice'>;

export type MessageTranslationPorts = {
  readonly requests: () => Promise<Live>;
  readonly device: DeviceTranslationPorts;
  readonly queryClient: QueryClient;
};

const appPorts: MessageTranslationPorts = {
  requests: async () => (await import('@/lib/translation/live')).translationRequests,
  device: deviceTranslationPorts,
  queryClient: appQueryClient,
};

/**
 * QUI TRADUIT CE MESSAGE (#26314) — l'appareil d'abord, quand la personne l'a
 * accepté et qu'il connaît la paire ; Meeshy sinon, pour un message que le
 * serveur lit déjà. Un message qu'il ne lit pas ne part jamais : sans accord
 * donné à l'appareil, le geste mène au réglage qui le demande.
 */
export async function requestMessageTranslation(
  input: {
    readonly message: Message;
    readonly language: string;
    readonly conversationId: string;
    readonly viewerId: string;
    readonly encryptionMode: string | null;
    readonly mayLeaveDevice: boolean;
    readonly hasDevice: boolean;
  },
  ports: MessageTranslationPorts = appPorts,
): Promise<void> {
  const { message, language, mayLeaveDevice } = input;
  const place = { kind: 'message', conversationId: input.conversationId, messageId: message.id } as const;
  const hasText = message.content.trim() !== '';
  /* Le prédicat Opus-MT est paresseux (#24667) : le geste le charge avant de trancher. */
  await loadDeviceTranslationSupport();
  const offer = { messages: [message], viewerId: input.viewerId, preferredLanguages: [language], conversationEncryptionMode: input.encryptionMode };
  const deviceKnows =
    hasText &&
    input.hasDevice &&
    opusMtSupports(message.originalLanguage, language) &&
    deviceTranslationWanted(message, { viewerId: input.viewerId, languages: [language], conversationEncryptionMode: input.encryptionMode });

  if (deviceKnows && (await ports.device.granted())) {
    (await ports.requests()).followDevice({ target: { kind: 'message', id: message.id }, language, place, mayLeaveDevice });
    await ports.device.offer(ports.queryClient, offer);
    return;
  }
  if (!mayLeaveDevice) {
    if (deviceKnows) ports.device.openSettings();
    return;
  }
  const requests = await ports.requests();
  if (hasText) requests.request({ target: { kind: 'message', id: message.id }, language, place });
  const voices = (message.attachments ?? []).filter((piece) => kindOf(piece) === 'audio');
  voices.forEach((voice) => requests.request({ target: { kind: 'attachment', id: voice.id }, language, place }));
}
