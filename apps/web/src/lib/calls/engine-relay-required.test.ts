import { describe, expect, test } from 'bun:test';

import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

import { DIRECT, harness, PEER, type FakeLink } from '@/test-support/call-engine-harness';

import { callStatusKey, canRetry } from './call-view';

const joined = (h: ReturnType<typeof harness>) =>
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });

describe('appel masqué sans relais TURN (#11507)', () => {
  test('le lien reçoit un rappel d’échec « relais manquant » ; l’appel se termine avec son motif et le serveur l’apprend', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    joined(h);
    const link = h.links[0] as FakeLink;
    expect(link.deps.onRelayMissing).toBeDefined();
    link.deps.onRelayMissing?.();
    expect(h.call()?.phase).toMatchObject({ kind: 'ended', reason: 'failed', detail: 'RELAY_REQUIRED' });
    expect(h.requested.some(([event]) => event === CLIENT_EVENTS.CALL_END)).toBe(true);
  });

  test('la fin part avec la raison « failed » : le serveur ne la range pas en appel manqué', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    joined(h);
    (h.links[0] as FakeLink).deps.onRelayMissing?.();
    expect(h.requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-1', reason: 'failed' }]]);
  });

  test('le motif a son libellé propre, et « Réessayer » n’est pas proposé (le même essai échouerait)', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    joined(h);
    (h.links[0] as FakeLink).deps.onRelayMissing?.();
    const call = h.call();
    expect(call).not.toBeNull();
    if (call === null) return;
    expect(callStatusKey(call)).toBe('call.ended.relayRequired');
    expect(canRetry(call)).toBe(false);
  });

  test('un rappel d’échec tardif, l’appel déjà fini, ne quitte pas le serveur une seconde fois', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    joined(h);
    const [first] = h.links as FakeLink[];
    first?.deps.onRelayMissing?.();
    first?.deps.onRelayMissing?.();
    expect(h.requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END)).toHaveLength(1);
  });
});
