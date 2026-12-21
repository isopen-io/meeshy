import { describe, expect, test } from 'bun:test';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { CallPeerReconnectedEvent, CallPeerReconnectingEvent } from '@meeshy/shared/types/video-call';
import { CALL_REJOIN_GRACE_MS } from '@meeshy/shared/types/call-rules';

import { peerAlert, PEER_RECONNECTING_GRACE_MS, QUALITY_ALERT_TTL_MS, SCREENSHOT_ALERT_TTL_MS } from './call-peer-alerts';

const ids = new Map([['p-nadia', 'u-nadia']]);
const resolve = (userId: string | null, participantId: string | null): string | null => userId ?? (participantId === null ? null : (ids.get(participantId) ?? null));

describe('les alertes d’un pair pendant l’appel (#8047)', () => {
  test('`call:quality-alert` : le lien du pair est instable, le temps que la passerelle le redise', () => {
    const alert = peerAlert(SERVER_EVENTS.CALL_QUALITY_ALERT, { callId: 'c1', participantId: 'p-nadia', userId: 'u-nadia', metric: 'packetLoss', value: 9, threshold: 5 }, resolve);
    expect(alert).toEqual({ callId: 'c1', userId: 'u-nadia', patch: { weakNetwork: true }, clearAfterMs: QUALITY_ALERT_TTL_MS, reset: { weakNetwork: false }, capture: null, recording: null });
  });

  test('un invité sans `userId` se retrouve par son `participantId`', () => {
    const alert = peerAlert(SERVER_EVENTS.CALL_QUALITY_ALERT, { callId: 'c1', participantId: 'p-nadia', metric: 'rtt', value: 400, threshold: 300 }, resolve);
    expect(alert?.userId).toBe('u-nadia');
  });

  test('`call:screen-capture-alert` : la capture commence, puis s’arrête — sans minuterie', () => {
    expect(peerAlert(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'c1', participantId: 'p-nadia', userId: 'u-nadia', isCapturing: true }, resolve)).toEqual({ callId: 'c1', userId: 'u-nadia', patch: { capturing: true }, clearAfterMs: null, reset: { capturing: false }, capture: 'recording', recording: true });
    expect(peerAlert(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'c1', participantId: 'p-nadia', userId: 'u-nadia', isCapturing: false }, resolve)?.patch).toEqual({ capturing: false });
  });

  test('#16665 — la fin d’une capture ponctuelle relayée pour les clients d’avant est ignorée', () => {
    expect(peerAlert(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'c1', userId: 'u-nadia', isCapturing: false, kind: 'screenshot' }, resolve)).toBeNull();
  });

  test('#16665 — une capture ponctuelle s’annonce puis s’éteint seule, et entre au journal', () => {
    expect(peerAlert(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'c1', userId: 'u-nadia', isCapturing: true, kind: 'screenshot' }, resolve)).toEqual({ callId: 'c1', userId: 'u-nadia', patch: { capturing: true }, clearAfterMs: SCREENSHOT_ALERT_TTL_MS, reset: { capturing: false }, capture: 'screenshot', recording: null });
  });

  /* Témoin qui ÉVOLUE (#24130, directive du 2026-12-16) : la fin d'un enregistrement d'écran éteignait la puce sans rien inscrire ; elle entre désormais au journal. */
  test('#24130 — la fin d’un enregistrement d’écran éteint la puce ET s’inscrit au journal', () => {
    const alert = peerAlert(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'c1', userId: 'u-nadia', isCapturing: false, kind: 'recording' }, resolve);
    expect(alert?.patch).toEqual({ capturing: false });
    expect(alert?.capture).toBe('recording-stopped');
    expect(alert?.recording).toBe(false);
  });

  test('#24130 — un client d’avant #16665 (sans `kind`) qui arrête son enregistrement s’inscrit de même', () => {
    expect(peerAlert(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'c1', userId: 'u-nadia', isCapturing: false }, resolve)?.capture).toBe('recording-stopped');
  });

  test('une charge mal formée, un pair inconnu ou un autre événement ne rendent rien', () => {
    expect(peerAlert(SERVER_EVENTS.CALL_QUALITY_ALERT, { callId: 'c1', participantId: 'p-inconnu', metric: 'rtt' }, resolve)).toBeNull();
    expect(peerAlert(SERVER_EVENTS.CALL_QUALITY_ALERT, { participantId: 'p-nadia', metric: 'rtt' }, resolve)).toBeNull();
    expect(peerAlert(SERVER_EVENTS.CALL_QUALITY_ALERT, { callId: 'c1', userId: 'u-nadia', metric: 'volume' }, resolve)).toBeNull();
    expect(peerAlert(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'c1', userId: 'u-nadia', isCapturing: 'oui' }, resolve)).toBeNull();
    expect(peerAlert(SERVER_EVENTS.CALL_ENDED, { callId: 'c1', userId: 'u-nadia' }, resolve)).toBeNull();
  });
});

/* Les charges ci-dessous ont la forme de `relayPeerReconnecting` / `relayPeerReconnected` (`services/gateway/src/socketio/call-peer-reconnection.ts`) : `userId` est la socket authentifiée, `participantId` est `CallParticipant.participantId` (la clé vers `Participant.id`, rendue par `resolveActiveCallParticipantId`) — PAS la ligne `CallParticipant` que `call:participant-joined` / `call:participant-left` portent, et que la carte `ids` tient. */
const reconnecting: CallPeerReconnectingEvent = { callId: 'c1', participantId: 'participant-nadia', userId: 'u-nadia', attempt: 2 };
const reconnected: CallPeerReconnectedEvent = { callId: 'c1', participantId: 'participant-nadia', userId: 'u-nadia' };

describe('l’autre se reconnecte (#25359, #24471)', () => {
  test('la grâce écrite ici est celle de la loi partagée', () => {
    expect(PEER_RECONNECTING_GRACE_MS).toBe(CALL_REJOIN_GRACE_MS);
  });

  test('`call:peer-reconnecting` marque le pair, pour la durée de la grâce de rejointe', () => {
    expect(peerAlert(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting, resolve)).toEqual({ callId: 'c1', userId: 'u-nadia', patch: { peerReconnecting: true }, clearAfterMs: PEER_RECONNECTING_GRACE_MS, reset: { peerReconnecting: false }, capture: null, recording: null });
  });

  test('`call:peer-reconnected` lève la marque, sans minuterie', () => {
    expect(peerAlert(SERVER_EVENTS.CALL_PEER_RECONNECTED, reconnected, resolve)).toEqual({ callId: 'c1', userId: 'u-nadia', patch: { peerReconnecting: false }, clearAfterMs: null, reset: { peerReconnecting: false }, capture: null, recording: null });
  });

  test('le pair se retrouve par son `userId`, JAMAIS par `participantId` : les deux espaces d’identité ne se comparent pas', () => {
    expect(peerAlert(SERVER_EVENTS.CALL_PEER_RECONNECTING, { ...reconnecting, participantId: 'p-nadia', userId: 'u-karim' }, resolve)?.userId).toBe('u-karim');
    expect(peerAlert(SERVER_EVENTS.CALL_PEER_RECONNECTING, { callId: 'c1', participantId: 'p-nadia', attempt: 1 }, resolve)).toBeNull();
    expect(peerAlert(SERVER_EVENTS.CALL_PEER_RECONNECTED, { callId: 'c1', participantId: 'p-nadia' }, resolve)).toBeNull();
  });

  test('une charge sans appel ni identité ne marque personne', () => {
    expect(peerAlert(SERVER_EVENTS.CALL_PEER_RECONNECTING, { participantId: 'participant-nadia', userId: 'u-nadia' }, resolve)).toBeNull();
    expect(peerAlert(SERVER_EVENTS.CALL_PEER_RECONNECTING, { callId: 'c1' }, resolve)).toBeNull();
    expect(peerAlert(SERVER_EVENTS.CALL_PEER_RECONNECTED, 'x', resolve)).toBeNull();
  });
});
