import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { mediaCoordinator } from '@/lib/view/media-coordinator';
import type { SocketClient } from '@/lib/net/socket';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { bridgeCallEvents } from './call-socket-bridge';
import { callStore, type ActiveCall } from './call-store';
import { resetCallTransportForTests } from './call-transport';

/** LE PONT BRANCHE LA LOI DE LA SONNERIE (#25901), une seule fois, et un détachement du pont ne rend pas le son sous la voix. */
beforeAll(() => ensureHappyDomRegistered());
afterAll(async () => releaseHappyDomIfRegistered());
afterEach(() => {
  resetCallTransportForTests();
  callStore.setState({ call: null });
});

const socket = (): SocketClient =>
  ({ connected: true, connect: () => undefined, disconnect: () => undefined, on: () => undefined, off: () => undefined, emit: () => undefined }) as SocketClient;

const call = (kind: 'incoming' | 'connected'): ActiveCall =>
  ({ callId: '6650c0ffee0000000000c412', conversationId: 'c-1', media: 'audio', direction: 'incoming', isGroup: false, title: 'Awa', avatar: null, callerName: null, initiatorId: null, invitedBy: null, phase: { kind }, connectedAt: 0, endedDurationSec: null, micMuted: false, cameraOn: false, facing: 'user', screenSharing: false, members: {}, display: 'full', localStream: null, remoteStreams: {}, captions: [], captionsMode: 'off', captionPeers: [], transcription: 'idle', quality: null, preview: null, previewed: false }) as ActiveCall;

test('une sonnerie reçue par le pont baisse le son ; décrocher interrompt ; la fin reprend', async () => {
  const detach = bridgeCallEvents(socket());
  await import('./call-ring-playback-live');
  await new Promise((resolve) => setTimeout(resolve, 0));
  callStore.setState({ call: call('incoming') });
  expect(mediaCoordinator.ducked()).toBe(true);
  callStore.setState({ call: call('connected') });
  expect(mediaCoordinator.ducked()).toBe(false);
  expect(mediaCoordinator.interrupted()).toBe(true);
  detach();
  expect(mediaCoordinator.interrupted()).toBe(true);
  callStore.setState({ call: { ...call('connected'), phase: { kind: 'ended', reason: 'local', detail: null } } });
  expect(mediaCoordinator.interrupted()).toBe(true);
  callStore.setState({ call: null });
  await Promise.resolve();
  expect(mediaCoordinator.interrupted()).toBe(false);
});
