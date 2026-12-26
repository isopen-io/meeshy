import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { TranslationRequest } from '@meeshy/shared/types/translation-request';

import { message } from '@/lib/api/fixtures-base';
import type { Conversation } from '@/lib/api/types';
import type { PlacedMessage } from '@/lib/grouping';
import { useThreadStickerDuos } from '@/lib/stickers/use-sticker-duos';
import { clearTranslationChoices } from '@/lib/translation/choices';
import { translationRequestStore } from '@/lib/translation/request-store';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';

import { useThreadTranslation } from './use-thread-translation';

/**
 * CE QUE COÛTE UNE DEMANDE AU FIL (#26433) — une demande qui change d'état ne refait que la marque de SA suite ; une
 * mesure qui avance n'en refait aucune.
 */
isolateInterfaceLanguage();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  document.documentElement.lang = 'fr';
  clearTranslationChoices();
  translationRequestStore.bind('u-me');
});
afterEach(async () => {
  await mounter.unmountAll();
  translationRequestStore.bind(null);
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const AT = Date.parse('2026-12-24T09:00:00.000Z');
const row = (id: string, senderId: string, minute: number) =>
  message({ id, conversationId: 'c-a', senderId, content: `Hola ${id}`, originalLanguage: 'es', translations: [], createdAt: new Date(AT + minute * 60_000) });
const MESSAGES = [row('a-1', 'u-ana', 1), row('a-2', 'u-ana', 2), row('b-1', 'u-bob', 3), row('b-2', 'u-bob', 4)];
const CONVERSATION = { id: 'c-a', type: 'group', encryptionMode: null } as unknown as Conversation;

const requestOf = (id: string, second: number, over: Partial<TranslationRequest> = {}): TranslationRequest => ({
  target: { kind: 'message', id }, sourceLanguage: 'es', targetLanguage: 'fr', contentVersion: 'v1', engine: 'meeshy',
  stages: [{ kind: 'text', state: 'running' }], state: 'running', failure: null,
  requestedAt: new Date(AT + 3_600_000).toISOString(), updatedAt: new Date(AT + 3_600_000 + second * 1000).toISOString(), ...over,
});

describe('les suites d’un fil et les demandes', () => {
  const open = async () => {
    let placed: readonly PlacedMessage[] = [];
    function Thread() {
      const { translationOf } = useThreadTranslation({ conversationId: 'c-a', conversation: CONVERSATION, messages: MESSAGES, viewerId: 'u-me', hasAccount: true, probe: async () => 'unavailable' });
      placed = useThreadStickerDuos({ messages: MESSAGES, translationOf, interfaceLanguage: 'fr', readerLanguage: 'fr', viewerId: 'u-me' }).placed;
      return null;
    }
    await mounter.mount(
      <QueryClientProvider client={new QueryClient()}>
        <Thread />
      </QueryClientProvider>,
    );
    return () => placed;
  };
  const receive = (request: TranslationRequest) => act(() => translationRequestStore.receive(request));

  test('une demande qui change d’état ne refait que les rangées de sa suite', async () => {
    const placed = await open();
    const before = placed();
    receive(requestOf('b-1', 0));
    expect(placed().map((after, index) => after === before[index])).toEqual([true, true, false, false]);
    expect(placed().map(({ flagAbout }) => flagAbout?.id)).toEqual([undefined, undefined, undefined, 'b-1']);
  });

  test('une mesure qui avance ne refait aucune suite, même quand deux demandes courent', async () => {
    const placed = await open();
    receive(requestOf('a-1', 0));
    receive(requestOf('b-1', 1));
    const before = placed();
    receive(requestOf('a-1', 2, { stages: [{ kind: 'text', state: 'running', progress: 0.4 }] }));
    expect(placed()).toBe(before);
  });
});
