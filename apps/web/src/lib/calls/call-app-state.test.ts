import { describe, expect, test } from 'bun:test';

import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events';

import { bindCallAppState } from './call-app-state';
import { createCallStore, type ActiveCall, type CallPhase } from './call-store';

const call = (phase: CallPhase, callId = 'call-1'): ActiveCall =>
  ({ callId, conversationId: 'c', media: 'audio', direction: 'outgoing', isGroup: false, title: 'A', avatar: null, callerName: null, phase, connectedAt: null, endedDurationSec: null, micMuted: false, cameraOn: false, facing: 'user', screenSharing: false, members: {}, display: 'full', localStream: null, remoteStreams: {}, captions: [], captionsMode: 'off', captionPeers: [], preview: null, previewed: false, transcription: 'idle', initiatorId: null, invitedBy: null, quality: null }) as ActiveCall;

const setup = ({ connected = true }: { readonly connected?: boolean } = {}) => {
  const store = createCallStore();
  const emitted: { event: string; payload: unknown }[] = [];
  let visible = true;
  let up = connected;
  const listeners = new Set<() => void>();
  const connects = new Set<() => void>();
  const stop = bindCallAppState({
    store,
    visible: () => visible,
    onVisibilityChange: (l) => (listeners.add(l), () => listeners.delete(l)),
    emit: (event, payload) => emitted.push({ event, payload }),
    connected: () => up,
    onConnect: (l) => (connects.add(l), () => connects.delete(l)),
    participantId: () => 'u-1',
  });
  return {
    store,
    emitted,
    stop,
    listeners,
    show: (v: boolean) => ((visible = v), listeners.forEach((l) => l())),
    phase: (p: CallPhase | null, id?: string) => store.setState({ call: p === null ? null : call(p, id) }),
    reconnect: () => connects.forEach((l) => l()),
    online: (v: boolean) => (up = v),
  };
};

describe('bindCallAppState — l’onglet caché le dit à la passerelle', () => {
  test('onglet caché en appel : call:backgrounded une seule fois', () => {
    const h = setup();
    h.phase({ kind: 'connected' });
    h.show(false);
    h.show(false);
    h.phase({ kind: 'reconnecting' });
    expect(h.emitted).toEqual([{ event: CLIENT_EVENTS.CALL_BACKGROUNDED, payload: { callId: 'call-1', participantId: 'u-1' } }]);
  });

  test('revenu au premier plan : call:foregrounded', () => {
    const h = setup();
    h.phase({ kind: 'connected' });
    h.show(false);
    h.show(true);
    expect(h.emitted.map((e) => e.event)).toEqual([CLIENT_EVENTS.CALL_BACKGROUNDED, CLIENT_EVENTS.CALL_FOREGROUNDED]);
  });

  test('pendant la sonnerie aussi', () => {
    const h = setup();
    h.phase({ kind: 'incoming' });
    h.show(false);
    expect(h.emitted.map((e) => e.event)).toEqual([CLIENT_EVENTS.CALL_BACKGROUNDED]);
  });

  test('hors appel : rien', () => {
    const h = setup();
    h.show(false);
    h.show(true);
    h.phase({ kind: 'ended', reason: 'local', detail: null });
    h.show(false);
    expect(h.emitted).toEqual([]);
  });

  test('un appel qui commence onglet caché le dit ; sa fin n’émet rien de plus', () => {
    const h = setup();
    h.show(false);
    h.phase({ kind: 'outgoing' });
    h.phase({ kind: 'ended', reason: 'local', detail: null });
    h.show(true);
    expect(h.emitted.map((e) => e.event)).toEqual([CLIENT_EVENTS.CALL_BACKGROUNDED]);
  });

  test('socket coupée : rien n’est perdu, le signal part à la réauthentification', () => {
    const h = setup({ connected: false });
    h.phase({ kind: 'connected' });
    h.show(false);
    expect(h.emitted).toEqual([]);
    h.online(true);
    h.reconnect();
    expect(h.emitted.map((e) => e.event)).toEqual([CLIENT_EVENTS.CALL_BACKGROUNDED]);
  });

  test('retour au premier plan socket coupée : call:foregrounded part à la réauthentification', () => {
    const h = setup();
    h.phase({ kind: 'connected' });
    h.show(false);
    h.online(false);
    h.show(true);
    h.online(true);
    h.reconnect();
    expect(h.emitted.map((e) => e.event)).toEqual([CLIENT_EVENTS.CALL_BACKGROUNDED, CLIENT_EVENTS.CALL_FOREGROUNDED]);
  });

  test('réauthentification onglet caché : la nouvelle socket le réapprend, une fois', () => {
    const h = setup();
    h.phase({ kind: 'connected' });
    h.show(false);
    h.reconnect();
    h.show(false);
    expect(h.emitted.map((e) => e.event)).toEqual([CLIENT_EVENTS.CALL_BACKGROUNDED, CLIENT_EVENTS.CALL_BACKGROUNDED]);
  });

  test('un nouvel appel ne dit rien de l’ancien', () => {
    const h = setup();
    h.phase({ kind: 'connected' }, 'call-1');
    h.show(false);
    h.show(true);
    h.show(false);
    h.phase({ kind: 'incoming' }, 'call-2');
    h.show(true);
    expect(h.emitted).toEqual([
      { event: CLIENT_EVENTS.CALL_BACKGROUNDED, payload: { callId: 'call-1', participantId: 'u-1' } },
      { event: CLIENT_EVENTS.CALL_FOREGROUNDED, payload: { callId: 'call-1', participantId: 'u-1' } },
      { event: CLIENT_EVENTS.CALL_BACKGROUNDED, payload: { callId: 'call-1', participantId: 'u-1' } },
      { event: CLIENT_EVENTS.CALL_BACKGROUNDED, payload: { callId: 'call-2', participantId: 'u-1' } },
      { event: CLIENT_EVENTS.CALL_FOREGROUNDED, payload: { callId: 'call-2', participantId: 'u-1' } },
    ]);
  });

  test('écouteur retiré à la fin : plus aucun signal', () => {
    const h = setup();
    h.stop();
    expect(h.listeners.size).toBe(0);
    h.phase({ kind: 'connected' });
    h.show(false);
    expect(h.emitted).toEqual([]);
  });
});
