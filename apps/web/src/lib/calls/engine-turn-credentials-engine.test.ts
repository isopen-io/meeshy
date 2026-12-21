import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, PEER, type FakeLink } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';
import { FALLBACK_STUN_SERVERS, TURN_REFRESH_RETRY_SECONDS } from './engine-turn-credentials';

/**
 * UN APPEL LONG GARDE UN RELAIS VALIDE (#24464, #8044) — le moteur demande des
 * identifiants frais à 80 % du TTL de la passerelle, applique ce qu'elle rend et
 * relance ICE sans « Reconnexion… » ; une liste vide se rabat sur STUN et se
 * redemande aussitôt.
 */

afterEach(() => resetCallTransportForTests());

const TURN = [{ urls: 'turn:turn.example', username: 'u', credential: 'c' }];
const asked = (h: ReturnType<typeof harness>): number => h.emitted.filter(([event]) => event === CLIENT_EVENTS.CALL_REQUEST_ICE_SERVERS).length;
const joinedPeer = { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: PEER, displayName: PEER } };

const connected = async (ttl: number | null = 1_000, joinAck: { current: unknown } = { current: { success: true, data: {} } }) => {
  const join = { then: (resolve: (value: unknown) => void) => resolve(joinAck.current) };
  const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: { success: true, data: { callId: 'call-1', mode: 'p2p', iceServers: TURN, ...(ttl === null ? {} : { ttl }) } }, [CLIENT_EVENTS.CALL_JOIN]: join } });
  await h.engine.start(DIRECT);
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, joinedPeer);
  h.linkState(h.links[0] as FakeLink, 'connected');
  return h;
};

describe('l’échéance à 80 % du TTL de la passerelle', () => {
  test('la demande part à 80 % du ttl de l’accusé, pas avant', async () => {
    const h = await connected(1_000);
    h.advance(799_999);
    expect(asked(h)).toBe(0);
    h.advance(1);
    expect(asked(h)).toBe(1);
    expect(h.emitted.find(([event]) => event === CLIENT_EVENTS.CALL_REQUEST_ICE_SERVERS)?.[1]).toEqual({ callId: 'call-1' });
  });

  test('sans ttl dans l’accusé, le défaut de 24 h tient', async () => {
    const h = await connected(null);
    h.advance(86_400 * 800 - 1);
    expect(asked(h)).toBe(0);
    h.advance(1);
    expect(asked(h)).toBe(1);
  });

  test('un appel raccroché n’a plus d’échéance', async () => {
    const h = await connected(100);
    h.engine.hangup();
    h.advance(10_000_000);
    expect(asked(h)).toBe(0);
  });
});

describe('la veille de la réponse', () => {
  test('8 s sans réponse : la demande repart, trois au plus', async () => {
    const h = await connected(100);
    h.advance(80_000);
    expect(asked(h)).toBe(1);
    h.advance(TURN_REFRESH_RETRY_SECONDS * 1_000);
    expect(asked(h)).toBe(2);
    h.advance(TURN_REFRESH_RETRY_SECONDS * 1_000);
    expect(asked(h)).toBe(3);
    h.advance(TURN_REFRESH_RETRY_SECONDS * 1_000);
    expect(asked(h)).toBe(3);
  });
});

describe('des identifiants rafraîchis sur un appel connecté', () => {
  test('setIceServers puis relance ICE, sans « Reconnexion… »', async () => {
    const h = await connected(1_000);
    h.engine.handle(SERVER_EVENTS.CALL_ICE_SERVERS_REFRESHED, { callId: 'call-1', iceServers: TURN, ttl: 600 });
    const link = h.links[0] as FakeLink;
    expect(link.iceServers).toEqual([TURN]);
    expect(link.restarts).toBe(1);
    expect(h.call()?.phase.kind).toBe('connected');
  });

  test('réarmés sur le NOUVEAU ttl', async () => {
    const h = await connected(1_000);
    h.engine.handle(SERVER_EVENTS.CALL_ICE_SERVERS_REFRESHED, { callId: 'call-1', iceServers: TURN, ttl: 100 });
    h.advance(79_999);
    expect(asked(h)).toBe(0);
    h.advance(1);
    expect(asked(h)).toBe(1);
  });

  test('en pleine reconnexion, ICE n’est pas relancé une seconde fois', async () => {
    const h = await connected(1_000);
    h.linkState(h.links[0] as FakeLink, 'reconnecting');
    h.engine.handle(SERVER_EVENTS.CALL_ICE_SERVERS_REFRESHED, { callId: 'call-1', iceServers: TURN, ttl: 600 });
    const link = h.links[0] as FakeLink;
    expect(link.iceServers).toEqual([TURN]);
    expect(link.restarts).toBe(0);
  });

  test('en groupe, un lien déjà en reprise n’est pas relancé une seconde fois ; un lien établi l’est', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: { success: true, data: { callId: 'call-1', mode: 'p2p', iceServers: TURN, ttl: 1_000 } } } });
    await h.engine.start({ ...DIRECT, isGroup: true });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, joinedPeer);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-3', userId: 'u-third', username: 'u-third', displayName: 'u-third' } });
    const [troubled, steady] = h.links as [FakeLink, FakeLink];
    h.linkState(troubled, 'connected');
    h.linkState(steady, 'connected');
    h.linkState(troubled, 'reconnecting');
    h.engine.handle(SERVER_EVENTS.CALL_ICE_SERVERS_REFRESHED, { callId: 'call-1', iceServers: TURN, ttl: 600 });
    expect([troubled.restarts, steady.restarts]).toEqual([0, 1]);
    expect([troubled.iceServers, steady.iceServers]).toEqual([[TURN], [TURN]]);
  });

  test('une réponse vide ne se redemande pas en boucle : la veille relance à 8 s', async () => {
    const h = await connected(100);
    h.advance(80_000);
    h.engine.handle(SERVER_EVENTS.CALL_ICE_SERVERS_REFRESHED, { callId: 'call-1', iceServers: [], ttl: 600 });
    expect(asked(h)).toBe(1);
    h.advance(TURN_REFRESH_RETRY_SECONDS * 1_000);
    expect(asked(h)).toBe(2);
  });

  test('une liste vide ne remplace pas les serveurs tenus', async () => {
    const h = await connected(1_000);
    h.engine.handle(SERVER_EVENTS.CALL_ICE_SERVERS_REFRESHED, { callId: 'call-1', iceServers: [], ttl: 600 });
    expect((h.links[0] as FakeLink).iceServers).toEqual([]);
  });
});

describe('sans serveurs reçus', () => {
  test('un call:participant-joined aux serveurs vides ne retire pas ceux que l’appel tient', async () => {
    const h = await connected(1_000);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { ...joinedPeer, participant: { ...joinedPeer.participant, id: 'p-9' }, iceServers: [] });
    expect((h.links.at(-1) as FakeLink).deps.iceServers).toEqual(TURN);
  });

  test('le lien part sur STUN et les identifiants sont demandés aussitôt', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: { success: true, data: { callId: 'call-1', mode: 'p2p' } } } });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, joinedPeer);
    expect((h.links[0] as FakeLink).deps.iceServers).toEqual(FALLBACK_STUN_SERVERS);
    expect(asked(h)).toBe(1);
  });

  test('l’accusé d’une jonction sans serveurs fait de même', async () => {
    const h = harness({ activeCallId: 'call-1' });
    await h.engine.join({ conversationId: DIRECT.conversationId, callId: 'call-1', media: 'audio', isGroup: false, title: DIRECT.title, avatar: null });
    expect(asked(h)).toBe(1);
  });
});

describe('la rejointe d’une socket reconnectée (iOS : `CallSignalingRouter` relance les identifiants au retour de la socket)', () => {
  const FRESH = [{ urls: 'turn:turn.example', username: 'u2', credential: 'c2' }];
  /** Un appel connecté dont la socket revient : la passerelle répond à la rejointe par `ack`. */
  const rejoint = async (ack: unknown) => {
    const h = await connected(1_000, { current: ack });
    h.binding.authenticated();
    await flush();
    return h;
  };

  test('les serveurs frais de l’accusé atteignent les liens et ICE repart, sans « Reconnexion… »', async () => {
    const h = await rejoint({ success: true, data: { callSession: { participants: [] }, iceServers: FRESH } });
    const link = h.links[0] as FakeLink;
    expect(link.iceServers).toEqual([FRESH]);
    expect(link.restarts).toBe(1);
    expect(h.call()?.phase.kind).toBe('connected');
  });

  test('l’échéance reste à 80 % du TTL que la passerelle a dit, l’accusé de jonction le taisant', async () => {
    const h = await rejoint({ success: true, data: { callSession: { participants: [] }, iceServers: FRESH } });
    h.advance(800_000);
    expect(asked(h)).toBe(1);
  });

  test('un accusé sans serveurs ne retire pas ceux que l’appel tient, et les redemande', async () => {
    const h = await rejoint({ success: true, data: { callSession: { participants: [] }, iceServers: [] } });
    expect(asked(h)).toBe(1);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { ...joinedPeer, participant: { ...joinedPeer.participant, id: 'p-3' } });
    expect((h.links.at(-1) as FakeLink).deps.iceServers).toEqual(TURN);
  });
});

describe('avant une relance de reprise', () => {
  test('un changement de réseau demande des identifiants frais AVANT que les liens relancent', async () => {
    const h = await connected(1_000);
    h.networkPathChanged();
    expect(asked(h)).toBe(1);
    expect((h.links[0] as FakeLink).restarts).toBe(1);
  });

  test('un lien qui passe en reprise en demande aussi', async () => {
    const h = await connected(1_000);
    h.linkState(h.links[0] as FakeLink, 'reconnecting');
    expect(asked(h)).toBe(1);
  });
});
