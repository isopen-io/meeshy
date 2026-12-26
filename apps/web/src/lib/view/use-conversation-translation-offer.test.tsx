import { act } from 'react';
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { message, minutesAgo } from '@/lib/api/fixtures-base';
import type { ConversationOfferReader, ConversationOfferSettings } from '@/lib/translation/conversation-offer-port';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useConversationTranslationOffer } from './use-conversation-translation-offer';

/** L'offre n'apprend les réglages que lorsqu'ils changent : un fil se redessine à chaque message et à chaque frappe (#26427). */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await import('@/lib/translation/conversation-offer-live');
});
afterEach(() => mounter.unmountAll());
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

test('un nouveau rendu ne redit pas les réglages ; un réglage changé se dit une fois', async () => {
  const messages = [message({ id: 'a-1', conversationId: 'c-o', senderId: 'u-ana', content: 'Hola', originalLanguage: 'es', translations: [], createdAt: minutesAgo(1) })];
  const shown = {} as { current: ReturnType<typeof useConversationTranslationOffer> };
  function Thread({ settings }: { readonly settings: ConversationOfferSettings }) {
    const reader: ConversationOfferReader = { conversationId: 'c-o', viewerId: 'u-moi', hasAccount: true, messages, encryptionMode: null, deviceTranslates: false, isOnline: true, ...settings };
    shown.current = useConversationTranslationOffer(reader);
    return null;
  }
  const host = await mounter.mount(<Thread settings={{ conversationDisplay: 'inherit', accountDisplay: 'original' }} />);
  await act(async () => {
    shown.current.noteTranslated('a-1');
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

  const told: ConversationOfferSettings[] = [];
  const offer = shown.current.offer;
  if (offer === undefined) throw new Error('l’offre devait être chargée');
  Object.assign(offer, { settingsChanged: ({ conversationDisplay, accountDisplay }: ConversationOfferSettings) => void told.push({ conversationDisplay, accountDisplay }) });

  await mounter.rerender(host, <Thread settings={{ conversationDisplay: 'inherit', accountDisplay: 'original' }} />);
  expect(told).toEqual([]);
  await mounter.rerender(host, <Thread settings={{ conversationDisplay: 'translated', accountDisplay: 'original' }} />);
  expect(told).toEqual([{ conversationDisplay: 'translated', accountDisplay: 'original' }]);
});
