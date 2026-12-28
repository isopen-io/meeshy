import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';
import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';
import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';
import { identityVersion, reducedToIdentityRef } from '@meeshy/shared/utils/person-identity';

import type { IdentityRefPort } from '@/lib/people/identity-ref-read';
import { knownPeople } from '@/lib/people/known-people-instance';
import { createKnownPeopleStore } from '@/lib/people/known-people-store';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';

import { httpTransport } from './client';
import { CONVERSATIONS_QUERY_KEY, conversationsInfiniteOptions, loadConversationsPage, loadNextConversations, refreshConversations, requestFullConversationRead } from './conversations';
import { DELTA_WATERMARK_LAG_MS, loadConversationsDelta } from './conversations-delta';
import type { ConversationsInfiniteData } from './conversations-pages';
import { createHttpTransport } from './http';
import { createIdentityResolver, loadPersonIdentities } from './person-identities';
import { preferenceEntryOf } from './preferences';

/**
 * #26643 — `list-delta` et `identity-ref` sont DEUX capacités. Tues ensemble,
 * une page relue entière arrivait sans `updatedAt` : le filigrane de la liste
 * disparaissait et chaque rafraîchissement la relisait page après page.
 *
 * `servingGateway` rend ce que rend `GET /conversations`, à travers le vrai
 * transport : `updatedAt` au seul client `list-delta`
 * (`list-delta-watermark.ts`), les personnes réduites au seul client
 * `identity-ref` (`list-identity-refs.ts`), par la même loi partagée. Une
 * passerelle `production` (celle du 2026-12-24, où un retour arrière ramène)
 * ignore `list-delta` et ne sert jamais `updatedAt` ; elle sert déjà
 * `?updatedSince=`, mais son delta tait une préférence changée et déclare partie
 * une conversation où l'on siège encore après une ancienne participation close
 * (`departed`). Une page se borne à `limit` et reprend après `before` ; un delta
 * sert ce dont l'horloge a bougé.
 */
const ADA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const VOYAGE = 'cccccccccccccccccccccc01';
const FAMILLE = 'cccccccccccccccccccccc02';
const OLDER = '2026-12-20T09:00:00.000Z';
const LATEST = '2026-12-20T10:00:00.000Z';

const named = { id: ADA, username: 'ada', displayName: 'Ada', avatar: null };
const ada = { ...named, identityVersion: identityVersion(named) };

const wholeRow = (id: string, updatedAt: string, title: string) => ({
  id,
  identifier: `conv-${id.slice(-3)}`,
  type: 'group',
  title,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt,
  lastMessageAt: updatedAt,
  unreadCount: 0,
  userPreferences: [{ isPinned: false, version: 1 }],
  memberCount: 2,
  participants: [{ id: `${id}-ada`, userId: ADA, type: 'user', role: 'member', displayName: 'Ada', avatar: null, user: ada }],
  lastMessage: { id: `${id}-m`, content: 'Hello', originalLanguage: 'en', createdAt: updatedAt, sender: { ...ada, id: `${id}-ada`, userId: ADA, type: 'user' } },
});

type Row = ReturnType<typeof wholeRow>;

function reducedRow(row: Row): unknown {
  const participants = row.participants.map(({ displayName: _name, avatar: _avatar, user, ...rest }) => ({ ...rest, user: reducedToIdentityRef(user) }));
  return { ...row, participants, lastMessage: { ...row.lastMessage, sender: reducedToIdentityRef(row.lastMessage.sender) } };
}

const pinned = (row: Row): Row => ({ ...row, userPreferences: [{ isPinned: true, version: 2 }] });

type World = { rows: readonly Row[]; version: 'dev' | 'production'; identities: 'served' | 'refused'; departed: readonly string[]; down?: 'silent' | 'failing' };

type ListRead = { readonly kind: 'page' | 'delta'; readonly since: string | null; readonly listDelta: boolean; readonly identityRef: boolean };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function servingGateway(over: Partial<World> = {}) {
  const world: World = { rows: [wholeRow(VOYAGE, LATEST, 'Voyage'), wholeRow(FAMILLE, OLDER, 'Famille')], version: 'dev', identities: 'served', departed: [], ...over };
  const reads: ListRead[] = [];

  const list = (url: URL, capabilities: readonly string[]): Response => {
    const since = url.searchParams.get('updatedSince');
    const listDelta = capabilities.includes('list-delta');
    const identityRef = capabilities.includes('identity-ref');
    reads.push({ kind: since === null ? 'page' : 'delta', since, listDelta, identityRef });
    const limit = Number(url.searchParams.get('limit'));
    const from = world.rows.findIndex((row) => row.id === url.searchParams.get('before')) + 1;
    const asked = since === null ? world.rows.slice(from, from + limit) : world.rows.filter((row) => row.updatedAt > since);
    const hasMore = since === null && from + limit < world.rows.length;
    const data = asked
      .map((row) => (identityRef ? (reducedRow(row) as Row) : row))
      .map(({ updatedAt, ...row }) => (listDelta && world.version === 'dev' ? { ...row, updatedAt } : row));
    return json({
      success: true,
      data,
      pagination: { limit, offset: 0, total: data.length, hasMore },
      cursorPagination: { limit, hasMore, nextCursor: hasMore ? (asked.at(-1)?.id ?? null) : null },
      ...(since === null ? {} : { meta: { deletedConversationIds: world.departed, deletedConversationIdsTruncated: false } }),
    });
  };

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    if (url.pathname === conversationsEndpoints.root) {
      const answer = list(url, (new Headers(init?.headers).get('X-Meeshy-Capabilities') ?? '').split(','));
      if (world.down === 'silent') return new Promise<Response>(() => undefined);
      return world.down === 'failing' ? json({ success: false, error: 'Erreur interne' }, 500) : answer;
    }
    if (url.pathname !== usersEndpoints.identities) return json({ success: false, error: `non prévu : ${url.pathname}` }, 404);
    return world.identities === 'served'
      ? json({ success: true, data: { people: [ada] } })
      : json({ success: false, error: 'Budget épuisé', code: 'IDENTITY_LOOKUP_BUDGET_EXCEEDED' }, 429);
  }) as typeof fetch;

  return { world, reads, transport: createHttpTransport({ base: '', fetchImpl }) };
}

type Gateway = ReturnType<typeof servingGateway>;

function portOn({ transport }: Gateway, enabled = true): IdentityRefPort {
  const store = createKnownPeopleStore();
  return { enabled, store, resolver: createIdentityResolver({ store, load: (ids) => loadPersonIdentities(transport, ids) }) };
}

const announced = (gateway: Gateway) => gateway.reads.map(({ kind, listDelta, identityRef }) => ({ kind, listDelta, identityRef }));

describe('chaque lecture de la liste annonce list-delta, seule identity-ref se retient (#26643)', () => {
  test('la lecture réduite annonce les deux', async () => {
    const gateway = servingGateway();
    await loadConversationsPage({ source: 'gateway', transport: gateway.transport, identityRefs: portOn(gateway) });
    expect(announced(gateway)).toEqual([{ kind: 'page', listDelta: true, identityRef: true }]);
  });

  test('la page relue entière, faute d’identités, garde list-delta', async () => {
    const gateway = servingGateway({ identities: 'refused' });
    await loadConversationsPage({ source: 'gateway', transport: gateway.transport, identityRefs: portOn(gateway) });
    expect(announced(gateway)).toEqual([
      { kind: 'page', listDelta: true, identityRef: true },
      { kind: 'page', listDelta: true, identityRef: false },
    ]);
  });

  test('le drapeau identity-ref coupé ne coupe que lui', async () => {
    const gateway = servingGateway();
    await loadConversationsPage({ source: 'gateway', transport: gateway.transport, identityRefs: portOn(gateway, false) });
    expect(announced(gateway)).toEqual([{ kind: 'page', listDelta: true, identityRef: false }]);
  });

  test('sans port, la liste part avec list-delta', async () => {
    const gateway = servingGateway();
    await loadConversationsPage({ source: 'gateway', transport: gateway.transport });
    expect(announced(gateway)).toEqual([{ kind: 'page', listDelta: true, identityRef: false }]);
  });

  test('le delta suit la même loi, sa relecture de repli comprise', async () => {
    const gateway = servingGateway({ identities: 'refused' });
    await loadConversationsDelta({ transport: gateway.transport, since: OLDER, identityRefs: portOn(gateway) });
    expect(announced(gateway)).toEqual([
      { kind: 'delta', listDelta: true, identityRef: true },
      { kind: 'delta', listDelta: true, identityRef: false },
    ]);
  });
});

describe('la liste de la session lit sous le port de l’application (#23274, #26643)', () => {
  let restore: RendreGlobal = () => undefined;
  afterEach(() => {
    restore();
    knownPeople.clear();
  });

  test('sans port posé par l’appelant, elle annonce les deux capacités et rend ses noms aux personnes réduites', async () => {
    const gateway = servingGateway();
    restore = stubGlobal(httpTransport, 'request', gateway.transport.request);

    const page = await loadConversationsPage({ source: 'gateway', transport: httpTransport });

    expect(announced(gateway)).toEqual([{ kind: 'page', listDelta: true, identityRef: true }]);
    expect(page.ok && page.data.conversations.map((row) => row.lastMessage?.sender?.displayName)).toEqual(['Ada', 'Ada']);
  });
});

async function openedList(gateway: Gateway, identityRefs: IdentityRefPort | undefined, pages = 1) {
  const deps = { source: 'gateway' as const, transport: gateway.transport, ...(identityRefs === undefined ? {} : { identityRefs }) };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await queryClient.fetchInfiniteQuery({ ...conversationsInfiniteOptions(deps), pages });
  gateway.reads.length = 0;
  const rows = () => queryClient.getQueryData<ConversationsInfiniteData>(CONVERSATIONS_QUERY_KEY)?.pages.flatMap((page) => page.conversations) ?? [];
  const catchUp = () => queryClient.refetchQueries({ queryKey: CONVERSATIONS_QUERY_KEY, exact: true });
  return {
    pullToRefresh: () => refreshConversations(queryClient, deps),
    scrollToNextPage: () => loadNextConversations(queryClient, new InfiniteQueryObserver(queryClient, conversationsInfiniteOptions(deps))),
    catchUp,
    rereadWhole: () => {
      requestFullConversationRead(queryClient);
      return catchUp();
    },
    titles: () => rows().map((row) => row.title),
    names: () => rows().map((row) => row.lastMessage?.sender?.displayName),
    unread: () => rows().map((row) => row.unreadCount),
    pinned: () => rows().map((row) => preferenceEntryOf(row)?.['isPinned']),
    clocks: () => rows().map((row) => String(row.updatedAt)),
  };
}

const minutesFrom = (iso: string, minutes: number) => new Date(Date.parse(iso) + minutes * 60_000).toISOString();

/** Trente-cinq conversations, donc deux pages, de la plus récemment active à la plus ancienne. */
const twoPages = (): readonly Row[] =>
  Array.from({ length: 35 }, (_, index) => wholeRow(index.toString(16).padStart(24, 'c'), minutesFrom(LATEST, -index), `Conversation ${index + 1}`));

const bounded = (iso: string) => new Date(Date.parse(iso) - DELTA_WATERMARK_LAG_MS).toISOString();
const kinds = (gateway: Gateway) => gateway.reads.map((read) => read.kind);

describe('le delta survit à une page servie sans personnes réduites (#26643)', () => {
  test('identités refusées : la page relue entière porte ses horloges, le rattrapage suivant est UN delta', async () => {
    const gateway = servingGateway({ identities: 'refused' });
    const list = await openedList(gateway, portOn(gateway));
    expect(list.names()).toEqual(['Ada', 'Ada']);

    await list.catchUp();

    expect(gateway.reads.map(({ kind, since }) => ({ kind, since }))).toEqual([{ kind: 'delta', since: bounded(LATEST) }]);
    expect(list.titles()).toEqual(['Voyage', 'Famille']);
  });

  for (const [reading, enabled] of [['sous identity-ref', true], ['drapeau identity-ref coupé', false]] as const) {
    test(`${reading} : un message manqué en page 1 revient au rattrapage, même si la page 2 chargée ensuite porte un changement plus récent`, async () => {
      const gateway = servingGateway({ rows: twoPages() });
      const list = await openedList(gateway, portOn(gateway, enabled));

      gateway.world.rows = gateway.world.rows.map((row, index) => {
        if (index === 0) return { ...wholeRow(row.id, minutesFrom(LATEST, 4), 'Message de 10 h 04'), unreadCount: 3 };
        return index === 34 ? { ...row, title: 'Renommée à 10 h 05', updatedAt: minutesFrom(LATEST, 5) } : row;
      });
      await list.scrollToNextPage();
      expect(list.titles()).toHaveLength(35);
      expect(list.titles()[34]).toBe('Renommée à 10 h 05');
      await list.catchUp();

      expect(gateway.reads.map(({ kind, since }) => ({ kind, since }))).toEqual([
        { kind: 'page', since: null },
        { kind: 'delta', since: bounded(LATEST) },
      ]);
      expect(list.titles()).toHaveLength(35);
      expect([list.titles()[0], list.unread()[0]]).toEqual(['Message de 10 h 04', 3]);
    });
  }

  for (const [interrupted, down] of [['encore en vol', 'silent'], ['qui vient d’échouer', 'failing']] as const) {
    test(`un rattrapage ${interrupted} n’est pas perdu quand je fais défiler : il repart après la page, le message manqué est là`, async () => {
      const gateway = servingGateway({ rows: twoPages() });
      const list = await openedList(gateway, portOn(gateway));
      gateway.world.rows = gateway.world.rows.map((row, index) => (index === 0 ? wholeRow(row.id, minutesFrom(LATEST, 4), 'Message manqué') : row));

      gateway.world.down = down;
      const caughtUp = list.catchUp();
      while (gateway.reads.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
      if (down === 'failing') await caughtUp;
      delete gateway.world.down;
      await list.scrollToNextPage();

      expect(list.titles()).toHaveLength(35);
      expect(list.titles()[0]).toBe('Message manqué');
      expect(kinds(gateway)).toEqual(['delta', 'page', 'delta']);
    });
  }

  test('la page suivante d’une liste au repos ne relit rien d’autre', async () => {
    const gateway = servingGateway({ rows: twoPages() });
    const list = await openedList(gateway, portOn(gateway));
    await list.scrollToNextPage();
    expect(list.titles()).toHaveLength(35);
    expect(kinds(gateway)).toEqual(['page']);
  });

  test('drapeau identity-ref coupé : le rattrapage reste un delta', async () => {
    const gateway = servingGateway();
    const list = await openedList(gateway, portOn(gateway, false));

    await list.catchUp();

    expect(kinds(gateway)).toEqual(['delta']);
  });

  test('sans port : le rattrapage reste un delta', async () => {
    const gateway = servingGateway();
    const list = await openedList(gateway, undefined);

    await list.catchUp();

    expect(kinds(gateway)).toEqual(['delta']);
  });
});

describe('contre une passerelle qui ne sert pas updatedAt (#9223, #9638)', () => {
  test('production du 2026-12-24 : la liste se relit entière, avec ses noms, et jamais par un delta sans borne', async () => {
    const gateway = servingGateway({ version: 'production' });
    const list = await openedList(gateway, portOn(gateway));

    gateway.world.rows = [wholeRow(VOYAGE, '2026-12-20T11:00:00.000Z', 'Voyage à Lomé'), wholeRow(FAMILLE, OLDER, 'Famille')];
    await list.catchUp();

    expect(kinds(gateway)).toEqual(['page']);
    expect(list.titles()).toEqual(['Voyage à Lomé', 'Famille']);
    expect(list.names()).toEqual(['Ada', 'Ada']);
  });

  test('revenue en arrière, elle ne laisse pas le delta allumé : une épingle posée ailleurs se voit, une conversation où l’on siège reste', async () => {
    const gateway = servingGateway();
    const list = await openedList(gateway, portOn(gateway));
    gateway.world.version = 'production';
    await list.pullToRefresh();
    gateway.reads.length = 0;

    gateway.world.departed = [FAMILLE];
    gateway.world.rows = [wholeRow(VOYAGE, LATEST, 'Voyage'), pinned(wholeRow(FAMILLE, OLDER, 'Famille'))];
    await list.catchUp();

    expect(kinds(gateway)).toEqual(['page']);
    expect(list.titles()).toEqual(['Voyage', 'Famille']);
    expect(list.pinned()).toEqual([false, true]);
  });

  test('revenue en arrière avant toute relecture entière, son delta sans horloges ne clôt pas le rattrapage', async () => {
    const gateway = servingGateway();
    const list = await openedList(gateway, portOn(gateway));

    gateway.world.version = 'production';
    gateway.world.departed = [FAMILLE];
    gateway.world.rows = [wholeRow(VOYAGE, minutesFrom(LATEST, 60), 'Voyage à Lomé'), pinned(wholeRow(FAMILLE, OLDER, 'Famille'))];
    await list.catchUp();
    expect(kinds(gateway)).toEqual(['delta', 'page']);
    expect(list.titles()).toEqual(['Voyage à Lomé', 'Famille']);
    expect(list.pinned()).toEqual([false, true]);

    gateway.reads.length = 0;
    await list.catchUp();
    expect(kinds(gateway)).toEqual(['page']);
  });

  test('deux pages relues entières chez elle se relisent entières au rattrapage suivant', async () => {
    const gateway = servingGateway({ rows: twoPages() });
    const list = await openedList(gateway, portOn(gateway), 2);

    gateway.world.version = 'production';
    await list.rereadWhole();
    await list.catchUp();

    expect(kinds(gateway)).toEqual(['page', 'page', 'page', 'page']);
    expect(list.titles()).toHaveLength(35);
  });

  test('une horloge servie remplace toujours celle du cache', async () => {
    const gateway = servingGateway();
    const list = await openedList(gateway, portOn(gateway));

    gateway.world.rows = [wholeRow(VOYAGE, '2026-12-20T11:00:00.000Z', 'Voyage'), wholeRow(FAMILLE, OLDER, 'Famille')];
    await list.catchUp();

    expect(list.clocks()).toEqual(['2026-12-20T11:00:00.000Z', OLDER]);
  });
});
