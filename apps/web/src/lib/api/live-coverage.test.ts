import { focusManager, onlineManager, QueryObserver, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';

import { openHeldConnection } from '@/test-support/live-connection';

import { CONVERSATIONS_QUERY_KEY } from './conversations';
import { FEED_QUERY_KEY } from './feed';
import { RETURN_NET_MS } from './live-coverage';
import { NOTIFICATION_COUNTS_QUERY_KEY } from './notifications';
import { createAppQueryClient } from './query-client';
import { LIVE_NET_MS, liveSpanOf, reconnectionRelaunches } from './return-rereads';

/**
 * **REVENIR NE DÉCLENCHE QU'UNE VAGUE DE RELECTURES** (#26647) — mesuré sur
 * staging, une reprise réseau relisait deux fois chaque famille du temps réel et
 * trois fois la liste. Le banc est celui de l'application : son `QueryClient`,
 * sa connexion, de vrais observateurs — et il COMPTE les lectures.
 */
const T0 = Date.UTC(2026, 11, 27, 10, 0, 0);
const COVERED: readonly QueryKey[] = [CONVERSATIONS_QUERY_KEY, NOTIFICATION_COUNTS_QUERY_KEY, FEED_QUERY_KEY];
const UNCOVERED: QueryKey = ['translation-display'];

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
  const timers: { readonly fn: () => void; readonly ms: number; cleared: boolean }[] = [];
  const online: (() => void)[] = [];
  const { connection, ...net } = openHeldConnection(queryClient, {
    scheduleTimeout: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn: (handle) => void ((handle as { cleared: boolean }).cleared = true),
    windowTarget: { addEventListener: (_type, listener) => void online.push(listener), removeEventListener: () => undefined },
  });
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

/** Une lecture que la reconnexion relancera ne se rejoue pas en attendant (`query-retry.ts`) : l'engagement se lit ici, sur la vraie connexion. */
describe('ce que la reconnexion promet de relire (#26657)', () => {
  const MEDIA: QueryKey = ['conversations', 'c1', 'media'];
  const promised = ({ queryClient }: { readonly queryClient: QueryClient }) =>
    [...COVERED, MEDIA, UNCOVERED].map((queryKey) => {
      const query = queryClient.getQueryCache().find({ queryKey, exact: true });
      return query !== undefined && reconnectionRelaunches(queryClient, query);
    });

  test('coupée : les familles qu’elle rattrape, et elles seules ; connectée : rien', async () => {
    const app = await openedApp({ connected: true });
    app.queryClient.setQueryData(MEDIA, []);
    expect(promised(app)).toEqual([false, false, false, false, false]);

    app.drop();
    expect(promised(app)).toEqual([true, true, true, true, false]);
  });

  test('avant la première connexion : des conversations, la liste et les fils vivants seulement', async () => {
    const app = await openedApp({ connected: false });
    app.queryClient.setQueryData(MEDIA, []);
    expect(promised(app)).toEqual([true, true, true, false, false]);
  });

  test('une page de plus demandée au défilement garde ses reculs : la reconnexion ne la relit pas', async () => {
    const app = await openedApp({ connected: true });
    app.drop();
    const list = app.queryClient.getQueryCache().find({ queryKey: CONVERSATIONS_QUERY_KEY, exact: true });
    list?.setState({ fetchMeta: { fetchMore: { direction: 'forward' } } });
    expect(promised(app)).toEqual([false, true, true, false, false]);
  });
});

describe('ce qui s’est lu sous une connexion (#26655)', () => {
  test('elle est la même tant que rien ne la coupe ; une coupure en ouvre une autre', async () => {
    const app = await openedApp({ connected: true });
    const first = liveSpanOf(app.queryClient);
    expect(first).toBeDefined();
    await app.after(LIVE_NET_MS);
    expect(liveSpanOf(app.queryClient)).toBe(first);
    app.drop();
    expect(liveSpanOf(app.queryClient)).toBeUndefined();
    app.authenticate();
    expect(liveSpanOf(app.queryClient)).toBeDefined();
    expect(liveSpanOf(app.queryClient)).not.toBe(first);
  });
});
