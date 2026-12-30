import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import { CIRCLE_NOTIFY_DEFAULTS } from '@meeshy/shared/utils/relation-levels';

import { conversationStore } from '@/lib/conversation-store';
import type { SocketClient, SocketHandler } from '@/lib/net/socket';
import { createOutboxStore } from '@/lib/send/outbox-store';

import { appPreferencesQueryOptions, type AppPreferences } from './app-preferences';
import { performPreferenceEdit } from './app-preferences-actions';
import { circleNotifyQueryOptions, performCircleNotifyEdit, type CircleNotifyPreferences } from './circle-notify-preferences';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { APP_PREFERENCES_QUERY_KEY, CIRCLE_NOTIFY_QUERY_KEY } from './me-keys';
import { createRealtimeConnection } from './socket';
import { createTypingStore } from './typing-store';

/**
 * #4209 — un onglet qui a manqué `user:preferences-updated` relit ses réglages
 * à la reconnexion, et cette relecture n'annule jamais un geste en cours. Le
 * témoin passe par la VRAIE connexion, les VRAIES actions et la vraie requête
 * observée ; la passerelle bouchonnée sert ce qu'elle a retenu au moment où la
 * lecture lui arrive.
 */

function fakeSocket(): SocketClient & { fire(event: string, payload: unknown): void } {
  const handlers = new Map<string, Set<SocketHandler>>();
  return {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    on: (event, handler) => {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(handler as SocketHandler));
    },
    off: (event, handler) => {
      handlers.get(event)?.delete(handler as SocketHandler);
    },
    emit: () => undefined,
    fire: (event, payload) => {
      for (const handler of handlers.get(event) ?? []) handler(payload);
    },
  };
}

const PRIVACY = {
  showOnlineStatus: true,
  showLastSeen: true,
  showReadReceipts: true,
  showTypingIndicator: true,
  hideProfileFromSearch: false,
  acceptCallsFromNonContacts: false,
  notifyContactsOnReturn: true,
};

/** Une passerelle dont le `PATCH` ne répond, et n'écrit, que sur ordre. */
function gateway() {
  const calls: HttpRequest[] = [];
  let stored = { showOnlineStatus: true, circlePublicationPost: CIRCLE_NOTIFY_DEFAULTS.circlePublicationPost as string };
  const document = () => ({
    application: { theme: 'auto' },
    notification: { pushEnabled: true, soundEnabled: true, contactActivityEnabled: true, circlePublicationPost: stored.circlePublicationPost },
    privacy: { ...PRIVACY, showOnlineStatus: stored.showOnlineStatus },
  });
  let answer: (result: ApiResult<unknown>) => void = () => undefined;
  const transport = {
    request: async (request: HttpRequest) => {
      calls.push(request);
      if (request.method !== 'PATCH') return { ok: true, data: document() };
      return new Promise<ApiResult<unknown>>((resolve) => (answer = resolve));
    },
  } as unknown as HttpTransport;
  return {
    transport,
    reads: () => calls.filter(({ method }) => method === 'GET').length,
    writes: () => calls.filter(({ method }) => method === 'PATCH').length,
    otherDevice: (change: Partial<typeof stored>) => (stored = { ...stored, ...change }),
    accept: (change: Partial<typeof stored>) => {
      stored = { ...stored, ...change };
      answer({ ok: true, data: document() });
    },
    refuse: () => answer({ ok: false, status: 500, error: 'boom' }),
  };
}

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

async function openTab() {
  const socket = fakeSocket();
  const queryClient = new QueryClient();
  const server = gateway();
  const deps = { source: 'gateway' as const, transport: server.transport, queryClient, isOnline: () => true };
  const connection = createRealtimeConnection(
    { token: 't', sessionToken: 's' },
    {
      base: 'https://gate.staging.meeshy.me',
      socketFactory: () => socket,
      queryClient,
      typing: createTypingStore(),
      conversationStore,
      outbox: createOutboxStore(),
      viewerId: () => 'u-viewer',
      onClearSession: () => undefined,
    },
  );
  const watching = [new QueryObserver(queryClient, appPreferencesQueryOptions(deps)).subscribe(() => undefined), new QueryObserver(queryClient, circleNotifyQueryOptions(deps)).subscribe(() => undefined)];
  await settle();
  socket.fire(SERVER_EVENTS.AUTHENTICATED, { success: true });
  await settle();
  const before = server.reads();
  return {
    deps,
    socket,
    server,
    newReads: () => server.reads() - before,
    reconnect: () => socket.fire(SERVER_EVENTS.AUTHENTICATED, { success: true }),
    presence: () => queryClient.getQueryData<AppPreferences>(APP_PREFERENCES_QUERY_KEY)?.showOnlineStatus,
    postAudience: () => queryClient.getQueryData<CircleNotifyPreferences>(CIRCLE_NOTIFY_QUERY_KEY)?.circlePublicationPost,
    close: () => {
      watching.forEach((stop) => stop());
      connection.destroy();
      queryClient.clear();
    },
  };
}

describe('la reconnexion rattrape les réglages changés ailleurs (#4209)', () => {
  test('la diffusion manquée pendant la coupure se rattrape à la reconnexion', async () => {
    const tab = await openTab();
    tab.server.otherDevice({ showOnlineStatus: false, circlePublicationPost: 'PUBLIC' });

    tab.reconnect();
    await settle();

    expect(tab.presence()).toBe(false);
    expect(tab.postAudience()).toBe('PUBLIC');
    tab.close();
  });

  test('un signal `connect` répété ne relit rien : seul l’état authentifié rattrape', async () => {
    const tab = await openTab();
    tab.socket.fire('connect', undefined);
    tab.socket.fire('connect', undefined);
    await settle();
    expect(tab.newReads()).toBe(0);
    tab.close();
  });
});

describe('une relecture n’annule jamais un geste en cours (#4209)', () => {
  test('la lecture de la reconnexion part APRÈS le PATCH, et rend le geste avec ce qui a changé ailleurs', async () => {
    const tab = await openTab();
    const edit = performPreferenceEdit({ patch: { showOnlineStatus: false }, deps: tab.deps });
    await settle();
    expect(tab.server.writes()).toBe(1);

    tab.reconnect();
    await settle();
    expect(tab.presence()).toBe(false);
    expect(tab.newReads()).toBe(1); // l'autre projection, que rien n'écrit

    tab.server.accept({ showOnlineStatus: false });
    expect(await edit).toEqual({ status: 'saved' });
    await settle();
    expect(tab.newReads()).toBe(2);
    expect(tab.presence()).toBe(false);
    tab.close();
  });

  test('« qui est prévenu » : même loi sur sa propre projection', async () => {
    const tab = await openTab();
    const edit = performCircleNotifyEdit({ key: 'circlePublicationPost', value: 'PUBLIC', deps: tab.deps });
    await settle();

    tab.reconnect();
    await settle();
    expect(tab.postAudience()).toBe('PUBLIC');
    expect(tab.newReads()).toBe(1);

    tab.server.accept({ circlePublicationPost: 'PUBLIC' });
    expect(await edit).toEqual({ status: 'saved' });
    await settle();
    expect(tab.newReads()).toBe(2);
    expect(tab.postAudience()).toBe('PUBLIC');
    tab.close();
  });

  test('un geste refusé libère la lecture, qui rend la valeur du serveur', async () => {
    const tab = await openTab();
    const edit = performPreferenceEdit({ patch: { showOnlineStatus: false }, deps: tab.deps });
    await settle();
    tab.reconnect();
    await settle();

    tab.server.refuse();
    expect(await edit).toEqual({ status: 'refused', error: 'boom' });
    await settle();
    expect(tab.newReads()).toBe(2);
    expect(tab.presence()).toBe(true);
    tab.close();
  });
});
