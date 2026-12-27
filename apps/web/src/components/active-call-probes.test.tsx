import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import { environmentManager, focusManager } from '@tanstack/react-query';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { ACTIVE_CALL_QUERY_KEY, CONVERSATION_ACTIVE_CALLS_ROOT } from '@/lib/api/call-keys';
import { conversationQueryKey } from '@/lib/api/conversations';
import { bindLiveCoverage } from '@/lib/api/live-coverage';
import { appQueryClient } from '@/lib/api/query-client';
import { applyConversationUpdated } from '@/lib/api/realtime-conversation-updated';
import { LIVE_NET_MS, resetReturnAuthoritiesForTests } from '@/lib/api/return-rereads';
import type { SocketClient, SocketHandler } from '@/lib/net/socket';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import CallResumeBanner, { ACTIVE_CALL_POLL_MS } from './call-resume-banner';
import { THREAD_ACTIVE_CALL_POLL_MS, ThreadCallButton } from './thread-call-button';

/**
 * **L'APPEL EN COURS ARRIVE PAR ÉVÈNEMENT, IL NE SE SONDE PLUS** (#26649) —
 * 240 lectures par heure et par onglet au repos, 240 de plus dans un fil
 * ouvert. Les témoins comptent les LECTURES : le cache de l'application, les
 * deux composants, la couverture du temps réel, et l'horloge des sondages en
 * main.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const T0 = Date.UTC(2026, 11, 27, 10, 0, 0);
const CONVERSATION = 'c-equipe';

const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;
const ticks = new Map<number, { readonly fn: () => void; readonly ms: number }>();

beforeAll(() => {
  ensureHappyDomRegistered();
  /* TanStack a été chargé avant le document : sans cela il se croit côté serveur et n'arme aucun sondage. */
  environmentManager.setIsServer(() => false);
  resetReturnAuthoritiesForTests();
  appQueryClient.clear();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  environmentManager.setIsServer(() => typeof window === 'undefined');
  await releaseHappyDomIfRegistered();
});

const running: (() => void)[] = [];
afterEach(() => {
  running.splice(0).forEach((stop) => stop());
  globalThis.setInterval = realSetInterval;
  globalThis.clearInterval = realClearInterval;
  ticks.clear();
  setSystemTime();
  focusManager.setFocused(undefined);
  appQueryClient.clear();
});

const settle = async () => {
  for (let round = 0; round < 6; round += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};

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
  };
}

async function openedThread({ live, fiche }: { readonly live: boolean; readonly fiche?: Readonly<Record<string, unknown>> }) {
  setSystemTime(new Date(T0));
  focusManager.setFocused(true);
  if (fiche !== undefined) appQueryClient.setQueryData(conversationQueryKey(CONVERSATION), { id: CONVERSATION, ...fiche });
  const net = fakeSocket();
  const coverage = bindLiveCoverage({
    socket: net.socket,
    queryClient: appQueryClient,
    families: [
      { queryKey: ACTIVE_CALL_QUERY_KEY, exact: true },
      { queryKey: CONVERSATION_ACTIVE_CALLS_ROOT, exact: false },
    ],
    now: Date.now,
    scheduleTimeout: () => 0,
    clearTimeoutFn: () => undefined,
  });
  if (live) net.authenticate();

  let handle = 0;
  globalThis.setInterval = ((fn: () => void, ms: number) => {
    handle += 1;
    ticks.set(handle, { fn, ms });
    return handle;
  }) as unknown as typeof setInterval;
  globalThis.clearInterval = ((id: number) => void ticks.delete(id)) as unknown as typeof clearInterval;

  const reads = { mine: 0, thread: 0 };
  const unsubscribe = appQueryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'fetch') return;
    if (event.query.queryKey[1] === 'active') reads.mine += 1;
    if (event.query.queryKey[1] === 'in') reads.thread += 1;
  });

  const container = document.createElement('div');
  document.body.append(container);
  const root: Root = createRoot(container);
  act(() =>
    root.render(
      <>
        <CallResumeBanner />
        <ThreadCallButton conversationId={CONVERSATION} title="Équipe" avatar={null} group />
      </>,
    ),
  );
  await settle();
  running.push(() => {
    act(() => root.unmount());
    container.remove();
    unsubscribe();
    coverage.dispose();
  });
  const opening = { ...reads };
  /** Le temps passe, et chaque sondage encore armé bat à son rythme. */
  const elapse = async (ms: number) => {
    const step = THREAD_ACTIVE_CALL_POLL_MS;
    for (let at = step; at <= ms; at += step) {
      setSystemTime(new Date(Date.now() + step));
      await act(async () => [...ticks.values()].filter((tick) => at % tick.ms === 0).forEach((tick) => tick.fn()));
      await settle();
    }
  };
  return {
    opening,
    elapse,
    since: () => ({ mine: reads.mine - opening.mine, thread: reads.thread - opening.thread }),
    announce: async (activeCall: unknown) => {
      act(() => applyConversationUpdated(appQueryClient, { conversationId: CONVERSATION, updatedAt: new Date().toISOString(), updatedBy: { id: 'u-x' }, activeCall } as never));
      await settle();
    },
    joinable: () => container.querySelector('[data-thread-call="join"]') !== null,
  };
}

const CALL = { id: 'call-1', kind: 'video', participantCount: 2, startedAt: '2026-12-27T10:00:00.000Z' };

describe('l’appel en cours, socket connecté (#26649)', () => {
  test('au repos, plus un seul sondage : cinq minutes d’un fil ouvert ne lisent rien', async () => {
    const app = await openedThread({ live: true });
    await app.elapse(LIVE_NET_MS);
    expect(app.since()).toEqual({ mine: 0, thread: 0 });
  });

  test('une copie plus vieille que le filet se relit dès l’ouverture, sans attendre un battement', async () => {
    appQueryClient.setQueryData(ACTIVE_CALL_QUERY_KEY, null, { updatedAt: T0 - LIVE_NET_MS - 1 });
    expect((await openedThread({ live: true })).opening.mine).toBe(1);
    appQueryClient.setQueryData(ACTIVE_CALL_QUERY_KEY, null, { updatedAt: T0 - 60_000 });
    running.splice(0).forEach((stop) => stop());
    expect((await openedThread({ live: true })).opening.mine).toBe(0);
  });

  test('un filet long rattrape ce qu’aucun évènement n’aurait dit : une lecture passé cinq minutes', async () => {
    const app = await openedThread({ live: true });
    await app.elapse(LIVE_NET_MS + ACTIVE_CALL_POLL_MS);
    expect(app.since()).toEqual({ mine: 1, thread: 1 });
  });

  test('un appel qui commence puis finit dans le fil se lit sur l’évènement, sans relire le fil', async () => {
    const app = await openedThread({ live: true });
    await app.announce(CALL);
    expect(app.joinable()).toBe(true);
    await app.announce(null);
    expect(app.joinable()).toBe(false);
    expect(app.since().thread).toBe(0);
  });

  test('un appel annoncé fait relire UNE fois celui où je suis : je l’ai peut-être rejoint d’un autre appareil', async () => {
    const app = await openedThread({ live: true });
    await app.announce(CALL);
    expect(app.since().mine).toBe(1);
    await app.announce(null);
    expect(app.since().mine).toBe(1);
  });

  test('un appel vivant reste sondé : une fin manquée ne laisse pas « Rejoindre » mentir (#19778)', async () => {
    const app = await openedThread({ live: true });
    await app.announce(CALL);
    await app.elapse(THREAD_ACTIVE_CALL_POLL_MS);
    expect(app.since().thread).toBe(1);
    expect(app.joinable()).toBe(false);
  });
});

describe('ouvrir un fil', () => {
  test('la fiche qui vient de dire « aucun appel » dispense de la sonde', async () => {
    const app = await openedThread({ live: false, fiche: { activeCall: null } });
    expect(app.opening.thread).toBe(0);
  });

  test('la fiche qui dit un appel l’offre sans sonde', async () => {
    const app = await openedThread({ live: true, fiche: { activeCall: CALL } });
    expect(app.opening.thread).toBe(0);
    expect(app.joinable()).toBe(true);
  });

  test('une passerelle d’avant, dont la fiche n’en dit rien, garde la sonde', async () => {
    const app = await openedThread({ live: true, fiche: {} });
    expect(app.opening.thread).toBe(1);
  });
});

describe('socket coupé, les sondages reprennent leur rythme d’avant', () => {
  test('trente secondes : une lecture de mon appel, deux de celui du fil', async () => {
    const app = await openedThread({ live: false });
    await app.elapse(ACTIVE_CALL_POLL_MS);
    expect(app.since()).toEqual({ mine: 1, thread: 2 });
  });
});
