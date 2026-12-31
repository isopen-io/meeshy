import { afterAll, describe, expect, test } from 'bun:test';

import { callStore, type ActiveCall } from '@/lib/calls/call-store';

/**
 * L'ÉTAT D'APPEL NE TRAVERSE PAS LES TÉMOINS (#18596) — jumelle de
 * `caption-reveals-isolation.test.tsx` et de `typing-isolation.test.ts`.
 *
 * `callStore` est un singleton de module sans point de remise à zéro exporté :
 * un appel, un `waiting`, un `notice` ou un `feedback` laissés par un fichier
 * survivent au suivant, qui repart alors d'un état que personne n'a servi.
 * Chaque témoin doit repartir de `{ call: null, waiting: null, notice: null,
 * feedback: null }`, sans contournement local (`beforeEach` de
 * `call-captions-panel.test.tsx:87-91`).
 */
const call: ActiveCall = {
  callId: 'call-isolation',
  conversationId: 'c-isolation',
  media: 'audio',
  direction: 'outgoing',
  isGroup: false,
  title: 'Nadia',
  avatar: null,
  callerName: null,
  phase: { kind: 'connected' },
  connectedAt: 0,
  endedDurationSec: null,
  micMuted: false,
  cameraOn: false,
  facing: 'user',
  screenSharing: false,
  members: {},
  display: 'full',
  localStream: null,
  remoteStreams: {},
  captions: [],
  captionsMode: 'translated',
  captionPeers: [],
  transcription: 'idle',
  preview: null,
  previewed: false,
  quality: null,
  initiatorId: null,
  invitedBy: null,
};

const { call: callBefore, waiting, notice, feedback } = callStore.getState();
afterAll(() => callStore.setState({ call: callBefore, waiting, notice, feedback }));

describe('l’état d’appel ne traverse pas les témoins (#18596)', () => {
  test('un témoin pose un appel, un waiting, un notice et un feedback', () => {
    callStore.setState({
      call,
      waiting: { callId: 'call-attente', conversationId: 'c-attente', media: 'audio', callerName: 'Nadia', callerAvatar: null, isGroup: false, title: 'Nadia' },
      notice: 'already-in-call',
      feedback: { callId: 'call-isolation', title: 'Nadia', media: 'audio' },
    });
    expect(callStore.getState().call?.callId).toBe('call-isolation');
    expect(callStore.getState().waiting?.callId).toBe('call-attente');
    expect(callStore.getState().notice).toBe('already-in-call');
    expect(callStore.getState().feedback?.callId).toBe('call-isolation');
  });

  test('le témoin suivant repart de quatre champs nuls', () => {
    expect(callStore.getState().call).toBeNull();
    expect(callStore.getState().waiting).toBeNull();
    expect(callStore.getState().notice).toBeNull();
    expect(callStore.getState().feedback).toBeNull();
  });
});
