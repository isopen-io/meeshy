import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient, type InfiniteData } from '@tanstack/react-query';

import { communityConversationsQueryKey, type CommunityConversationPage, type CommunitySummary } from '@/lib/api/communities';
import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import type { ConversationsInfiniteData } from '@/lib/api/conversations-pages';
import { conversationDefaults } from '@/lib/api/fixtures-base';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import type { Conversation } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import CommunityAddConversationSheet from './community-add-conversation';

/**
 * LA FEUILLE « AJOUTER UNE CONVERSATION » (#21932) — miroir `AddChannelSheet`
 * d'iOS : les conversations que le lecteur administre, depuis le cache de la
 * liste ; toucher l'une la rattache, la feuille se ferme au geste et le bilan
 * se dit chez l'hôte quand la passerelle a répondu.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadCommunityMembershipCatalog('fr');
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const community: CommunitySummary = {
  id: 'c1',
  identifier: 'mshy_c1',
  name: 'Club',
  description: null,
  avatar: null,
  banner: null,
  isPrivate: false,
  createdBy: 'u-owner',
  memberCount: 4,
  conversationCount: 0,
  viewerRole: 'admin',
};

const conversation = (id: string, overrides: Partial<Conversation> = {}): Conversation => ({
  ...conversationDefaults,
  id,
  title: `Salon ${id}`,
  type: 'group',
  memberCount: 3,
  participants: [],
  currentUserRole: 'admin',
  ...overrides,
});

type SheetSetup = {
  readonly online?: boolean;
  readonly answer: ApiResult<unknown>;
  readonly listed?: boolean;
  readonly more?: boolean;
  readonly read?: (request: HttpRequest) => Promise<ApiResult<unknown>>;
};

async function mountSheet({ online = true, answer, listed = true, more = false, read }: SheetSetup) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  if (listed)
    queryClient.setQueryData<ConversationsInfiniteData>(CONVERSATIONS_QUERY_KEY, {
      pages: [
        {
          conversations: [conversation('a'), conversation('b', { currentUserRole: 'member' }), conversation('c', { communityId: 'c9' })],
          pagination: { limit: 30, offset: 0, total: 3, hasMore: more },
          cursorPagination: { limit: 30, hasMore: more, nextCursor: more ? 'cursor-2' : null },
        },
      ],
      pageParams: [undefined],
    });
  queryClient.setQueryData<InfiniteData<CommunityConversationPage, number>>(communityConversationsQueryKey('c1'), { pages: [{ conversations: [], nextOffset: null }], pageParams: [0] });
  const sent: HttpRequest[] = [];
  let release: () => void = () => undefined;
  const transport = {
    request: (request: HttpRequest) => {
      sent.push(request);
      if (request.method === 'GET') return read === undefined ? new Promise<ApiResult<unknown>>(() => undefined) : read(request);
      return new Promise<ApiResult<unknown>>((resolve) => (release = () => resolve(answer)));
    },
  } as unknown as HttpTransport;
  const deps = { source: 'gateway' as const, transport, queryClient, isOnline: () => online };
  const events: string[] = [];
  await mounter.mount(
    <CommunityAddConversationSheet
      community={community}
      deps={deps}
      language="fr"
      onClose={() => events.push('fermée')}
      onDone={(status, tone) => events.push(tone === 'error' ? `erreur : ${status}` : status)}
    />,
  );
  await mounter.settle();
  const rows = () => queryClient.getQueryData<InfiniteData<CommunityConversationPage, number>>(communityConversationsQueryKey('c1'))?.pages[0]?.conversations.map((row) => row.id) ?? [];
  return { sent, events, rows, release: () => release() };
}

const offered = () => [...document.querySelectorAll<HTMLElement>('[data-community-add-conversation-candidate]')].map((row) => row.getAttribute('data-community-add-conversation-candidate'));

describe('CommunityAddConversationSheet', () => {
  test('propose seulement les conversations que le lecteur administre et qui n’ont pas de communauté', async () => {
    await mountSheet({ answer: { ok: true, data: null } });
    expect(document.body.textContent).toContain('Ajouter une conversation');
    expect(offered()).toEqual(['a']);
  });

  test('chaque conversation proposée est une cible d’au moins 44 px', async () => {
    await mountSheet({ answer: { ok: true, data: null } });
    const row = document.querySelector<HTMLElement>('[data-community-add-conversation-candidate="a"]');
    expect(Number.parseInt(row?.style.minHeight ?? '0', 10)).toBeGreaterThanOrEqual(44);
  });

  test('toucher une conversation : la feuille se ferme, la ligne entre aussitôt, le bilan suit la réponse', async () => {
    const { sent, events, rows, release } = await mountSheet({ answer: { ok: true, data: null } });
    await mounter.click(document.querySelector<HTMLElement>('[data-community-add-conversation-candidate="a"]'));
    expect(events).toEqual(['fermée']);
    expect(rows()).toEqual(['a']);
    expect(sent[0]?.path).toBe('/api/v1/communities/c1/conversations/a');
    release();
    await mounter.settle();
    expect(events).toEqual(['fermée', 'Conversation ajoutée.']);
  });

  test('un refus de la passerelle se dit, et la ligne repart', async () => {
    const { events, rows, release } = await mountSheet({ answer: { ok: false, status: 403, error: 'non' } });
    await mounter.click(document.querySelector<HTMLElement>('[data-community-add-conversation-candidate="a"]'));
    release();
    await mounter.settle();
    expect(events).toEqual(['fermée', 'erreur : Vous ne pouvez pas ajouter cette conversation.']);
    expect(rows()).toEqual([]);
  });

  test('la liste en vol : des lignes squelettes, jamais une feuille blanche', async () => {
    await mountSheet({ answer: { ok: true, data: null }, listed: false });
    expect(document.querySelectorAll('[data-community-add-conversation-skeleton]').length).toBe(3);
    expect(document.querySelector('[data-community-add-conversation-empty]')).toBeNull();
  });

  test('la liste en échec : une ligne qui se relance', async () => {
    const reads: HttpRequest[] = [];
    await mountSheet({
      answer: { ok: true, data: null },
      listed: false,
      read: async (request) => {
        reads.push(request);
        return { ok: false, status: 500, error: 'panne' };
      },
    });
    await mounter.settle();
    const retry = document.querySelector<HTMLElement>('[data-community-add-conversation-retry]');
    expect(retry?.textContent).toContain('Réessayer');
    const before = reads.length;
    await mounter.click(retry);
    expect(reads.length).toBeGreaterThan(before);
  });

  test('une recherche qui ne trouve rien dans la page chargée va chercher les suivantes', async () => {
    const { sent } = await mountSheet({ answer: { ok: true, data: null }, more: true });
    mounter.type(document, 'input[type="search"]', 'zeta');
    await mounter.settle();
    expect(sent.some((request) => request.method === 'GET' && request.path.includes('before=cursor-2'))).toBe(true);
  });
});
