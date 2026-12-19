import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { BATTERY_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/battery-event-names';

import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import { createBatteryAskStore } from '@/lib/battery/battery-ask-live';
import { batteryStateOf } from '@/lib/battery/battery-live';
import { loadBatteryCatalog } from '@/lib/i18n-battery-catalog';
import { offerInAppBanner, openBatteryAskNotification } from '@/lib/notifications/in-app-banner';
import type { HttpTransport } from '@/lib/api/http';
import type { SocketClient } from '@/lib/net/socket';
import { createPillAnnouncementStore } from '@/lib/view/sync-pill-announcements';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { BatteryHost } from './battery-host';

/**
 * L'HÔTE DE LA BATTERIE REÇUE (#14147) — accroché à la socket vivante, il range l'état servi dans le cache et
 * confie l'annonce à la pastille, nommée par la liste des conversations déjà en cache. Jamais au fil.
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

const ADA = 'b'.repeat(24);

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

const clientWithAda = (): QueryClient => {
  const client = new QueryClient();
  client.setQueryData(CONVERSATIONS_QUERY_KEY, {
    pages: [{ conversations: [{ id: 'c1', type: 'direct', participants: [{ userId: ADA, user: { id: ADA, username: 'ada', displayName: 'Ada' } }] }] }],
    pageParams: [undefined],
  });
  return client;
};

describe('l’hôte de la batterie', () => {
  test('un palier servi pour la pastille : l’état se range, l’annonce se dit au nom de la personne', async () => {
    const client = clientWithAda();
    const store = createPillAnnouncementStore();
    const { socket, fire } = fakeSocket();
    await mount(<BatteryHost client={client} store={store} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} />);
    const at = new Date().toISOString();
    await act(async () =>
      fire(BATTERY_SERVER_EVENTS.BATTERY_CHANGED, {
        userId: ADA,
        state: { userId: ADA, phase: 'critical', level: 4, charging: false, lowPower: true, measuredAt: at },
        announcement: { kind: 'critical', level: 4, at },
      }),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(batteryStateOf(client, ADA, Date.now())?.level).toBe(4);
    expect(store.getState().queue.map((entry) => entry.text)).toEqual(['Ada : batterie critique (4 %)']);
  });

  test('sans annonce, rien ne s’affiche dans la pastille', async () => {
    const client = clientWithAda();
    const store = createPillAnnouncementStore();
    const { socket, fire } = fakeSocket();
    await mount(<BatteryHost client={client} store={store} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} />);
    const at = new Date().toISOString();
    await act(async () =>
      fire(BATTERY_SERVER_EVENTS.BATTERY_CHANGED, { userId: ADA, state: { userId: ADA, phase: 'low', level: 20, charging: false, lowPower: false, measuredAt: at } }),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(batteryStateOf(client, ADA, Date.now())?.level).toBe(20);
    expect(store.getState().queue).toEqual([]);
  });
});

describe('« Tu as la charge ? » reçu', () => {
  const ASK = '0123456789abcdef0123456789abcdef';
  const asked = (overrides: Readonly<Record<string, unknown>> = {}) => ({
    askId: ASK,
    askedAt: new Date().toISOString(),
    asker: { id: ADA, username: 'ada', displayName: 'Ada', avatar: null },
    askerBattery: { level: 37, charging: false, measuredAt: new Date().toISOString() },
    ...overrides,
  });
  const ackingSocket = () => {
    const base = fakeSocket();
    const sent: { event: string; payload: unknown }[] = [];
    const socket = {
      ...(base.socket as object),
      emitWithAck: async (event: string, payload: unknown) => {
        sent.push({ event, payload });
        return { success: true, data: { answeredAt: new Date().toISOString() } };
      },
    } as unknown as SocketClient;
    return { socket, fire: base.fire, sent };
  };
  const charged = { getBattery: async () => ({ level: 0.81, charging: true }) };
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  const GATEWAY = { source: 'gateway' as const, transport: { request: async () => ({ ok: false as const, status: 500, error: 'inattendu' }) } as unknown as HttpTransport };
  const dialogOf = () => document.querySelector('[data-battery-ask-dialog]');

  test('battery:asked ouvre la modale : l’avatar du demandeur porte SON niveau, « Ada demande si tu as la charge »', async () => {
    await loadBatteryCatalog('fr');
    const { socket, fire } = ackingSocket();
    const asks = createBatteryAskStore();
    await mount(<BatteryHost client={clientWithAda()} store={createPillAnnouncementStore()} asks={asks} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} batteryNav={charged} />);
    await act(async () => fire(BATTERY_SERVER_EVENTS.BATTERY_ASKED, asked()));
    await settle();
    expect(dialogOf()?.textContent).toContain('Ada demande si tu as la charge');
    expect(dialogOf()?.querySelector('[data-avatar-battery]')).not.toBeNull();
    expect(dialogOf()?.querySelector('[data-battery-level="37"]')).not.toBeNull();
  });

  test('Oui envoie battery:ask-answer avec mon relevé, puis la modale se retire', async () => {
    await loadBatteryCatalog('fr');
    const { socket, fire, sent } = ackingSocket();
    const asks = createBatteryAskStore();
    await mount(<BatteryHost client={clientWithAda()} store={createPillAnnouncementStore()} asks={asks} deps={GATEWAY} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} batteryNav={charged} />);
    await act(async () => fire(BATTERY_SERVER_EVENTS.BATTERY_ASKED, asked()));
    await settle();
    await act(async () => dialogOf()?.querySelector<HTMLButtonElement>('[data-battery-ask-answer="yes"]')?.click());
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event: 'battery:ask-answer', payload: { askId: ASK, answer: 'yes', report: { level: 81, charging: true, lowPower: false } } });
    expect(asks.getState().pending).toBeNull();
  });

  test('fermer n’envoie RIEN', async () => {
    await loadBatteryCatalog('fr');
    const { socket, fire, sent } = ackingSocket();
    const asks = createBatteryAskStore();
    await mount(<BatteryHost client={clientWithAda()} store={createPillAnnouncementStore()} asks={asks} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} batteryNav={charged} />);
    await act(async () => fire(BATTERY_SERVER_EVENTS.BATTERY_ASKED, asked()));
    await settle();
    await act(async () => dialogOf()?.querySelector<HTMLButtonElement>('[data-battery-ask-close]')?.click());
    await settle();
    expect(sent).toHaveLength(0);
    expect(asks.getState().pending).toBeNull();
  });

  test('un navigateur qui ne lit pas sa batterie : Oui et Non grisés, et la raison dite', async () => {
    await loadBatteryCatalog('fr');
    const { socket, fire } = ackingSocket();
    await mount(<BatteryHost client={clientWithAda()} store={createPillAnnouncementStore()} asks={createBatteryAskStore()} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} batteryNav={{}} />);
    await act(async () => fire(BATTERY_SERVER_EVENTS.BATTERY_ASKED, asked({ askerBattery: null })));
    await settle();
    expect(dialogOf()?.querySelector<HTMLButtonElement>('[data-battery-ask-answer="yes"]')?.disabled).toBe(true);
    expect(dialogOf()?.querySelector<HTMLButtonElement>('[data-battery-ask-answer="no"]')?.disabled).toBe(true);
    expect(dialogOf()?.textContent).toContain('Ce navigateur ne peut pas lire sa batterie');
    expect(dialogOf()?.querySelector('[data-avatar-battery]')).toBeNull();
  });

  test('la notification device_battery_ask ouvre la même modale ; la même demande ne s’ouvre qu’une fois', async () => {
    await loadBatteryCatalog('fr');
    const asks = createBatteryAskStore();
    await mount(<BatteryHost client={clientWithAda()} store={createPillAnnouncementStore()} asks={asks} watch={() => () => undefined} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} batteryNav={charged} />);
    const notification = {
      id: 'n1',
      type: 'device_battery_ask',
      title: 'Ada demande si tu as la charge',
      content: '',
      actor: { id: ADA, username: 'ada', displayName: 'Ada', avatar: null },
      context: {},
      metadata: { askId: ASK, level: 12, charging: false, batteryKind: 'ask' },
      state: { isRead: false, createdAt: new Date().toISOString() },
    } as const;
    await act(async () => expect(openBatteryAskNotification(notification)).toBe(true));
    await settle();
    expect(dialogOf()?.getAttribute('data-battery-ask-dialog')).toBe(ASK);
    expect(dialogOf()?.querySelector('[data-battery-level="12"]')).not.toBeNull();
    const first = asks.getState().pending;
    await act(async () => offerInAppBanner(notification, { pathname: '/' }));
    expect(asks.getState().pending).toBe(first);
  });

  test('battery:ask-answered : le niveau se pose sur l’avatar de la personne, et la pastille le dit', async () => {
    await loadBatteryCatalog('fr');
    const client = clientWithAda();
    const store = createPillAnnouncementStore();
    const { socket, fire } = ackingSocket();
    await mount(<BatteryHost client={client} store={store} asks={createBatteryAskStore()} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} batteryNav={charged} />);
    const at = new Date().toISOString();
    await act(async () => fire(BATTERY_SERVER_EVENTS.BATTERY_ASK_ANSWERED, { askId: ASK, userId: ADA, answer: 'yes', battery: { level: 64, charging: false, measuredAt: at }, answeredAt: at }));
    await settle();
    expect(batteryStateOf(client, ADA, Date.now())).toMatchObject({ level: 64, charging: false });
    expect(store.getState().queue.map((entry) => entry.text)).toEqual(['Ada a de la charge · batterie à 64 %']);
  });

  test('« Non » se dit « n’a pas de charge »', async () => {
    await loadBatteryCatalog('fr');
    const store = createPillAnnouncementStore();
    const { socket, fire } = ackingSocket();
    await mount(<BatteryHost client={clientWithAda()} store={store} asks={createBatteryAskStore()} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} batteryNav={charged} />);
    const at = new Date().toISOString();
    await act(async () => fire(BATTERY_SERVER_EVENTS.BATTERY_ASK_ANSWERED, { askId: ASK, userId: ADA, answer: 'no', battery: { level: 9, charging: false, measuredAt: at }, answeredAt: at }));
    await settle();
    expect(store.getState().queue.map((entry) => entry.text)).toEqual(['Ada n’a pas de charge · batterie à 9 %']);
  });
});
