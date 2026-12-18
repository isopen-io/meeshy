import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import type { SocketClient } from '@/lib/net/socket';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { patchGlobal, type RendreGlobal } from '@/test-support/global-patch';

import { attachCallAppState } from './call-app-state-live';
import { bridgeCallEvents } from './call-socket-bridge';
import { callStore, type ActiveCall } from './call-store';
import { resetCallTransportForTests } from './call-transport';

/**
 * LE PONT BRANCHE L'ONGLET SUR LA PASSERELLE (#24474) — `call-app-state-live`, chargé par
 * `import()` : un appel en cours, l'onglet caché ⇒ `call:backgrounded` sur la socket réelle ;
 * le pont détaché, plus rien ne part.
 */

const CALL = '6650c0ffee0000000000c412';

const call = { callId: CALL, conversationId: 'c-1', media: 'audio', direction: 'outgoing', isGroup: false, title: 'Awa', avatar: null, callerName: null, initiatorId: null, invitedBy: null, phase: { kind: 'connected' }, connectedAt: 0, endedDurationSec: null, micMuted: false, cameraOn: false, facing: 'user', screenSharing: false, members: {}, display: 'full', localStream: null, remoteStreams: {}, captions: [], captionsMode: 'off', captionPeers: [], transcription: 'idle', quality: null, preview: null, previewed: false } as ActiveCall;

const ACCOUNT = { status: 'authenticated', token: 'jwt', sessionToken: 's', expiresAt: Number.MAX_SAFE_INTEGER, user: { id: 'u-moi', username: 'moi', displayName: 'Moi' } } as unknown as AuthenticatedSession;

let visibility: DocumentVisibilityState = 'visible';

/* La pose d'un global se rend par DESCRIPTEUR, et le pas-de-deux est écrit une fois (#21721, #24682) : un accesseur
   sans mutateur laissé derrière fait LEVER toute affectation à `visibilityState` dans les fichiers suivants du même
   processus `bun test` — la famille des 199 rouges d'#21658. */
let rendreVisibility: RendreGlobal = () => undefined;

beforeAll(() => {
  ensureHappyDomRegistered();
  rendreVisibility = patchGlobal(document, 'visibilityState', { configurable: true, get: () => visibility });
});

afterAll(async () => {
  rendreVisibility();
  await releaseHappyDomIfRegistered();
});
const setVisibility = (state: DocumentVisibilityState): void => {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
};

const fakeSocket = () => {
  const emitted: { event: string; payload: unknown }[] = [];
  const socket: SocketClient = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    on: () => undefined,
    off: () => undefined,
    emit: (event: string, payload?: unknown) => void emitted.push({ event, payload }),
  };
  return { socket, emitted };
};

const settled = async (): Promise<void> => {
  await import('./call-app-state-live');
  await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => {
  resetCallTransportForTests();
  callStore.setState({ call: null });
  sessionStore.setState({ session: { status: 'anonymous' } });
  visibility = 'visible';
});

describe('le pont de l’onglet en arrière-plan', () => {
  test('onglet caché pendant un appel : call:backgrounded part ; pont détaché, plus rien', async () => {
    sessionStore.setState({ session: ACCOUNT });
    callStore.setState({ call });
    const { socket, emitted } = fakeSocket();
    const detach = bridgeCallEvents(socket);
    await settled();
    setVisibility('hidden');
    const lifecycle = () => emitted.filter((e) => e.event === CLIENT_EVENTS.CALL_BACKGROUNDED || e.event === CLIENT_EVENTS.CALL_FOREGROUNDED);
    expect(lifecycle()).toEqual([{ event: CLIENT_EVENTS.CALL_BACKGROUNDED, payload: { callId: CALL, participantId: 'u-moi' } }]);
    detach();
    await settled();
    setVisibility('visible');
    expect(lifecycle()).toHaveLength(1);
  });

  test('le document retiré après coup (page déchargée) : un changement d’appel ne lève rien', async () => {
    sessionStore.setState({ session: ACCOUNT });
    const { socket, emitted } = fakeSocket();
    const detach = attachCallAppState(socket);
    await releaseHappyDomIfRegistered();
    expect(() => callStore.setState({ call })).not.toThrow();
    detach();
    expect(emitted).toEqual([]);
  });
});
