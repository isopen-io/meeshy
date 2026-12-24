import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from '@/lib/api/conversations';
import type { HttpRequest, HttpTransport } from '@/lib/api/http';
import type { Conversation } from '@/lib/api/types';
import { conversationStore } from '@/lib/conversation-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadConversationManageCatalog } from '@/lib/i18n-conversation-manage-catalog';
import { useConversationTranslationDisplay } from '@/lib/view/use-conversation-display-languages';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationOptionsSection } from './conversation-options-section';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadConversationManageCatalog('fr')]);
});
const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  conversationStore.setState({ overrides: {} });
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

async function mount(preferences: Record<string, unknown>, status = 200) {
  const sent: HttpRequest[] = [];
  const transport = (async (request: HttpRequest) => {
    sent.push(request);
    return status === 200 ? { ok: true, status: 200, data: request.body } : { ok: false, status, error: 'refus' };
  }) as unknown as HttpTransport;
  const deps: ConversationsDeps = { source: 'gateway', transport };
  const conversation = { id: 'c-1', type: 'group', title: 'Équipe', userPreferences: [preferences] } as unknown as Conversation;
  let shown: unknown;
  function Thread() {
    shown = useConversationTranslationDisplay(conversation);
    return null;
  }
  const host = await mounter.mount(
    <QueryClientProvider client={new QueryClient()}>
      <ConversationOptionsSection conversation={conversation} viewerId="u-me" deps={deps} language="fr" />
      <Thread />
    </QueryClientProvider>,
  );
  const choice = (value: string) => host.querySelector<HTMLInputElement>(`[data-conversation-translation-display] input[value="${value}"]`);
  return { choice, sent, shown: () => shown, checked: () => host.querySelector<HTMLInputElement>('[data-conversation-translation-display] input:checked')?.value };
}

describe('« Traduction » d’une conversation (#26314)', () => {
  test('sans choix, elle suit le réglage général ; une valeur inconnue se lit « original »', async () => {
    expect((await mount({})).checked()).toBe('inherit');
    expect((await mount({ translationDisplay: 'later' })).checked()).toBe('original');
  });

  test('le choix s’applique au fil tout de suite et part seul au serveur', async () => {
    const { choice, sent, shown } = await mount({ isPinned: true });
    act(() => choice('translated')?.click());
    expect(shown()).toBe('translated');
    await mounter.settleUntil(() => sent.length > 0, 'l’écriture au serveur');
    expect(sent.map((request) => request.body)).toEqual([{ translationDisplay: 'translated' }]);
  });

  test('refusé par le serveur, le choix est défait', async () => {
    const { choice, shown } = await mount({ translationDisplay: 'original' }, 403);
    act(() => choice('translated')?.click());
    await mounter.settleUntil(() => shown() !== 'translated', 'le refus du serveur');
    expect(shown()).toBe('original');
  });
});
