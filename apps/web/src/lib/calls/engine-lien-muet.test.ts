import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, harness, PEER, type FakeLink } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * LE LIEN MUET, BRANCHÉ DANS LE MOTEUR (#24463) — la boucle de qualité porte la loi
 * (`call-quality-loop-half-open.test.ts`) ; ces témoins prouvent ce que le moteur lui
 * remet : la relance d'UN lien, et le silence déclaré du pair (micro ET caméra coupés,
 * aucun écran partagé), lu sur son membre.
 */

afterEach(() => resetCallTransportForTests());

const connected = async () => {
  const h = harness();
  await h.engine.start(DIRECT);
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
  h.linkState(h.links[0] as FakeLink, 'connected');
  h.advance(2_000);
  return h;
};

const asked = (h: ReturnType<typeof harness>): number => h.emitted.filter(([event]) => event === CLIENT_EVENTS.CALL_REQUEST_ICE_SERVERS).length;

const toggled = (mediaType: 'audio' | 'video' | 'screen', enabled: boolean) => ({ callId: 'call-1', participantId: 'p-2', mediaType, enabled });

describe('le moteur soigne le lien muet (#24463)', () => {
  test('la relance demandée par la boucle relance le lien de CE pair, et lui seul', async () => {
    const h = await connected();
    h.qualityDeps()?.heal?.(PEER);
    h.qualityDeps()?.heal?.('u-inconnu');
    expect(h.links.map((link) => link.restarts)).toEqual([1]);
  });

  test('la relance demande des identifiants TURN frais AVANT de relancer, comme toute reprise (iOS attemptReconnection, #24464)', async () => {
    const h = await connected();
    const link = h.links[0] as FakeLink;
    const askedAtRestart: number[] = [];
    const restart = link.restartIce;
    Object.assign(link, { restartIce: (options?: { readonly firstNegotiation?: boolean }) => void (askedAtRestart.push(asked(h)), restart(options)) });
    const before = asked(h);
    h.qualityDeps()?.heal?.(PEER);
    expect(askedAtRestart).toEqual([before + 1]);
  });

  test('un pair inconnu ne demande rien : ni relance, ni identifiants', async () => {
    const h = await connected();
    const before = asked(h);
    h.qualityDeps()?.heal?.('u-inconnu');
    expect(asked(h)).toBe(before);
  });

  test('le pair qui parle n\'est pas muet ; micro ET caméra coupés, il l\'est', async () => {
    const h = await connected();
    expect(h.qualityDeps()?.peerSilent?.(PEER)).toBe(false);
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, toggled('audio', false));
    expect(h.qualityDeps()?.peerSilent?.(PEER)).toBe(true);
  });

  test('micro coupé mais caméra ou écran actifs : le pair émet encore, son silence est une panne', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, toggled('audio', false));
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, toggled('video', true));
    expect(h.qualityDeps()?.peerSilent?.(PEER)).toBe(false);
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, toggled('video', false));
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, toggled('screen', true));
    expect(h.qualityDeps()?.peerSilent?.(PEER)).toBe(false);
  });

  test('un pair inconnu n\'est pas déclaré muet', async () => {
    const h = await connected();
    expect(h.qualityDeps()?.peerSilent?.('u-inconnu')).toBe(false);
  });
});
