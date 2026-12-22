import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { SocketClient } from '@/lib/net/socket';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { bridgeCallEvents } from './call-socket-bridge';
import { callStore, type ActiveCall } from './call-store';
import { resetCallTransportForTests } from './call-transport';

/** LE PONT POSE LA CONFIRMATION DE DÉPART (#25752) sur la vraie fenêtre, et la retire avec lui. */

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

const unload = (): boolean => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('le pont retient le départ de la page pendant un appel', () => {
  test('appel connecté : retenu ; appel fini : libre ; pont détaché : libre', async () => {
    const detach = bridgeCallEvents(socket());
    await settled();
    expect(unload()).toBe(false);
    callStore.setState({ call: call('connected') });
    expect(unload()).toBe(true);
    callStore.setState({ call: null });
    expect(unload()).toBe(false);
    callStore.setState({ call: call('connected') });
    detach();
    await settled();
    expect(unload()).toBe(false);
  });

  test('sonnerie entrante : rien n’est retenu', async () => {
    const detach = bridgeCallEvents(socket());
    await settled();
    callStore.setState({ call: call('incoming') });
    expect(unload()).toBe(false);
    detach();
  });
});
