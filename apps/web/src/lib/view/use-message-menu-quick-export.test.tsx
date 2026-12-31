import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';

import { conversationQueryKey } from '@/lib/api/conversations';
import { message, minutesAgo } from '@/lib/api/fixtures-base';
import { messagesQueryKey } from '@/lib/api/messages';
import { INITIAL_MESSAGE_CARD_FORMAT, MESSAGE_CARD_FORMAT_KEY } from '@/lib/export/message-card-format';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { menuConversation, menuViewer } from '@/test-support/menu-viewer';

import { useMessageMenu } from './use-message-menu';

const mounter = createActMounter();
beforeAll(async () => {
  await loadInterfaceCatalog('fr');
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
afterEach(() => {
  window.localStorage.removeItem(MESSAGE_CARD_FORMAT_KEY);
  mounter.unmountAll();
});
afterAll(() => releaseHappyDomIfRegistered());

const text = message({ id: 'm-1', conversationId: 'c-a', senderId: 'u-other', content: 'Rendez-vous à 8 h', originalLanguage: 'fr', createdAt: minutesAgo(5), translations: [], attachments: [], isEncrypted: false, effectFlags: 0 });

async function offeredBy(format: string | null, savedInThread = false): Promise<readonly string[]> {
  const save = () => (format === null ? undefined : window.localStorage.setItem(MESSAGE_CARD_FORMAT_KEY, format));
  if (!savedInThread) save();
  const queryClient = new QueryClient();
  queryClient.setQueryData(messagesQueryKey('c-a'), { pages: [{ messages: [text], hasOlder: false, nextCursor: null }], pageParams: [undefined] });
  queryClient.setQueryData(conversationQueryKey('c-a'), { id: 'c-a', type: 'group', title: 'Famille', isMember: true, encryptionMode: null });
  let latest: ReturnType<typeof useMessageMenu> | undefined;
  function Harness() {
    latest = useMessageMenu({
      conversationId: 'c-a',
      messages: [text],
      readerLanguages: ['fr'],
      readerLocale: 'fr-FR',
      viewer: menuViewer(),
      conversation: menuConversation(),
      reply: { setReplyTarget: () => {}, setReplyToMedia: () => {} },
      announce: () => {},
      queryClient,
      transport: { request: async () => ({ ok: true, data: null as never }) },
    });
    return <div data-row="m-1" tabIndex={0} {...latest.longPress} />;
  }
  const host = await mounter.mount(
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>,
  );
  if (savedInThread) save();
  await act(async () => void host.querySelector('[data-row]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  return (latest?.menuData?.items ?? []).map(({ id }) => id);
}

describe('« Imager rapide » au menu d’un message n’existe qu’avec un format par défaut (#21836)', () => {
  test('un format enregistré avant d’ouvrir le fil l’offre dès le premier menu', async () => {
    expect(await offeredBy(JSON.stringify(INITIAL_MESSAGE_CARD_FORMAT))).toContain('exportQuick');
  });

  test('un format enregistré pendant que le fil est ouvert l’offre au menu suivant', async () => {
    expect(await offeredBy(JSON.stringify(INITIAL_MESSAGE_CARD_FORMAT), true)).toContain('exportQuick');
  });

  test('sans format, « Imager » reste seul', async () => {
    const offered = await offeredBy(null);
    expect(offered).toContain('export');
    expect(offered).not.toContain('exportQuick');
  });

  test('un format abîmé vaut absence de format', async () => {
    expect(await offeredBy('{"template":"inconnu"}')).not.toContain('exportQuick');
  });
});
