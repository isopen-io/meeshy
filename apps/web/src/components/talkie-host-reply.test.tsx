import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { TALKIE_CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/talkie-event-names';

import type { HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { RELATION_LINKS_QUERY_KEY, type RelationLink } from '@/lib/api/relations';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import type { SocketClient } from '@/lib/net/socket';
import { createTalkieStore, type TalkieStoreApi } from '@/lib/talkie/talkie-live';
import type { TalkieSink } from '@/lib/talkie/talkie-player';
import type { TalkieCaptureFactory } from '@/lib/talkie/talkie-sender';
import { createMediaCoordinator, type MediaCoordinator } from '@/lib/view/media-coordinator';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { TalkieHost } from './talkie-host';

/**
 * **LE TALKIE REÇU SE COUPE OU SE RÉPOND DEPUIS LE BANDEAU DU HAUT, ET MET EN PAUSE CE QU'ON ÉCOUTAIT** (#18822,
 * jumelle web de #18820) — « Couper » tant que la voix sonne ; un micro « Parler » à maintenir, seulement si
 * l'émission vers ce correspondant est ouverte (rien de grisé) ; répondre ne coupe pas la voix reçue (#26825 : on
 * reçoit pendant qu'on parle, et l'écho est l'affaire du micro, ouvert avec `echoCancellation`) et le bandeau reste
 * jusqu'à ce que la réponse soit partie. Ce qui jouait dans l'app se tait pendant la voix, puis reprend.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  appQueryClient.clear();
});

const ADA = '64b000000000000000000001';
const noop = () => undefined;
const OPENED = { success: true, data: { talkieId: 'b'.repeat(24), maxDurationMs: 30_000, maxChunkBytes: 16_384 } };

const link = (effectiveLevel: RelationLink['effectiveLevel']): RelationLink => ({
  userId: ADA,
  effectiveLevel,
  grantedByMe: effectiveLevel,
  since: null,
  progress: { activeWeeks: 3, needed: 4, missing: [] },
  eligibleFor: null,
});

const incoming = (talkieId = 't1') => ({ talkieId, fromUserId: ADA, codec: 'aac-adts' as const, startedAt: new Date().toISOString(), maxDurationMs: 30_000 });

function harness({ ack = OPENED, supported = true, coordinator = createMediaCoordinator() }: { readonly ack?: unknown; readonly supported?: boolean; readonly coordinator?: MediaCoordinator } = {}) {
  const emitted: Array<{ readonly event: string; readonly payload: unknown }> = [];
  const socket: SocketClient = {
    connected: true,
    connect: noop,
    disconnect: noop,
    on: noop,
    off: noop,
    emit: (event, payload) => void emitted.push({ event, payload }),
    emitWithAck: async (event, payload) => {
      emitted.push({ event, payload });
      return ack;
    },
  };
  const watch: WatchRealtime = (watcher) => watcher(socket);
  const capture: TalkieCaptureFactory = async ({ onFrame }) => {
    onFrame(new Uint8Array([0xff, 0xf1, 7]), 21);
    return { stop: async () => undefined };
  };
  const transport = (async () => ({ ok: true, data: null })) as unknown as HttpTransport;
  transport.request = (async () => ({ ok: true, data: appQueryClient.getQueryData(RELATION_LINKS_QUERY_KEY) ?? [] })) as HttpTransport['request'];
  const silenced: string[] = [];
  const sink: TalkieSink = { play: noop, silence: (talkieId) => void silenced.push(talkieId), release: noop };
  const store: TalkieStoreApi = createTalkieStore();
  const slot = (
    <TalkieHost
      language="fr"
      store={store}
      sink={sink}
      watch={watch}
      deps={{ source: 'gateway', transport }}
      capture={capture}
      supported={async () => supported}
      copier={async () => true}
      coordinator={coordinator}
    />
  );
  return { slot, store, emitted, silenced, coordinator };
}

const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const talkButton = () => document.querySelector<HTMLButtonElement>('[data-talkie-talk]');

const key = async (type: 'keydown' | 'keyup') => {
  await act(async () => {
    talkButton()?.dispatchEvent(new KeyboardEvent(type, { key: ' ', bubbles: true }));
  });
  await settle();
  await settle();
};

describe('le bandeau du talkie reçu', () => {
  test('dès Proche, il porte « Couper » et un micro « Parler » nommé pour le lecteur d’écran', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    const { slot, store } = harness();
    store.getState().open(incoming());
    await mount(slot);
    await settle();
    expect(document.querySelector('[data-talkie-mute="t1"]')).not.toBeNull();
    expect(talkButton()?.getAttribute('aria-label')).toBe('Maintenir pour parler à Quelqu’un — au clavier, gardez Espace enfoncé');
  });

  test('sous Proche, ou là où le navigateur n’encode pas l’AAC, pas de « Parler » — rien de grisé', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('FRIEND')]);
    const friend = harness();
    friend.store.getState().open(incoming());
    await mount(friend.slot);
    await settle();
    expect(talkButton()).toBeNull();
    expect(document.querySelector('[data-talkie-mute="t1"]')).not.toBeNull();
    unmountAll();
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('BLOOD')]);
    const unsupported = harness({ supported: false });
    unsupported.store.getState().open(incoming());
    await mount(unsupported.slot);
    await settle();
    expect(talkButton()).toBeNull();
  });

  test('maintenir « Parler » laisse la voix reçue continuer, avec « Couper », et ouvre talkie:start vers celui qui parle', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    const { slot, store, emitted, silenced } = harness();
    store.getState().open(incoming());
    await mount(slot);
    await settle();
    await key('keydown');
    expect(silenced).toEqual([]);
    expect(store.getState().active).toHaveLength(1);
    expect(emitted[0]).toEqual({ event: TALKIE_CLIENT_EVENTS.TALKIE_START, payload: { toUserId: ADA, codec: 'aac-adts' } });
    expect(talkButton()?.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-talkie-mute="t1"]')).not.toBeNull();
    await key('keyup');
    expect(emitted.some((entry) => entry.event === TALKIE_CLIENT_EVENTS.TALKIE_END)).toBe(true);
    expect(silenced).toEqual([]);
  });

  test('la voix reçue qui finit pendant la réponse retire « Couper » et laisse la prise de parole ouverte', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    const { slot, store, emitted } = harness();
    store.getState().open(incoming());
    await mount(slot);
    await settle();
    await key('keydown');
    await act(async () => store.getState().close('t1'));
    await settle();
    expect(document.querySelector('[data-talkie-mute]')).toBeNull();
    expect(talkButton()?.getAttribute('aria-pressed')).toBe('true');
    expect(emitted.some((entry) => entry.event === TALKIE_CLIENT_EVENTS.TALKIE_END)).toBe(false);
    await key('keyup');
    expect(emitted.some((entry) => entry.event === TALKIE_CLIENT_EVENTS.TALKIE_END)).toBe(true);
  });

  test('TALKIE_NOT_ALLOWED retire « Parler », sans rien dire', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    const { slot, store } = harness({ ack: { success: false, error: 'x', code: 'TALKIE_NOT_ALLOWED' } });
    store.getState().open(incoming());
    await mount(slot);
    await settle();
    await key('keydown');
    store.getState().open(incoming('t2'));
    await settle();
    expect(talkButton()).toBeNull();
    expect(document.querySelector('[data-thread-talkie-banner-notice]')).toBeNull();
  });

  test('ce qui jouait se tait à l’arrivée de la voix et reprend à sa fin', async () => {
    const coordinator = createMediaCoordinator();
    const calls = { pause: 0, resume: 0 };
    coordinator.claim('vocal', () => void (calls.pause += 1), () => void (calls.resume += 1));
    const { slot, store } = harness({ coordinator });
    await mount(slot);
    await act(async () => store.getState().open(incoming()));
    expect(calls).toEqual({ pause: 1, resume: 0 });
    expect(coordinator.interrupted()).toBe(true);
    await act(async () => store.getState().close('t1'));
    expect(calls).toEqual({ pause: 1, resume: 1 });
    expect(coordinator.interrupted()).toBe(false);
  });

  const replyWhilePlaying = async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    const coordinator = createMediaCoordinator();
    const calls = { pause: 0, resume: 0 };
    coordinator.claim('video', () => void (calls.pause += 1), () => void (calls.resume += 1));
    const { slot, store } = harness({ coordinator });
    store.getState().open(incoming());
    await mount(slot);
    await settle();
    await key('keydown');
    return { store, coordinator, calls };
  };

  test('la voix finit pendant qu’on répond : ce qui jouait reste en pause, et reprend au relâcher', async () => {
    const { store, coordinator, calls } = await replyWhilePlaying();
    await act(async () => store.getState().close('t1'));
    expect(coordinator.interrupted()).toBe(true);
    expect(calls.resume).toBe(0);
    await key('keyup');
    expect(coordinator.interrupted()).toBe(false);
    expect(calls.resume).toBe(1);
  });

  test('on relâche avant la fin de la voix : ce qui jouait reste en pause, et reprend quand elle se tait', async () => {
    const { store, coordinator, calls } = await replyWhilePlaying();
    await key('keyup');
    expect(coordinator.interrupted()).toBe(true);
    expect(calls.resume).toBe(0);
    await act(async () => store.getState().close('t1'));
    await settle();
    expect(coordinator.interrupted()).toBe(false);
    expect(calls.resume).toBe(1);
  });
});
