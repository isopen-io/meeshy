import { focusManager, onlineManager, QueryObserver, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { SocketClient, SocketHandler } from '@/lib/net/socket';
import { conversationStore } from '@/lib/conversation-store';
import { createOutboxStore } from '@/lib/send/outbox-store';

import { CONVERSATIONS_QUERY_KEY } from './conversations';
import { FEED_QUERY_KEY } from './feed';
import { RETURN_NET_MS } from './live-coverage';
import { NOTIFICATION_COUNTS_QUERY_KEY } from './notifications';
import { createAppQueryClient } from './query-client';
import { LIVE_NET_MS } from './return-rereads';
import { createRealtimeConnection } from './socket';
import { createTypingStore } from './typing-store';

/**
 * **REVENIR NE DÉCLENCHE QU'UNE VAGUE DE RELECTURES** (#26647) — mesuré sur
 * staging, une reprise réseau relisait deux fois chaque famille du temps réel et
 * trois fois la liste. Le banc est celui de l'application : son `QueryClient`,
 * sa connexion, de vrais observateurs — et il COMPTE les lectures.
 */
const T0 = Date.UTC(2026, 11, 27, 10, 0, 0);
const COVERED: readonly QueryKey[] = [CONVERSATIONS_QUERY_KEY, NOTIFICATION_COUNTS_QUERY_KEY, FEED_QUERY_KEY];
const UNCOVERED: QueryKey = ['translation-display'];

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
  const fire = (event: string): void => [...(handlers.get(event) ?? [])].forEach((handler) => handler(undefined));
  return {
    socket,
    authenticate: () => {
      state.connected = true;
      fire(SERVER_EVENTS.AUTHENTICATED);
    },
    drop: () => {
      state.connected = false;
      fire('disconnect');
    },
  };
}

const running: (() => void)[] = [];
afterEach(() => {
  running.splice(0).forEach((stop) => stop());
  setSystemTime();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});

const settle = async (queryClient: QueryClient): Promise<void> => {
  for (let i = 0; i < 40 && queryClient.isFetching() > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

/** L'application ouverte : trois familles tenues par le temps réel et une qui ne l'est pas, toutes à l'écran. */
async function openedApp({ connected }: { readonly connected: boolean }) {
  setSystemTime(new Date(T0));
  const memory = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
  const queryClient = createAppQueryClient({ storage: memory, buster: 'b' });
  queryClient.mount();
  const reads = new Map<string, number>();
  const nameOf = (key: QueryKey): string => key.join('/');
  const stops = [...COVERED, UNCOVERED].map((queryKey) =>
    new QueryObserver(queryClient, {
      queryKey,
      queryFn: () => {
        reads.set(nameOf(queryKey), (reads.get(nameOf(queryKey)) ?? 0) + 1);
        return { read: reads.get(nameOf(queryKey)) };
      },
    }).subscribe(() => undefined),
  );
  const net = fakeSocket();
  const timers: { readonly fn: () => void; readonly ms: number; cleared: boolean }[] = [];
  const online: (() => void)[] = [];
  const connection = createRealtimeConnection(
    { token: 't', sessionToken: 's' },
    {
      base: '',
      socketFactory: () => net.socket,
      queryClient,
      typing: createTypingStore(),
      conversationStore,
      outbox: createOutboxStore(),
      viewerId: () => 'u-viewer',
      onClearSession: () => undefined,
      scheduleTimeout: (fn, ms) => {
        const timer = { fn, ms, cleared: false };
        timers.push(timer);
        return timer;
      },
      clearTimeoutFn: (handle) => void ((handle as { cleared: boolean }).cleared = true),
      windowTarget: { addEventListener: (_type, listener) => void online.push(listener), removeEventListener: () => undefined },
    },
  );
  await settle(queryClient);
  if (connected) net.authenticate();
  await settle(queryClient);
  reads.clear();
  running.push(() => {
    connection.destroy();
    stops.forEach((stop) => stop());
    queryClient.unmount();
  });
  const count = (): Record<string, number> => Object.fromEntries([...COVERED, UNCOVERED].map((key) => [nameOf(key), reads.get(nameOf(key)) ?? 0]));
  const after = async (ms: number): Promise<void> => {
    setSystemTime(new Date(Date.now() + ms));
    await settle(queryClient);
  };
  return {
    ...net,
    queryClient,
    count,
    after,
    returns: connection.returns,
    netElapses: async () => {
      timers.filter((timer) => timer.ms === RETURN_NET_MS && !timer.cleared).forEach((timer) => timer.fn());
      await settle(queryClient);
    },
    focus: async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await settle(queryClient);
    },
    goOffline: () => {
      onlineManager.setOnline(false);
      net.drop();
    },
    comeOnline: async () => {
      onlineManager.setOnline(true);
      online.forEach((listener) => listener());
      await settle(queryClient);
    },
  };
}

const each = (covered: number, uncovered: number): Record<string, number> =>
  Object.fromEntries([...COVERED.map((key) => [key.join('/'), covered]), [UNCOVERED.join('/'), uncovered]]);

describe('le retour du réseau (#26647)', () => {
  test('chaque famille du temps réel est relue UNE fois, à la réauthentification', async () => {
    const app = await openedApp({ connected: true });
    app.goOffline();
    await app.after(60_000);
    await app.comeOnline();
    expect(app.count()).toEqual(each(0, 1));

    app.authenticate();
    await app.after(0);
    expect(app.count()).toEqual(each(1, 1));

    await app.netElapses();
    expect(app.count()).toEqual(each(1, 1));
  });

  test('le socket ne revient pas : le filet relit une fois, et le retour suivant relit comme avant', async () => {
    const app = await openedApp({ connected: true });
    app.goOffline();
    await app.after(60_000);
    await app.comeOnline();
    await app.netElapses();
    expect(app.count()).toEqual(each(1, 1));

    await app.after(60_000);
    await app.focus();
    expect(app.count()).toEqual(each(2, 2));
  });

  test('un socket qui se croit resté connecté n’empêche pas la relecture', async () => {
    const app = await openedApp({ connected: true });
    onlineManager.setOnline(false);
    await app.after(60_000);
    await app.comeOnline();
    await app.netElapses();
    expect(app.count()).toEqual(each(1, 1));
  });
});

describe('le retour au premier plan (#26647)', () => {
  test('socket resté authentifié : ce que les évènements tiennent ne se relit pas', async () => {
    const app = await openedApp({ connected: true });
    await app.after(60_000);
    await app.focus();
    expect(app.count()).toEqual(each(0, 1));
  });

  test('ce qu’aucun évènement ne dit reste borné : passé le filet, la famille se relit', async () => {
    const app = await openedApp({ connected: true });
    await app.after(LIVE_NET_MS + 1);
    await app.focus();
    expect(app.count()).toEqual(each(1, 1));
  });

  test('un long sommeil dont la connexion prouve qu’elle vit ne relit rien', async () => {
    const app = await openedApp({ connected: true });
    await app.after(60_000);
    app.returns.returning();
    await app.focus();
    app.returns.proven();
    await app.netElapses();
    expect(app.count()).toEqual(each(0, 1));
  });

  test('un long sommeil au-delà du filet, connexion vivante : une seule vague', async () => {
    const app = await openedApp({ connected: true });
    await app.after(LIVE_NET_MS + 1);
    app.returns.returning();
    await app.focus();
    app.returns.proven();
    await app.after(0);
    expect(app.count()).toEqual(each(1, 1));
  });

  test('un long sommeil dont la connexion est rouverte : une seule vague, celle de `authenticated`', async () => {
    const app = await openedApp({ connected: true });
    await app.after(LIVE_NET_MS + 1);
    app.returns.returning();
    await app.focus();
    app.drop();
    app.authenticate();
    await app.after(0);
    await app.netElapses();
    expect(app.count()).toEqual(each(1, 1));
  });

  test('une donnée périmée par une invalidation se relit, socket vivant ou non', async () => {
    const app = await openedApp({ connected: true });
    await app.after(1_000);
    void app.queryClient.invalidateQueries({ queryKey: FEED_QUERY_KEY, refetchType: 'none' });
    await app.focus();
    expect(app.count()[FEED_QUERY_KEY.join('/')]).toBe(1);
  });

  test('la connexion se coupe sous l’onglet, réseau présent, et ne revient pas : tout se relit comme avant', async () => {
    const app = await openedApp({ connected: true });
    app.drop();
    await app.netElapses();
    expect(app.count()).toEqual(each(0, 0));

    await app.after(60_000);
    await app.focus();
    expect(app.count()).toEqual(each(1, 1));
  });

  test('hors réseau, l’attente ne s’épuise pas : le retour garde son unique vague', async () => {
    const app = await openedApp({ connected: true });
    app.goOffline();
    await app.netElapses();
    await app.after(10 * 60_000);
    await app.comeOnline();
    app.authenticate();
    await app.after(0);
    expect(app.count()).toEqual(each(1, 1));
  });

  test('sans connexion temps réel, tout se relit comme avant', async () => {
    const app = await openedApp({ connected: false });
    await app.after(60_000);
    await app.focus();
    expect(app.count()).toEqual(each(1, 1));
  });
});
