import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import type { SosOwnState } from '@meeshy/shared/types/sos';
import { SOS_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/sos-event-names';

import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import type { SocketClient } from '@/lib/net/socket';
import { ownSosOf } from '@/lib/sos/sos-own-live';
import { sosStateOf } from '@/lib/sos/sos-live';
import { createPillAnnouncementStore } from '@/lib/view/sync-pill-announcements';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SosHost } from './sos-host';

/**
 * L'HÔTE DU SOS REÇU (#14148, #21115) — accroché à la socket vivante, il range l'état servi dans le cache EN
 * MÉMOIRE, confie l'annonce à la pastille, et peint la carte du SOS quel que soit l'écran : le nom, « discret », la
 * batterie, la position, les comptes, et deux accusés optimistes qui reviennent en arrière sur un refus. Il tient
 * aussi mon propre SOS à jour (`sos:ack-received`).
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const JACQUES = 'b'.repeat(24);
const PROCHE = 'c'.repeat(24);

function fakeSocket() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const socket = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    emit: () => undefined,
    on: (event: string, handler: (payload: unknown) => void) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler)),
    off: (event: string, handler: (payload: unknown) => void) => void handlers.get(event)?.delete(handler),
  } as unknown as SocketClient;
  return { socket, fire: (event: string, payload: unknown) => handlers.get(event)?.forEach((handler) => handler(payload)) };
}

const clientWithJacques = (): QueryClient => {
  const client = new QueryClient();
  client.setQueryData(CONVERSATIONS_QUERY_KEY, {
    pages: [{ conversations: [{ id: 'c1', type: 'direct', participants: [{ userId: JACQUES, user: { id: JACQUES, username: 'jacques', displayName: 'Jacques' } }] }] }],
    pageParams: [undefined],
  });
  return client;
};

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));

const until = async (ready: () => boolean, timeoutMs = 2_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!ready() && Date.now() < deadline) await settle();
};

function gate() {
  const calls: HttpRequest[] = [];
  const pending: { resolve: (value: ApiResult<unknown>) => void } = { resolve: () => undefined };
  const transport = {
    request: <T,>(request: HttpRequest) => {
      calls.push(request);
      return new Promise<ApiResult<T>>((resolve) => (pending.resolve = resolve as (value: ApiResult<unknown>) => void));
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway' as const, transport }, calls, reply: (value: ApiResult<unknown>) => pending.resolve(value) };
}

const served = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  userId: JACQUES,
  startedAt: new Date(Date.now() - 60_000).toISOString(),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  discreet: false,
  via: 'blood',
  seenCount: 1,
  comingCount: 0,
  myAck: null,
  escalated: false,
  ...overrides,
});

async function mountHost({ client = clientWithJacques(), store = createPillAnnouncementStore(), deps = gate().deps, ownSnapshot = async (): Promise<ApiResult<SosOwnState | null>> => ({ ok: true, data: null }) } = {}) {
  const { socket, fire } = fakeSocket();
  const host = await mount(
    <SosHost client={client} store={store} deps={deps} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} ownSnapshot={ownSnapshot} language={() => 'fr'} />,
  );
  return { host, fire, client, store };
}

const card = (host: HTMLElement): HTMLElement | null => host.querySelector(`[data-sos-card="${JACQUES}"]`);
const button = (host: HTMLElement, kind: 'seen' | 'coming'): HTMLButtonElement | null => host.querySelector(`[data-sos-ack="${kind}"]`);

describe('l’hôte du SOS', () => {
  test('un SOS servi : la pastille dit que Jacques a lancé un SOS, la carte s’affiche avec l’alerte, la batterie, la position et les comptes', async () => {
    const { host, fire, store } = await mountHost();
    await act(async () =>
      fire(SOS_SERVER_EVENTS.SOS_STARTED, {
        userId: JACQUES,
        state: served({ discreet: true, battery: { level: 12, charging: false }, position: { latitude: 48.8566, longitude: 2.3522, recordedAt: new Date().toISOString() } }),
      }),
    );
    await until(() => card(host) !== null && store.getState().queue.length > 0);
    expect(store.getState().queue.map((entry) => [entry.text, entry.tone])).toEqual([['Jacques a lancé un SOS', 'alert']]);
    const shown = card(host);
    expect(shown?.querySelector('[role="alert"]')?.textContent).toContain('SOS de Jacques');
    expect(shown?.textContent).toContain('SOS discret : ne l’appelez pas à voix haute.');
    expect(shown?.textContent?.replace(/\s/g, ' ')).toContain('Batterie : 12 %');
    expect(shown?.querySelector('a[data-sos-map]')?.getAttribute('href')).toBe('https://www.openstreetmap.org/?mlat=48.85660&mlon=2.35220#map=17/48.85660/2.35220');
    expect(shown?.textContent).toContain('Vu : 1 · En route : 0');
  });

  test('« J’arrive » compte au geste, part au serveur, et tient au succès', async () => {
    const network = gate();
    const { host, fire, client } = await mountHost({ deps: network.deps });
    await act(async () => fire(SOS_SERVER_EVENTS.SOS_STARTED, { userId: JACQUES, state: served() }));
    await until(() => button(host, 'coming') !== null);
    await act(async () => button(host, 'coming')?.click());
    expect(sosStateOf(client, JACQUES, Date.now())).toMatchObject({ myAck: 'coming', seenCount: 2, comingCount: 1 });
    await until(() => card(host)?.textContent?.includes('Vu : 2 · En route : 1') === true);
    expect(card(host)?.textContent).toContain('Vu : 2 · En route : 1');
    expect(button(host, 'coming')?.getAttribute('aria-pressed')).toBe('true');
    expect(button(host, 'coming')?.disabled).toBe(true);
    expect(button(host, 'seen')?.disabled).toBe(true);
    expect(network.calls[0]).toMatchObject({ method: 'POST', path: `/api/v1/relations/${JACQUES}/sos/ack`, body: { kind: 'coming' } });
    await act(async () => network.reply({ ok: true, data: { recorded: true } }));
    await settle();
    expect(sosStateOf(client, JACQUES, Date.now())?.myAck).toBe('coming');
  });

  test('un refus rend l’état d’avant, et le dit', async () => {
    const network = gate();
    const { host, fire, client } = await mountHost({ deps: network.deps });
    await act(async () => fire(SOS_SERVER_EVENTS.SOS_STARTED, { userId: JACQUES, state: served() }));
    await until(() => button(host, 'seen') !== null);
    await act(async () => button(host, 'seen')?.click());
    await act(async () => network.reply({ ok: false, status: 0, error: 'x' }));
    await until(() => card(host)?.querySelector('[data-sos-ack-problem]') !== null && button(host, 'seen')?.disabled === false);
    expect(sosStateOf(client, JACQUES, Date.now())).toMatchObject({ myAck: null, seenCount: 1 });
    expect(card(host)?.textContent).toContain('Hors ligne : l’accusé n’a pas été envoyé.');
    expect(button(host, 'seen')?.disabled).toBe(false);
  });

  test('les accusés sont des boutons d’au moins 44 px, nommés pour un lecteur d’écran', async () => {
    const { host, fire } = await mountHost();
    await act(async () => fire(SOS_SERVER_EVENTS.SOS_STARTED, { userId: JACQUES, state: served() }));
    await until(() => button(host, 'seen') !== null);
    for (const kind of ['seen', 'coming'] as const) {
      const shown = button(host, kind);
      expect(shown?.type).toBe('button');
      expect(Number.parseInt(shown?.style.minHeight ?? '0', 10)).toBeGreaterThanOrEqual(44);
      expect(shown?.getAttribute('aria-label')?.length ?? 0).toBeGreaterThan(0);
    }
  });

  test('« terminé » retire la carte et rassure ; un inconnu reste « un proche »', async () => {
    const { host, fire, store } = await mountHost();
    await act(async () => fire(SOS_SERVER_EVENTS.SOS_STARTED, { userId: PROCHE, state: served({ userId: PROCHE, via: 'escalation' }) }));
    await until(() => host.querySelector(`[data-sos-card="${PROCHE}"]`) !== null);
    expect(host.textContent).toContain('SOS d’un proche');
    expect(host.textContent).toContain('Vous le recevez car ses Sangs n’ont pas répondu.');
    await act(async () => fire(SOS_SERVER_EVENTS.SOS_ENDED, { userId: PROCHE, reason: 'ended' }));
    await until(() => store.getState().queue.some((entry) => entry.tone === 'good') && host.querySelector(`[data-sos-card="${PROCHE}"]`) === null);
    expect(host.querySelector(`[data-sos-card="${PROCHE}"]`)).toBeNull();
    expect(store.getState().queue.map((entry) => entry.text)).toEqual(['Un proche a terminé son SOS']);
  });

  test('sans SOS servi, rien ne se peint', async () => {
    const { host } = await mountHost();
    await settle();
    expect(host.querySelector('[data-sos-banner]')).toBeNull();
  });

  test('mon propre SOS se tient à jour : qui a vu', async () => {
    const own: SosOwnState = { startedAt: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(), discreet: false, acks: [], escalated: false, emergencyNumberDueAt: null };
    const { fire, client } = await mountHost({ ownSnapshot: async () => ({ ok: true, data: own }) });
    await settle();
    await act(async () => fire(SOS_SERVER_EVENTS.SOS_ACK_RECEIVED, { userId: JACQUES, kind: 'seen', at: new Date().toISOString() }));
    expect(ownSosOf(client, Date.now())?.acks.map((ack) => ack.userId)).toEqual([JACQUES]);
  });
});
