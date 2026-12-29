import { focusManager, InfiniteQueryObserver, onlineManager, QueryObserver, type QueryKey } from '@tanstack/react-query';
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { conversationStore } from '@/lib/conversation-store';
import type { SocketClient, SocketHandler } from '@/lib/net/socket';
import { createOutboxStore } from '@/lib/send/outbox-store';
import { pathOf, routedTransport } from '@/test-support/routed-transport';

import { lazyBlockedUsersQueryOptions } from './blocked-peers';
import { friendRequestsQueryOptions } from './friend-requests';
import { friendSuggestionsQueryOptions } from './friend-suggestions';
import { FRIENDS_CATCH_UP_ROOTS, FRIENDS_QUERY_PREFIX, FRIENDS_STALE_TIME } from './friends-keys';
import type { ApiResult, HttpRequest } from './http';
import { createAppQueryClient } from './query-client';
import { relationLinksQueryOptions, relationRaiseGateQueryOptions } from './relations';
import { createRealtimeConnection } from './socket';
import { createTypingStore } from './typing-store';

/**
 * **UNE RECONNEXION NE RELIT DE LA FAMILLE `['friends']` QUE CE QU'UN ÉVÉNEMENT A PU LUI FAIRE MANQUER** (#26647) —
 * les demandes et les cercles, que `friend-request:*` et `relation:level-raised` nourrissent, et les bloqués, que
 * `user:blocked-by-me` tient (#19366). Les suggestions (une fournée par jour) n'ont rien manqué : elles gardent leur
 * fenêtre de cinq minutes, comme sur iOS et Android, où aucune reconnexion ne les relit.
 *
 * Le banc est celui de l'application : son `QueryClient`, sa connexion, ses ports et ses décodeurs. On compte les `GET`.
 */
const T0 = Date.UTC(2026, 11, 28, 10, 0, 0);
const ME = '64f0c0ffee0000000000b001';
const LEA = '64f0c0ffee0000000000b002';
const PIA = '64f0c0ffee0000000000b003';

const person = (id: string, username: string) => ({ id, username, displayName: username, avatar: null });
const pending = { id: '64f0c0ffee0000000000f001', senderId: LEA, receiverId: ME, status: 'pending', message: null, createdAt: '2026-12-20T10:00:00.000Z', sender: person(LEA, 'lea'), receiver: person(ME, 'moi') };
const link = { userId: PIA, effectiveLevel: 'FRIEND', grantedByMe: 'FRIEND', since: '2026-10-01T00:00:00.000Z', progress: { activeWeeks: 3, needed: 4, missing: [] }, eligibleFor: null };
const selection = {
  day: '2026-12-28',
  dailyLimit: 6,
  refreshesAt: '2026-12-29T00:00:00.000Z',
  suggestions: [{ id: '64f0c0ffee0000000000b004', username: 'nora', displayName: 'Nora', avatarUrl: null, reasons: [{ kind: 'mutual-friends', count: 3 }] }],
};

const page = (data: unknown): ApiResult<unknown> =>
  ({ ok: true, data, pagination: { total: 1, offset: 0, limit: 100, hasMore: false, nextCursor: null } }) as ApiResult<unknown>;

/** Le nom de chaque lecture ; les reçues et les envoyées partent ensemble (#26653). */
const READS: readonly (readonly [name: string, matches: (request: HttpRequest) => boolean, answer: () => ApiResult<unknown>])[] = [
  ['demandes en attente', (request) => pathOf(request).endsWith('/directory/friend-requests') && request.path.includes('status=pending'), () => page([pending])],
  ['contacts', (request) => pathOf(request).endsWith('/directory/friend-requests') && request.path.includes('status=accepted'), () => page([])],
  ['cercles', (request) => pathOf(request).endsWith('/relations'), () => ({ ok: true, data: [link] })],
  ['montée de cercle', (request) => pathOf(request).endsWith(`/relations/${PIA}`), () => ({ ok: true, data: { ...link, canRaise: true, raiseBlockedUntil: null } })],
  ['suggestions', (request) => pathOf(request).endsWith('/directory/suggestions'), () => ({ ok: true, data: selection })],
  ['bloqués', (request) => pathOf(request).endsWith('/directory/blocks'), () => page([person('64f0c0ffee0000000000b005', 'max')])],
];

const FED = ['demandes en attente', 'contacts', 'cercles', 'montée de cercle'] as const;
const reads = (fed: number, blocked: number, suggestions: number): Record<string, number> => ({
  ...Object.fromEntries(FED.map((name) => [name, fed])),
  'bloqués': blocked,
  suggestions,
});

function fakeSocket() {
  const handlers = new Map<string, Set<SocketHandler>>();
  const state = { connected: false };
  const socket: SocketClient = {
    get connected() {
      return state.connected;
    },
    connect: () => undefined,
    disconnect: () => undefined,
    on: (event, handler) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler as SocketHandler)),
    off: (event, handler) => void handlers.get(event)?.delete(handler as SocketHandler),
    emit: () => undefined,
  };
  const fire = (event: string, payload?: unknown): void => [...(handlers.get(event) ?? [])].forEach((handler) => handler(payload));
  return { socket, state, fire };
}

const running: (() => void)[] = [];
afterEach(() => {
  running.splice(0).forEach((stop) => stop());
  setSystemTime();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});

/** L'app ouverte sur la vue Amis : demandes, contacts, cercles, suggestions et bloqués, tous à l'écran. */
async function openedFriends() {
  setSystemTime(new Date(T0));
  const memory = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
  const queryClient = createAppQueryClient({ storage: memory, buster: 'b' });
  queryClient.mount();
  const { transport, calls } = routedTransport(...READS.map(([, matches, answer]) => (request: HttpRequest) => (matches(request) ? answer() : undefined)));
  const deps = { source: 'gateway' as const, transport: Object.assign(transport, { identity: () => `u:${ME}` }) };
  const { socket, state, fire } = fakeSocket();
  const online: (() => void)[] = [];
  const connection = createRealtimeConnection(
    { token: 't', sessionToken: 's' },
    {
      base: '',
      socketFactory: () => socket,
      queryClient,
      typing: createTypingStore(),
      conversationStore,
      outbox: createOutboxStore(),
      viewerId: () => ME,
      onClearSession: () => undefined,
      scheduleTimeout: () => null,
      clearTimeoutFn: () => undefined,
      windowTarget: { addEventListener: (_type, listener) => void online.push(listener), removeEventListener: () => undefined },
    },
  );
  const stops = [
    ...(['received', 'sent', 'accepted'] as const).map((bucket) => new InfiniteQueryObserver(queryClient, friendRequestsQueryOptions(deps, bucket)).subscribe(() => undefined)),
    new InfiniteQueryObserver(queryClient, lazyBlockedUsersQueryOptions(deps)).subscribe(() => undefined),
    new QueryObserver(queryClient, friendSuggestionsQueryOptions(deps)).subscribe(() => undefined),
    new QueryObserver(queryClient, relationLinksQueryOptions(deps)).subscribe(() => undefined),
    new QueryObserver(queryClient, relationRaiseGateQueryOptions(deps, PIA)).subscribe(() => undefined),
  ];
  running.push(() => {
    connection.destroy();
    stops.forEach((stop) => stop());
    queryClient.unmount();
  });
  const settle = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 200 && queryClient.isFetching() > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  };
  await settle();
  const seen = { from: 0 };
  return {
    queryClient,
    /** Les lectures parties depuis le dernier relevé. */
    count: (): Record<string, number> => {
      const sent = calls().slice(seen.from);
      seen.from = calls().length;
      return Object.fromEntries(READS.map(([name, matches]) => [name, sent.filter(matches).length]));
    },
    authenticate: async () => {
      state.connected = true;
      fire(SERVER_EVENTS.AUTHENTICATED, { success: true });
      await settle();
    },
    drop: () => {
      state.connected = false;
      fire('disconnect');
    },
    fire: async (event: string, payload: unknown) => {
      fire(event, payload);
      await settle();
    },
    after: (ms: number) => void setSystemTime(new Date(Date.now() + ms)),
    focus: async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await settle();
    },
    comeOnline: async () => {
      onlineManager.setOnline(true);
      online.forEach((listener) => listener());
      await settle();
    },
  };
}

describe('la vue Amis après une coupure (#26647)', () => {
  test('la reconnexion relit les demandes, les cercles et les bloqués une fois, jamais les suggestions', async () => {
    const app = await openedFriends();
    expect(app.count()).toEqual(reads(1, 1, 1));
    await app.authenticate();
    app.count();

    app.drop();
    app.after(2_000);
    await app.authenticate();

    expect(app.count()).toEqual(reads(1, 1, 0));
  });

  test('la première connexion, juste après l’ouverture, ne redemande ni les suggestions ni les bloqués qui viennent d’être lus', async () => {
    const app = await openedFriends();
    app.count();

    await app.authenticate();

    expect(app.count()).toEqual(reads(1, 0, 0));
  });

  test('une connexion lente à s’établir relit les bloqués : un blocage fait ailleurs a pu passer avant elle', async () => {
    const app = await openedFriends();
    app.count();

    app.after(11_000);
    await app.authenticate();

    expect(app.count()).toEqual(reads(1, 1, 0));
  });

  test('une demande qui arrive en direct retire toujours la personne des suggestions', async () => {
    const app = await openedFriends();
    await app.authenticate();
    app.count();

    await app.fire(SERVER_EVENTS.FRIEND_REQUEST_NEW, { friendRequestId: pending.id, senderId: LEA, receiverId: ME });

    expect(app.count()).toEqual(reads(1, 1, 1));
  });
});

describe('la fenêtre ordinaire des suggestions (#26647)', () => {
  test('passées cinq minutes, le retour à l’écran les relit, et la reconnexion qui suit ne les double pas ; les bloqués se relisent avec elle', async () => {
    const app = await openedFriends();
    await app.authenticate();
    app.drop();
    app.after(FRIENDS_STALE_TIME + 1);
    app.count();

    await app.focus();
    await app.authenticate();

    expect(app.count()).toEqual(reads(1, 1, 1));
  });

  test('passées cinq minutes hors réseau, le retour du réseau les relit sans attendre une connexion qui ne revient pas ; les bloqués l’attendent', async () => {
    const app = await openedFriends();
    await app.authenticate();
    onlineManager.setOnline(false);
    app.drop();
    app.after(FRIENDS_STALE_TIME + 1);
    app.count();

    await app.comeOnline();

    expect(app.count()).toEqual(reads(0, 0, 1));
  });
});

/**
 * **CHAQUE CLÉ SOUS `['friends']` A SA RÉPONSE** — `socket-missed-catch-up.test.ts` exempte la racine, que le direct
 * périme entière et que la reconnexion ne relit qu'en partie : la réponse se donne donc ici, branche par branche.
 * Une branche neuve fait tomber ce cliquet ; la réparation est de décider si un événement la nourrit.
 */
describe('chaque branche de la famille `friends` est rattrapée, ou garde sa fenêtre avec sa raison', () => {
  const CAUGHT_UP: readonly string[] = ['requests', 'relations', 'blocked'];
  const KEEPS_ITS_WINDOW: ReadonlyMap<string, string> = new Map([
    ['suggestions', 'une fournée par jour ; la vue Amis et la bande retirent d’elles-mêmes qui est entré dans les demandes ou les cercles'],
  ]);

  const WEB_SRC = new URL('../../', import.meta.url);
  const productionTexts = (dir: URL): readonly string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      if (entry.isDirectory()) return productionTexts(new URL(`${entry.name}/`, dir));
      if (!/\.tsx?$/.test(entry.name) || entry.name.includes('.test.')) return [];
      return [readFileSync(new URL(entry.name, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')];
    });
  /**
   * Une clé s'écrit par la racine, dans une requête, ou en littéral déclaré `as const` — un tableau d'onglets qui commence par « friends » n'en est pas une.
   * Une branche qui ne s'écrit pas en littéral (une constante, un gabarit) sort telle qu'écrite : aucune décision ne la nomme, le cliquet tombe.
   */
  const BRANCH = /(?:\.\.\.FRIENDS_QUERY_PREFIX|queryKey:\s*\['friends')\s*,\s*([^,\]]+)|=>?\s*\['friends'\s*,\s*([^,\]]+)[^\]]*\]\s*as const/g;
  const branchesOf = (text: string): readonly string[] => [...text.matchAll(BRANCH)].map((found) => (found[1] ?? found[2] ?? '').trim().replace(/^'(.*)'$/, '$1'));
  const branches = (): readonly string[] => [...new Set(productionTexts(WEB_SRC).flatMap(branchesOf))].sort();

  test('le relevé voit une branche neuve, quelle que soit la façon de l’écrire', () => {
    expect(branchesOf("export const MUTED = [...FRIENDS_QUERY_PREFIX, 'muted'];")).toEqual(['muted']);
    expect(branchesOf("useQuery({ queryKey: ['friends', 'nearby', id], queryFn })")).toEqual(['nearby']);
    expect(branchesOf("const nearbyKey = (id: string) => ['friends', 'nearby', id] as const;")).toEqual(['nearby']);
    expect(branchesOf('const nearbyKey = [...FRIENDS_QUERY_PREFIX, NEARBY, id] as const;')).toEqual(['NEARBY']);
    expect(branchesOf("const TABS: readonly Tab[] = ['friends', 'close', 'blood'];")).toEqual([]);
  });

  test('aucune branche ne manque à la décision, et aucune décision ne nomme une branche disparue', () => {
    expect(branches()).toEqual([...CAUGHT_UP, ...KEEPS_ITS_WINDOW.keys()].sort());
  });

  test('les racines rattrapées sont exactement celles qu’un événement nourrit', () => {
    const roots: readonly QueryKey[] = FRIENDS_CATCH_UP_ROOTS;
    expect(roots.map((root) => root.slice(0, FRIENDS_QUERY_PREFIX.length))).toEqual(roots.map(() => [...FRIENDS_QUERY_PREFIX]));
    expect(roots.map((root) => String(root[FRIENDS_QUERY_PREFIX.length])).sort()).toEqual([...CAUGHT_UP].sort());
  });
});
