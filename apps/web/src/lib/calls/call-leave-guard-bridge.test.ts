import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { SocketClient } from '@/lib/net/socket';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { bridgeCallEvents } from './call-socket-bridge';
import { callStore, type ActiveCall } from './call-store';
import { resetCallTransportForTests } from './call-transport';

/**
 * LE PONT POSE LA CONFIRMATION DE DÉPART (#25752) sur la vraie fenêtre, et la retire avec lui.
 *
 * `bun test` partage UN processus entre tous les fichiers : un pont qu'un autre fichier n'a pas
 * détaché suit le même magasin et la même fenêtre. Le témoin isole donc l'écouteur de CE pont —
 * celui que la fenêtre reçoit pendant sa pose, l'appel déjà vivant — au lieu de lire la fenêtre
 * entière, que ces écouteurs étrangers rendraient retenue quoi que fasse ce pont.
 */

const call = (kind: 'connected' | 'incoming'): ActiveCall =>
  ({ callId: '6650c0ffee0000000000c412', conversationId: 'c-1', media: 'audio', direction: 'outgoing', isGroup: false, title: 'Awa', avatar: null, callerName: null, initiatorId: null, invitedBy: null, phase: { kind }, connectedAt: 0, endedDurationSec: null, micMuted: false, cameraOn: false, facing: 'user', screenSharing: false, members: {}, display: 'full', localStream: null, remoteStreams: {}, captions: [], captionsMode: 'off', captionPeers: [], transcription: 'idle', quality: null, preview: null, previewed: false }) as ActiveCall;

beforeAll(() => ensureHappyDomRegistered());
afterAll(async () => releaseHappyDomIfRegistered());
afterEach(() => {
  resetCallTransportForTests();
  callStore.setState({ call: null });
});

const socket = (): SocketClient =>
  ({ connected: true, connect: () => undefined, disconnect: () => undefined, on: () => undefined, off: () => undefined, emit: () => undefined }) as SocketClient;

const settled = async (): Promise<void> => {
  await import('./call-leave-guard');
  await new Promise((resolve) => setTimeout(resolve, 0));
};

type Listener = EventListenerOrEventListenerObject;
type Method = 'addEventListener' | 'removeEventListener';

/** Enregistre les écouteurs `beforeunload` passés à `method` ; rend la fonction qui défait la pose. */
const recordUnload = (method: Method, into: Listener[]): (() => void) => {
  const own = Object.getOwnPropertyDescriptor(window, method);
  const original: (type: string, listener: Listener, options?: boolean | AddEventListenerOptions) => void = window[method];
  Object.defineProperty(window, method, {
    configurable: true,
    writable: true,
    value(this: Window, type: string, listener: Listener, options?: boolean | AddEventListenerOptions) {
      if (type === 'beforeunload') into.push(listener);
      return original.call(this, type, listener, options);
    },
  });
  return () => {
    if (own) Object.defineProperty(window, method, own);
    else Reflect.deleteProperty(window, method);
  };
};

/** Les écouteurs `beforeunload` que la fenêtre reçoit et perd pendant `run`. */
const watchUnload = async (run: (seen: { readonly added: Listener[]; readonly removed: Listener[] }) => Promise<void>): Promise<void> => {
  const seen = { added: [] as Listener[], removed: [] as Listener[] };
  const restoreAdd = recordUnload('addEventListener', seen.added);
  const restoreRemove = recordUnload('removeEventListener', seen.removed);
  try {
    await run(seen);
  } finally {
    restoreAdd();
    restoreRemove();
  }
};

const retains = (listener: Listener | undefined): boolean => {
  const event = new Event('beforeunload', { cancelable: true });
  if (typeof listener === 'function') listener(event);
  else listener?.handleEvent(event);
  return event.defaultPrevented;
};

describe('le pont retient le départ de la page pendant un appel', () => {
  test('appel connecté : le pont pose un écouteur qui retient, et le retire en se détachant', async () => {
    callStore.setState({ call: call('connected') });
    await watchUnload(async (seen) => {
      const detach = bridgeCallEvents(socket());
      await settled();
      expect(seen.added).toHaveLength(1);
      expect(retains(seen.added[0])).toBe(true);
      detach();
      await settled();
      expect(seen.removed).toEqual(seen.added);
    });
  });

  test('sonnerie entrante : le pont ne pose rien', async () => {
    callStore.setState({ call: call('incoming') });
    await watchUnload(async (seen) => {
      const detach = bridgeCallEvents(socket());
      await settled();
      expect(seen.added).toHaveLength(0);
      detach();
      await settled();
    });
  });
});
