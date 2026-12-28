import { QueryObserver, type QueryObserverOptions } from '@tanstack/react-query';
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';

import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { loadLaunchActivation } from '@/lib/activation/launch-me';
import { conversationStore } from '@/lib/conversation-store';
import type { SocketClient, SocketHandler } from '@/lib/net/socket';
import { createOutboxStore } from '@/lib/send/outbox-store';

import { ambientEngagementQueryOptions, ENGAGEMENT_PROGRESS_PATH } from './engagement';
import { ENGAGEMENT_PROGRESS_FIXTURE } from './engagement-fixture';
import { ENGAGEMENT_PROGRESS_QUERY_KEY } from './game-state-order';
import { createHttpTransport } from './http';
import { MY_PROFILE_QUERY_KEY, myProfileQueryOptions, type MyProfile } from './profile';
import { createAppQueryClient } from './query-client';
import { createRealtimeConnection } from './socket';
import { createTypingStore } from './typing-store';

/**
 * **À LA CONNEXION, LE PROFIL ET LA PROGRESSION NE SE LISENT QU'UNE FOIS** (#26652) — mesuré sur staging : la page
 * lisait `GET /me` et `GET /me/engagement`, puis la première authentification du temps réel les relisait 40 ms après.
 * Le banc compte ces lectures derrière le vrai transport, le vrai cache et la vraie connexion ; seul le fil est simulé.
 */
const T0 = Date.UTC(2026, 11, 28, 10, 0, 0);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** `GET /me` tel que `formatUserResponse` le sert (`services/gateway/src/routes/auth/types.ts`). */
const servedMe = (systemLanguage: string) => ({
  user: {
    id: 'a'.repeat(24),
    username: 'amina',
    email: 'amina@example.test',
    firstName: 'Amina',
    lastName: 'Diallo',
    displayName: 'Amina',
    bio: '',
    avatar: null,
    banner: null,
    phoneNumber: null,
    role: 'USER',
    isActive: true,
    systemLanguage,
    regionalLanguage: 'en',
    customDestinationLanguage: null,
    autoTranslateEnabled: true,
    isOnline: true,
    lastActiveAt: '2026-12-28T09:59:58.000Z',
    emailVerifiedAt: '2026-01-02T08:00:00.000Z',
    phoneVerifiedAt: null,
    createdAt: '2026-01-01T08:00:00.000Z',
    updatedAt: '2026-12-20T08:00:00.000Z',
    activation: { phase: 'quiet', deadline: null, missing: [] },
    permissions: {},
  },
});

const realOnLine = Object.getOwnPropertyDescriptor(globalThis.navigator, 'onLine');
const network = (onLine: boolean): void => void Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, get: () => onLine });

const running: (() => void)[] = [];
afterEach(() => {
  running.splice(0).forEach((stop) => stop());
  if (realOnLine === undefined) Reflect.deleteProperty(globalThis.navigator, 'onLine');
  else Object.defineProperty(globalThis.navigator, 'onLine', realOnLine);
  setSystemTime();
});

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const createDisk = () => {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
    removeItem: (key: string) => void entries.delete(key),
  };
};

function createWire() {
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
  return { socket, state, fire: (event: string, payload?: unknown): void => [...(handlers.get(event) ?? [])].forEach((handler) => handler(payload)) };
}

/** Une page de l'application : son cache (sur `disk`), son temps réel, et les écrans qu'on y ouvre. */
function openPage(disk = createDisk()) {
  const client = createAppQueryClient({ storage: disk, buster: 'b' });
  const reads = { me: 0, engagement: 0 };
  const served = { language: 'fr' };
  const reply = (data: unknown): Response =>
    new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'content-type': 'application/json' } });
  const answer = async (input: RequestInfo | URL): Promise<Response> => {
    const { pathname } = new URL(String(input));
    if (pathname === meEndpoints.root) {
      reads.me += 1;
      return reply(servedMe(served.language));
    }
    if (pathname === ENGAGEMENT_PROGRESS_PATH) {
      reads.engagement += 1;
      return reply(ENGAGEMENT_PROGRESS_FIXTURE);
    }
    throw new Error(`requête inattendue : ${pathname}`);
  };
  const deps = { source: 'gateway' as const, transport: createHttpTransport({ base: 'https://gate.test', fetchImpl: answer as typeof fetch, timeoutMs: 0 }) };
  const observe = (options: unknown): void =>
    void running.push(new QueryObserver(client, options as QueryObserverOptions).subscribe(() => undefined));

  const connect = () => {
    const wire = createWire();
    const online = new Set<() => void>();
    const connection = createRealtimeConnection(
      { token: 't', sessionToken: 's' },
      {
        base: '',
        socketFactory: () => wire.socket,
        queryClient: client,
        typing: createTypingStore(),
        conversationStore,
        outbox: createOutboxStore(),
        viewerId: () => 'a'.repeat(24),
        onClearSession: () => undefined,
        windowTarget: { addEventListener: (_type, listener) => void online.add(listener), removeEventListener: (_type, listener) => void online.delete(listener) },
      },
    );
    running.push(connection.destroy);
    return {
      authenticate: async (): Promise<void> => {
        wire.state.connected = true;
        wire.fire(SERVER_EVENTS.AUTHENTICATED, { success: true });
        await settle();
      },
      cut: (): void => {
        wire.state.connected = false;
        wire.fire('disconnect');
      },
      networkReturns: (): void => [...online].forEach((listener) => listener()),
      close: connection.destroy,
    };
  };

  return {
    client,
    deps,
    reads,
    served,
    connect,
    openScreens: async (): Promise<void> => {
      observe(myProfileQueryOptions(deps));
      observe(ambientEngagementQueryOptions(deps));
      await settle();
    },
    language: () => client.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.systemLanguage,
  };
}

const after = (ms: number): void => void setSystemTime(new Date(Date.now() + ms));

/** Ce qu'une visite précédente a laissé sur le disque, il y a `age`. */
async function diskOfAnEarlierVisit(age: number) {
  const disk = createDisk();
  setSystemTime(new Date(T0 - age));
  const earlier = openPage(disk);
  await earlier.openScreens();
  earlier.client.persist();
  running.splice(0).forEach((stop) => stop());
  setSystemTime(new Date(T0));
  return disk;
}

describe('à la connexion, une lecture suffit (#26652)', () => {
  test('la page vient de lire le profil et la progression : l’authentification ne les redemande pas', async () => {
    setSystemTime(new Date(T0));
    const page = openPage();
    const live = page.connect();
    await page.openScreens();
    await loadLaunchActivation({ client: page.client, deps: page.deps, openedAt: T0 - SECOND });
    after(SECOND);
    await live.authenticate();
    expect(page.reads).toEqual({ me: 1, engagement: 1 });
  });

  test('la copie d’hier, relue à l’ouverture, ne l’est pas une seconde fois à l’authentification', async () => {
    const page = openPage(await diskOfAnEarlierVisit(24 * 60 * MINUTE));
    const live = page.connect();
    page.served.language = 'es';
    await page.openScreens();
    after(SECOND);
    await live.authenticate();
    expect(page.reads).toEqual({ me: 1, engagement: 1 });
    expect(page.language()).toBe('es');
  });

  test('la copie d’il y a un instant, que l’ouverture ne relit pas, l’est à l’authentification, une fois', async () => {
    const page = openPage(await diskOfAnEarlierVisit(5 * SECOND));
    const live = page.connect();
    page.served.language = 'es';
    await page.openScreens();
    expect(page.reads).toEqual({ me: 0, engagement: 0 });
    expect(page.language()).toBe('fr');
    await live.authenticate();
    expect(page.reads).toEqual({ me: 1, engagement: 1 });
    expect(page.language()).toBe('es');
  });
});

describe('ce qui ne vaut pas une lecture de cette page', () => {
  test('un geste écrit sur la copie du disque la laisse à relire', async () => {
    const page = openPage(await diskOfAnEarlierVisit(5 * SECOND));
    const live = page.connect();
    await page.openScreens();
    page.client.setQueryData<MyProfile>(MY_PROFILE_QUERY_KEY, (held) => (held === undefined ? held : { ...held, bio: 'nouvelle' }));
    page.client.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, (held: unknown) => ({ ...(held as object) }));
    await live.authenticate();
    expect(page.reads).toEqual({ me: 1, engagement: 1 });
  });

  test('hors ligne, la réponse est la copie du service worker : la connexion retrouvée relit', async () => {
    setSystemTime(new Date(T0));
    const page = openPage();
    const live = page.connect();
    network(false);
    await page.openScreens();
    network(true);
    after(SECOND);
    await live.authenticate();
    expect(page.reads).toEqual({ me: 2, engagement: 2 });
  });

  test('une lecture invalidée depuis est à refaire', async () => {
    setSystemTime(new Date(T0));
    const page = openPage();
    const live = page.connect();
    await page.openScreens();
    await page.client.invalidateQueries({ queryKey: MY_PROFILE_QUERY_KEY, refetchType: 'none' });
    await live.authenticate();
    expect(page.reads).toEqual({ me: 2, engagement: 1 });
  });

  test('le temps réel met plus d’une minute à s’ouvrir : ce qu’il a manqué se relit', async () => {
    setSystemTime(new Date(T0));
    const page = openPage();
    const live = page.connect();
    await page.openScreens();
    after(MINUTE);
    await live.authenticate();
    expect(page.reads).toEqual({ me: 2, engagement: 2 });
  });
});

describe('après une coupure, la relecture part toujours', () => {
  test('même quand la dernière lecture date d’une seconde', async () => {
    setSystemTime(new Date(T0));
    const page = openPage();
    const live = page.connect();
    await page.openScreens();
    await live.authenticate();
    after(SECOND);
    live.cut();
    page.served.language = 'es';
    await live.authenticate();
    expect(page.reads).toEqual({ me: 2, engagement: 2 });
    expect(page.language()).toBe('es');
  });

  test('même coupée avant de s’être authentifiée une première fois', async () => {
    setSystemTime(new Date(T0));
    const page = openPage();
    const live = page.connect();
    await page.openScreens();
    after(SECOND);
    live.cut();
    page.served.language = 'es';
    await live.authenticate();
    expect(page.reads).toEqual({ me: 2, engagement: 2 });
    expect(page.language()).toBe('es');
  });

  test('et quand le réseau est tombé pendant que le temps réel s’ouvrait', async () => {
    setSystemTime(new Date(T0));
    const page = openPage();
    const live = page.connect();
    await page.openScreens();
    network(false);
    after(40 * SECOND);
    page.served.language = 'es';
    network(true);
    live.networkReturns();
    await live.authenticate();
    expect(page.reads).toEqual({ me: 2, engagement: 2 });
    expect(page.language()).toBe('es');
  });

  test('et quand la connexion est refaite sous un jeton renouvelé', async () => {
    setSystemTime(new Date(T0));
    const page = openPage();
    const before = page.connect();
    await page.openScreens();
    await before.authenticate();
    after(SECOND);
    before.close();
    page.served.language = 'es';
    await page.connect().authenticate();
    expect(page.reads).toEqual({ me: 2, engagement: 2 });
    expect(page.language()).toBe('es');
  });
});
