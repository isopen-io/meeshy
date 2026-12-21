import { afterEach, describe, expect, test } from 'bun:test';
import { CALL_REJOIN_GRACE_MS } from '@meeshy/shared/types/call-rules';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, ME, PEER, type FakeLink } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * CELUI QUI EST RESTÉ LIT QUE L'AUTRE SE RECONNECTE (#25359, #24471) — la marque
 * `peerReconnecting` d'un membre, posée par `call:peer-reconnecting`, levée par
 * `call:peer-reconnected`, son retour, son départ, la fin de l'appel ou la grâce
 * de rejointe. Sur le moteur entier : `call-peer-alerts.test.ts` garde le décodage.
 */

afterEach(() => resetCallTransportForTests());

const connected = async () => {
  const h = harness();
  await h.engine.start(DIRECT);
  h.advance(3_000);
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
  h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, { callId: 'call-1', signal: { type: 'answer', from: PEER, to: ME, sdp: 'v=0', negotiationId: 1 } });
  await flush();
  h.advance(1_500);
  h.linkState(h.links[0] as FakeLink, 'connected');
  return h;
};

describe('l’autre se reconnecte, dans le moteur (#25359)', () => {
  /* `participantId` de la passerelle : `CallParticipant.participantId`, jamais la ligne `p-2` que `call:participant-joined` a annoncée (#25359). */
  const reconnecting = { callId: 'call-1', participantId: 'participant-amina', userId: PEER, attempt: 1 };
  const reconnected = { callId: 'call-1', participantId: 'participant-amina', userId: PEER };

  test('#25359 — `call:peer-reconnecting` marque le pair, `call:peer-reconnected` le lève, un événement absent ne change rien', async () => {
    const h = await connected();
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, { ...reconnecting, callId: 'autre' });
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(true);
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTED, reconnected);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(false);
  });

  test('#25359 — une charge sans `userId` ne marque personne, même si son `participantId` égale une ligne connue', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, { callId: 'call-1', participantId: 'p-2', attempt: 1 });
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
  });

  test('#25359 — la marque se lève au bout de la grâce, même pendant un enregistrement d’écran du pair', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: true, kind: 'recording' });
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    h.advance(CALL_REJOIN_GRACE_MS - 1);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(true);
    h.advance(1);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(false);
    expect(h.call()?.members[PEER]?.capturing).toBe(true);
  });

  test('#25359 — le lien dégradé du pair s’éteint aussi pendant qu’il enregistre l’écran', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: true, kind: 'recording' });
    h.engine.handle(SERVER_EVENTS.CALL_QUALITY_ALERT, { callId: 'call-1', userId: PEER, metric: 'rtt' });
    expect(h.call()?.members[PEER]?.weakNetwork).toBe(true);
    h.advance(15_000);
    expect(h.call()?.members[PEER]?.weakNetwork).toBe(false);
    expect(h.call()?.members[PEER]?.capturing).toBe(true);
  });

  test('#25359 — une nouvelle reconnexion après un retour repart pour une grâce entière', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    h.advance(10_000);
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTED, reconnected);
    h.advance(10_000);
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, { ...reconnecting, attempt: 2 });
    h.advance(CALL_REJOIN_GRACE_MS - 1);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(true);
    h.advance(1);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(false);
  });

  test('#25359 — la marque se lève quand le pair revient dans l’appel', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
  });

  test('#25359 — la marque part avec le pair qui quitte l’appel de groupe', async () => {
    const h = harness();
    await h.engine.start({ ...DIRECT, isGroup: true });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-3', userId: 'u-b', username: 'bruno', displayName: 'Bruno' } });
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(true);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_LEFT, { callId: 'call-1', participantId: 'p-2', userId: PEER });
    expect(h.call()?.phase.kind).not.toBe('ended');
    expect(h.call()?.members[PEER]).toBeUndefined();
    h.advance(CALL_REJOIN_GRACE_MS);
    expect(h.call()?.members[PEER]).toBeUndefined();
  });

  test('#25359 — la marque se lève avec l’appel qui finit, et aucune minuterie ne survit', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    h.engine.hangup();
    expect(h.call()?.phase.kind).toBe('ended');
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
    h.advance(CALL_REJOIN_GRACE_MS);
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
  });
});
