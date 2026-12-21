import { afterEach, describe, expect, test } from 'bun:test';

import type { SocketClient } from '@/lib/net/socket';

import { bridgeCallEvents } from './call-socket-bridge';
import { callSignalingStore, signalingDegraded, watchCallSignaling } from './call-signaling';
import { CALL_STATE_ICON_KEY, CALL_STATE_ICON_ORDER, callStateIcons, type CallStateContext } from './call-state-icon';
import type { CallMember } from './call-store';
import { resetCallTransportForTests } from './call-transport';

/**
 * #24129 — un état de l'appel se dit par une ICÔNE (`CallStateIcon.swift`) : l'ordre de la rangée,
 * une icône par état, et l'état « serveur déconnecté » dérivé de la socket quand l'appel est établi.
 */

afterEach(() => {
  resetCallTransportForTests();
  callSignalingStore.setState({ connected: true });
});

const member = (overrides: Partial<CallMember> = {}): CallMember => ({ userId: 'u-a', name: 'Amina', avatar: null, micMuted: false, cameraOn: false, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected', ...overrides });
const poor = { level: 'poor', packetLoss: 0, rtt: 0, jitter: 0, audioKbps: 0, videoKbps: 0, survival: 'sending' } as const;
const call = (overrides: Partial<Parameters<typeof callStateIcons>[0]> = {}): Parameters<typeof callStateIcons>[0] => ({ phase: { kind: 'connected' }, micMuted: false, members: { a: member() }, quality: null, isGroup: false, ...overrides });
const context = (overrides: Partial<CallStateContext> = {}): CallStateContext => ({ online: true, signalingConnected: true, layout: 'portrait', ...overrides });

describe('la rangée d’icônes', () => {
  test('un appel sain ne montre aucune icône', () => {
    expect(callStateIcons(call(), context())).toEqual([]);
  });

  test('chaque état a SON icône, et tous ensemble se lisent dans l’ordre d’iOS', () => {
    const everything = callStateIcons(call({ phase: { kind: 'reconnecting' }, micMuted: true, quality: poor, members: { a: member({ micMuted: true }) } }), context({ online: false }));
    expect(everything).toEqual(['reconnecting', 'offline', 'mic-muted', 'peer-muted']);
    expect(callStateIcons(call({ micMuted: true, quality: poor, members: { a: member({ micMuted: true }) } }), context({ signalingConnected: false }))).toEqual(['weak-network', 'mic-muted', 'peer-muted', 'signaling-degraded']);
    expect(CALL_STATE_ICON_ORDER).toEqual(['reconnecting', 'offline', 'weak-network', 'mic-muted', 'peer-muted', 'signaling-degraded']);
  });

  test('chaque icône a une phrase complète pour nom accessible', () => {
    expect(new Set(CALL_STATE_ICON_ORDER.map((icon) => CALL_STATE_ICON_KEY[icon])).size).toBe(CALL_STATE_ICON_ORDER.length);
  });

  test('le réseau absent prend la place du réseau faible : une seule icône de réseau', () => {
    expect(callStateIcons(call({ quality: poor }), context({ online: false }))).toEqual(['offline']);
    expect(callStateIcons(call({ quality: poor }), context())).toEqual(['weak-network']);
  });

  test('« Micro coupé » reste à l’appel audio à deux ; le pair muet ne se dit pas en groupe', () => {
    expect(callStateIcons(call({ micMuted: true }), context({ layout: 'video-duo' }))).toEqual([]);
    expect(callStateIcons(call({ isGroup: true, members: { a: member({ micMuted: true }) } }), context())).toEqual([]);
  });
});

describe('le serveur déconnecté', () => {
  test('socket perdue appel établi ⇒ l’icône', () => {
    expect(callStateIcons(call(), context({ signalingConnected: false }))).toEqual(['signaling-degraded']);
    expect(signalingDegraded({ callEstablished: true, socketConnected: false })).toBe(true);
  });

  test('socket perdue hors appel établi (sonnerie, connexion, fin) ⇒ rien', () => {
    for (const kind of ['incoming', 'outgoing', 'connecting'] as const) {
      expect(callStateIcons(call({ phase: { kind } as never }), context({ signalingConnected: false }))).toEqual([]);
    }
    expect(signalingDegraded({ callEstablished: false, socketConnected: false })).toBe(false);
    expect(signalingDegraded({ callEstablished: true, socketConnected: true })).toBe(false);
  });

  test('le pont lit la socket : perdue puis revenue', () => {
    const handlers = new Map<string, () => void>();
    const socket = { connected: true, on: (event: string, handler: () => void) => handlers.set(event, handler), off: (event: string) => handlers.delete(event) } as unknown as SocketClient;
    const unwatch = watchCallSignaling(socket);
    expect(callSignalingStore.getState().connected).toBe(true);
    handlers.get('disconnect')?.();
    expect(callSignalingStore.getState().connected).toBe(false);
    handlers.get('connect')?.();
    expect(callSignalingStore.getState().connected).toBe(true);
    handlers.get('disconnect')?.();
    unwatch();
    expect(callSignalingStore.getState().connected).toBe(true);
    expect(handlers.size).toBe(0);
  });

  test('bridgeCallEvents branche la lecture de la socket et la débranche', () => {
    const handlers = new Map<string, () => void>();
    const socket = { connected: false, on: (event: string, handler: () => void) => handlers.set(event, handler), off: () => undefined, emit: () => undefined } as unknown as SocketClient;
    const detach = bridgeCallEvents(socket, { loadLiveFrame: () => new Promise(() => undefined) });
    expect(callSignalingStore.getState().connected).toBe(false);
    detach();
    expect(callSignalingStore.getState().connected).toBe(true);
  });
});
