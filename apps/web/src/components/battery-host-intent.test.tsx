import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { BATTERY_ERROR_CODES } from '@meeshy/shared/types/battery-constants';

import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import type { HttpTransport } from '@/lib/api/http';
import { createBatteryAskStore } from '@/lib/battery/battery-ask-live';
import type { BatteryAskIntent } from '@/lib/battery/battery-ask-intent';
import { loadBatteryCatalog } from '@/lib/i18n-battery-catalog';
import type { SocketClient } from '@/lib/net/socket';
import { createPillAnnouncementStore } from '@/lib/view/sync-pill-announcements';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { BatteryHost } from './battery-host';

/**
 * « TU AS LA CHARGE ? » TOUCHÉ DANS LA BARRE DE NOTIFICATIONS (spec 2026-12-06 § 2) — l'intention du worker (onglet
 * neuf ou ouvert) ouvre la modale de la demande, nommée par la personne que l'onglet connaît quand le push ne la
 * nommait pas. Une demande qui n'existe plus le dit, puis la modale se retire.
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

const ME = 'a'.repeat(24);
const ADA = 'b'.repeat(24);
const ASK = '0123456789abcdef0123456789abcdef';

const intent = (overrides: Partial<BatteryAskIntent> = {}): BatteryAskIntent => ({
  askId: ASK,
  askerId: ADA,
  level: 23,
  charging: false,
  displayName: null,
  username: null,
  avatar: null,
  recipientUserId: null,
  ...overrides,
});

const clientWithAda = (): QueryClient => {
  const client = new QueryClient();
  client.setQueryData(CONVERSATIONS_QUERY_KEY, {
    pages: [{ conversations: [{ id: 'c1', type: 'direct', participants: [{ userId: ADA, user: { id: ADA, username: 'ada', displayName: 'Ada' } }] }] }],
    pageParams: [undefined],
  });
  return client;
};

const socketAnswering = (ack: Readonly<Record<string, unknown>>) =>
  ({
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    emit: () => undefined,
    on: () => undefined,
    off: () => undefined,
    emitWithAck: async () => ack,
  }) as unknown as SocketClient;

const GATEWAY = { source: 'gateway' as const, transport: { request: async () => ({ ok: false as const, status: 500, error: 'inattendu' }) } as unknown as HttpTransport };
const charged = { getBattery: async () => ({ level: 0.5, charging: false }) };
const settle = (ms = 10) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const dialogOf = () => document.querySelector('[data-battery-ask-dialog]');

/** Une source d'intentions que le témoin déclenche, comme le worker. */
function intentSource() {
  const openers = new Set<(got: BatteryAskIntent) => void>();
  return {
    listen: (open: (got: BatteryAskIntent) => void) => {
      openers.add(open);
      return () => void openers.delete(open);
    },
    fire: (got: BatteryAskIntent) => openers.forEach((open) => open(got)),
    size: () => openers.size,
  };
}

function hostWith({ intents, socket = socketAnswering({ success: true }), goneCloseMs = 40 }: { readonly intents: ReturnType<typeof intentSource>; readonly socket?: SocketClient; readonly goneCloseMs?: number }) {
  const asks = createBatteryAskStore();
  const element = (
    <BatteryHost
      client={clientWithAda()}
      store={createPillAnnouncementStore()}
      asks={asks}
      deps={GATEWAY}
      watch={(watcher) => watcher(socket)}
      snapshot={async () => ({ ok: true, data: [] })}
      language={() => 'fr'}
      batteryNav={charged}
      intents={intents.listen}
      viewerId={() => ME}
      goneCloseMs={goneCloseMs}
    />
  );
  return { asks, element };
}

describe('l’intention du worker', () => {
  test('elle ouvre la modale de la demande, nommée par la personne que l’onglet connaît', async () => {
    await loadBatteryCatalog('fr');
    const intents = intentSource();
    const { element } = hostWith({ intents });
    await mount(element);
    await act(async () => intents.fire(intent()));
    await settle();
    expect(dialogOf()?.getAttribute('data-battery-ask-dialog')).toBe(ASK);
    expect(dialogOf()?.textContent).toContain('Ada demande si tu as la charge');
    expect(dialogOf()?.querySelector('[data-battery-level="23"]')).not.toBeNull();
  });

  test('un toucher destiné à un autre compte n’ouvre rien ici', async () => {
    await loadBatteryCatalog('fr');
    const intents = intentSource();
    const { asks, element } = hostWith({ intents });
    await mount(element);
    await act(async () => intents.fire(intent({ recipientUserId: 'c'.repeat(24) })));
    await settle();
    expect(asks.getState().pending).toBeNull();
  });

  test('l’écoute se détache au démontage', async () => {
    const intents = intentSource();
    const { element } = hostWith({ intents });
    await mount(element);
    expect(intents.size()).toBe(1);
    unmountAll();
    expect(intents.size()).toBe(0);
  });

  test('une demande qui n’existe plus : « Cette demande n’existe plus », Oui / Non grisés, puis la modale se retire', async () => {
    await loadBatteryCatalog('fr');
    const intents = intentSource();
    /* La fenêtre laisse le temps de LIRE la modale sur une machine chargée : à 40 ms, elle pouvait se retirer avant. */
    const { asks, element } = hostWith({ intents, socket: socketAnswering({ success: false, code: BATTERY_ERROR_CODES.ASK_GONE }), goneCloseMs: 500 });
    await mount(element);
    await act(async () => intents.fire(intent({ displayName: 'Ada' })));
    await settle();
    await act(async () => dialogOf()?.querySelector<HTMLButtonElement>('[data-battery-ask-answer="yes"]')?.click());
    await settle();
    expect(dialogOf()?.querySelector('[data-battery-ask-problem]')?.textContent).toBe('Cette demande n’existe plus.');
    expect(dialogOf()?.querySelector<HTMLButtonElement>('[data-battery-ask-answer="no"]')?.disabled).toBe(true);
    expect(asks.getState().pending).not.toBeNull();
    for (let tour = 0; tour < 60 && asks.getState().pending !== null; tour += 1) await settle(50);
    expect(asks.getState().pending).toBeNull();
  });
});
