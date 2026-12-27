import { focusManager, QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { conversationStore } from '@/lib/conversation-store';
import type { SocketClient, SocketHandler } from '@/lib/net/socket';
import { createOutboxStore } from '@/lib/send/outbox-store';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { liveCountsOptions, NOTIFICATION_COUNTS_QUERY_KEY, notificationsInfiniteOptions, type NotificationCounts } from './notifications';
import { performMarkNotificationsOfTypeRead } from './notifications-actions';
import { COUNTS_PUSH_GRACE_MS } from './notifications-counts-push';
import { createAppQueryClient } from './query-client';
import { LIVE_NET_MS } from './return-rereads';
import { createRealtimeConnection } from './socket';
import { createTypingStore } from './typing-store';

/**
 * **LA PASTILLE SUIT LA CONNEXION, ELLE NE RELIT PLUS SON COMPTE** (#26645) —
 * mesuré : sept `GET /notifications/counts` sur un parcours où la passerelle
 * les avait tous poussés. Le banc compte ces lectures sur la vraie connexion.
 */
const T0 = Date.UTC(2026, 11, 27, 10, 0, 0);
const counts = (unread: number): NotificationCounts => ({ total: 12, unread, byType: { new_message: 7 } });

const realSetTimeout = globalThis.setTimeout;
const running: (() => void)[] = [];
afterEach(() => {
  running.splice(0).forEach((stop) => stop());
  globalThis.setTimeout = realSetTimeout;
  setSystemTime();
  focusManager.setFocused(undefined);
});

const tick = () => new Promise((resolve) => realSetTimeout(resolve, 0));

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
  return { socket, state, fire: (event: string, payload?: unknown): void => [...(handlers.get(event) ?? [])].forEach((handler) => handler(payload)) };
}

async function openedApp() {
  setSystemTime(new Date(T0));
  const memory = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
  const queryClient = createAppQueryClient({ storage: memory, buster: 'b' });
  queryClient.mount();
  const reads = { count: 0, unread: 3 };
  const answer = (req: HttpRequest): ApiResult<unknown> => {
    if (req.path === '/api/v1/notifications/counts') {
      reads.count += 1;
      return { ok: true, data: counts(reads.unread) };
    }
    if (req.path.startsWith('/api/v1/notifications?')) return { ok: true, data: [], unreadCount: reads.unread };
    return { ok: true, data: undefined };
  };
  const transport = { request: async (req: HttpRequest) => answer(req) } as unknown as HttpTransport;
  const deps = { source: 'gateway' as const, transport };
  const net = fakeSocket();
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
      windowTarget: { addEventListener: () => undefined, removeEventListener: () => undefined },
    },
  );
  /** Les attentes du compte poussé, en main ; tout autre minuteur reste le vrai. */
  const graces: (() => void)[] = [];
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    if (ms === undefined || ms <= 0 || ms > COUNTS_PUSH_GRACE_MS) return realSetTimeout(fn, ms);
    graces.push(fn);
    return realSetTimeout(() => undefined, 0);
  }) as unknown as typeof setTimeout;

  const openScreen = async (): Promise<() => void> => {
    const close = new QueryObserver(queryClient, liveCountsOptions(queryClient, deps)).subscribe(() => undefined);
    running.push(close);
    await tick();
    return close;
  };
  running.push(() => {
    connection.destroy();
    queryClient.unmount();
  });
  return {
    queryClient,
    deps,
    reads,
    openScreen,
    unread: () => queryClient.getQueryData<NotificationCounts>(NOTIFICATION_COUNTS_QUERY_KEY)?.unread,
    held: () => queryClient.getQueryData<NotificationCounts>(NOTIFICATION_COUNTS_QUERY_KEY),
    authenticate: async () => {
      net.state.connected = true;
      net.fire(SERVER_EVENTS.AUTHENTICATED);
      await tick();
    },
    drop: () => {
      net.state.connected = false;
      net.fire('disconnect');
    },
    push: async (unread: number) => {
      net.fire(SERVER_EVENTS.NOTIFICATION_COUNTS, { unread, total: 12 });
      await tick();
    },
    graceElapses: async () => {
      setSystemTime(new Date(Date.now() + COUNTS_PUSH_GRACE_MS));
      graces.splice(0).forEach((fn) => fn());
      await tick();
    },
    after: (ms: number) => void setSystemTime(new Date(Date.now() + ms)),
  };
}

describe('le compte de la cloche à la connexion (#26645)', () => {
  test('la passerelle le pousse : ouverture et reprise ne coûtent qu’UNE lecture en tout', async () => {
    const app = await openedApp();
    await app.openScreen();
    await app.authenticate();
    await app.push(4);
    expect(app.unread()).toBe(4);

    app.drop();
    await app.authenticate();
    await app.push(6);
    await app.graceElapses();
    expect(app.unread()).toBe(6);
    expect(app.held()?.byType).toEqual({ new_message: 7 });
    expect(app.reads.count).toBe(1);
  });

  test('une passerelle d’avant ne pousse rien : le délai passé, le compte se relit', async () => {
    const app = await openedApp();
    await app.openScreen();
    await app.authenticate();
    await app.graceElapses();
    app.drop();
    app.reads.unread = 9;
    await app.authenticate();
    expect(app.reads.count).toBe(2);
    await app.graceElapses();
    expect(app.reads.count).toBe(3);
    expect(app.unread()).toBe(9);
  });

  test('l’attente ne vaut qu’après l’authentification : plus tard, une relecture part aussitôt', async () => {
    const app = await openedApp();
    await app.authenticate();
    app.after(COUNTS_PUSH_GRACE_MS + 1);
    await app.openScreen();
    expect(app.reads.count).toBe(1);
  });

  test('rien à montrer encore : la première lecture part tout de suite, sans attendre un compte qui ne viendrait pas', async () => {
    const app = await openedApp();
    await app.authenticate();
    await app.openScreen();
    expect(app.reads.count).toBe(1);
    expect(app.unread()).toBe(3);
  });
});

describe('ouvrir un écran', () => {
  test('connecté, le compte tenu par les évènements ne se relit pas ; passé cinq minutes, une fois', async () => {
    const app = await openedApp();
    const close = await app.openScreen();
    await app.authenticate();
    await app.push(4);
    close();

    app.after(60_000);
    (await app.openScreen())();
    expect(app.reads.count).toBe(1);

    app.after(LIVE_NET_MS);
    await app.openScreen();
    expect(app.reads.count).toBe(2);
  });

  test('connexion coupée, la fenêtre de trente secondes reste', async () => {
    const app = await openedApp();
    (await app.openScreen())();
    app.after(31_000);
    await app.openScreen();
    expect(app.reads.count).toBe(2);
  });
});

describe('ce qui dispense d’une lecture', () => {
  test('connecté, marquer un type lu laisse la passerelle pousser le compte', async () => {
    const app = await openedApp();
    await app.openScreen();
    await app.authenticate();
    await app.push(4);
    await performMarkNotificationsOfTypeRead({ type: 'new_message', deps: { ...app.deps, queryClient: app.queryClient } });
    await tick();
    expect(app.reads.count).toBe(1);
  });

  test('coupé, ce même geste relit le compte : personne ne le pousserait', async () => {
    const app = await openedApp();
    await app.openScreen();
    await performMarkNotificationsOfTypeRead({ type: 'new_message', deps: { ...app.deps, queryClient: app.queryClient } });
    await tick();
    expect(app.reads.count).toBe(2);
  });

  test('la liste qui vient d’être lue donne le compte', async () => {
    const app = await openedApp();
    await app.openScreen();
    app.after(1_000);
    app.reads.unread = 8;
    await app.queryClient.fetchInfiniteQuery(notificationsInfiniteOptions(app.deps, 'all'));
    expect(app.unread()).toBe(8);
    expect(app.held()).toEqual({ total: 12, unread: 8, byType: { new_message: 7 } });
    expect(app.reads.count).toBe(1);
  });

  test('un compte poussé PENDANT la lecture de la liste gagne sur elle', async () => {
    const app = await openedApp();
    await app.openScreen();
    await app.authenticate();
    app.after(1_000);
    const reading = app.queryClient.fetchInfiniteQuery(notificationsInfiniteOptions(app.deps, 'all'));
    app.after(5);
    void app.push(2);
    await reading;
    expect(app.unread()).toBe(2);
  });
});
