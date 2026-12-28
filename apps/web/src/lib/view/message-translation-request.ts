import type { QueryClient } from '@tanstack/react-query';

import type { ConversationsDeps } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import { readHeldTranslations } from '@/lib/api/held-translations';
import { messagesQueryKey } from '@/lib/api/messages';
import type { MessagesInfiniteData } from '@/lib/api/messages-pages';
import { missesRequestedText, threadLanguagesFor } from '@/lib/api/thread-languages';
import { appQueryClient } from '@/lib/api/query-client';
import type { Message } from '@/lib/api/types';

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
  /* Le prédicat Opus-MT est paresseux (#24667) : le geste le charge avant de trancher.
     Un seul verdict, celui de `deviceTranslationWanted` (paire normalisée, message
     confiable à la file) : un second test sur la paire brute disait « oui » là
     où le prédicat chargé — ou son échec — disait « non ». */
  await loadDeviceTranslationSupport();
  const offer = { messages: [message], viewerId: input.viewerId, preferredLanguages: [language], conversationEncryptionMode: input.encryptionMode };
  const deviceKnows =
    hasText &&
    input.hasDevice &&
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

/** Des versions que le serveur dit avoir et que le fil n'a pas téléchargées (#26684) : lues, jamais redemandées. */
export const readKnownTranslations = (input: { readonly messageId: string; readonly languages: readonly string[]; readonly conversationId: string }): Promise<boolean> =>
  readHeldTranslations({ deps: apiDeps, queryClient: appQueryClient, ...input });

/** Les langues du lecteur ont changé depuis la lecture du fil : il se relit, au lieu d'attendre sa prochaine péremption (#26684). */
export function rereadForReaderLanguages(conversationId: string, deps: ConversationsDeps = apiDeps, queryClient: QueryClient = appQueryClient): void {
  const queryKey = messagesQueryKey(conversationId);
  const cached = queryClient.getQueryData<MessagesInfiniteData>(queryKey);
  if (missesRequestedText(cached, threadLanguagesFor(deps, conversationId, cached))) void queryClient.invalidateQueries({ queryKey });
}
