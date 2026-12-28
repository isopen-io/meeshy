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
          conversations: [conversation('a'), conversation('b', { currentUserRole: 'member' }), conversation('c', { communityId: 'c9', memberCount: 12 }), conversation('d', { communityId: 'c1' })],
          pagination: { limit: 30, offset: 0, total: 4, hasMore: more },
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
  const catchUp = () => void queryClient.refetchQueries({ queryKey: CONVERSATIONS_QUERY_KEY, exact: true });
  return { sent, events, rows, release: () => release(), catchUp };
}

const offered = () => [...document.querySelectorAll<HTMLElement>('[data-community-add-conversation-candidate]')].map((row) => row.getAttribute('data-community-add-conversation-candidate'));

describe('CommunityAddConversationSheet', () => {
  test('propose les conversations que le lecteur administre, hors celles déjà dans cette communauté', async () => {
    await mountSheet({ answer: { ok: true, data: null } });
    expect(document.body.textContent).toContain('Ajouter une conversation');
    expect(offered()).toEqual(['a', 'c']);
  });

  test('chaque ligne dit son nombre de membres, et celle d’une autre communauté le dit en ambre', async () => {
    await mountSheet({ answer: { ok: true, data: null } });
    const row = (id: string) => document.querySelector<HTMLElement>(`[data-community-add-conversation-candidate="${id}"]`);
    expect(row('a')?.querySelector('[data-community-add-conversation-members]')?.textContent).toBe('3');
    expect(row('a')?.querySelector('[data-community-add-conversation-elsewhere]')).toBeNull();
    const elsewhere = row('c')?.querySelector<HTMLElement>('[data-community-add-conversation-elsewhere]');
    expect(elsewhere?.textContent).toBe('Autre communauté');
    expect(elsewhere?.style.color).toBe('var(--color-warning)');
    expect(row('c')?.querySelector('[data-community-add-conversation-members]')?.textContent).toBe('12');
  });

  test('déplacer depuis une autre communauté se confirme d’abord, puis part', async () => {
    const { sent, events, rows, release } = await mountSheet({ answer: { ok: true, data: null } });
    await mounter.click(document.querySelector<HTMLElement>('[data-community-add-conversation-candidate="c"]'));
    const dialog = document.querySelector<HTMLElement>('[data-confirm-dialog="community-conversation-move"]');
    expect(dialog?.textContent).toContain('Déplacer cette conversation ?');
    expect(sent.filter((request) => request.method !== 'GET')).toHaveLength(0);
    expect(events).toEqual([]);
    await mounter.click(dialog?.querySelector<HTMLElement>('[data-confirm="confirm"]') ?? null);
    expect(events).toEqual(['fermée']);
    expect(rows()).toEqual(['c']);
    expect(sent.find((request) => request.method !== 'GET')?.path).toBe('/api/v1/communities/c1/conversations/c');
    release();
    await mounter.settle();
    expect(events).toEqual(['fermée', 'Conversation ajoutée.']);
  });

  test('renoncer au déplacement ne fait rien partir', async () => {
    const { sent, events } = await mountSheet({ answer: { ok: true, data: null } });
    await mounter.click(document.querySelector<HTMLElement>('[data-community-add-conversation-candidate="c"]'));
    await mounter.click(document.querySelector<HTMLElement>('[data-confirm-dialog="community-conversation-move"] [data-confirm="cancel"]'));
    await mounter.settle();
    expect(sent.filter((request) => request.method !== 'GET')).toHaveLength(0);
    expect(events).toEqual([]);
  });

  test('le déplacement refusé (non administrateur de la source) se dit, et la ligne repart', async () => {
    const { events, rows, release } = await mountSheet({ answer: { ok: false, status: 403, error: 'non' } });
    await mounter.click(document.querySelector<HTMLElement>('[data-community-add-conversation-candidate="c"]'));
    await mounter.click(document.querySelector<HTMLElement>('[data-confirm-dialog="community-conversation-move"] [data-confirm="confirm"]'));
    release();
    await mounter.settle();
    expect(events).toEqual(['fermée', 'erreur : Vous ne pouvez pas ajouter cette conversation.']);
    expect(rows()).toEqual([]);
  });

  test('un salon trop peuplé pour un seul geste se dit avec le plafond servi, sans proposer de réessayer (#22208)', async () => {
    const { events, rows, release } = await mountSheet({ answer: { ok: false, status: 409, error: 'x', code: 'COMMUNITY_ADDITION_TOO_MANY_ENTRANTS', limit: 1200 } });
    await mounter.click(document.querySelector<HTMLElement>('[data-community-add-conversation-candidate="a"]'));
    release();
    await mounter.settle();
    expect(events).toEqual(['fermée', `erreur : Au plus ${new Intl.NumberFormat('fr').format(1200)} personnes peuvent entrer d’un coup dans une communauté.`]);
    expect(events.join(' ')).not.toContain('Réessayez');
    expect(rows()).toEqual([]);
  });

  test('le budget d’ajouts épuisé se dit pour lui-même, pas comme une panne (#22208)', async () => {
    const { events, release } = await mountSheet({ answer: { ok: false, status: 429, error: 'x', code: 'COMMUNITY_ADDITION_BUDGET_EXCEEDED' } });
    await mounter.click(document.querySelector<HTMLElement>('[data-community-add-conversation-candidate="a"]'));
    release();
    await mounter.settle();
    expect(events).toEqual(['fermée', 'erreur : Trop d’ajouts pour l’instant. Réessayez plus tard.']);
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
    expect(retry?.closest('[role="alert"]')?.querySelector('p')?.textContent).toBe('Vos conversations n’ont pas pu être chargées.');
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

  test('chercher plus loin pendant que la liste se relit ne perd pas ce qu’elle allait dire : elle se relit après (#26643)', async () => {
    const nothing: ApiResult<unknown> = { ok: true, data: [], pagination: { limit: 30, offset: 0, total: 0, hasMore: false } };
    const { sent, catchUp } = await mountSheet({
      answer: { ok: true, data: null },
      more: true,
      read: (request) => (request.path.includes('before=') ? Promise.resolve(nothing) : new Promise(() => undefined)),
    });
    catchUp();
    await mounter.settle();
    mounter.type(document, 'input[type="search"]', 'zeta');
    await mounter.settle();
    await mounter.settle();
    expect(sent.map((request) => (request.path.includes('before=') ? 'page 2' : 'page 1'))).toEqual(['page 1', 'page 2', 'page 1']);
  });
});
