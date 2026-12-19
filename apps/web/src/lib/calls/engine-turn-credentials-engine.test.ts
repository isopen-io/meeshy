import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, harness, PEER, type FakeLink } from '@/test-support/call-engine-harness';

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

const connected = async (ttl: number | null = 1_000) => {
  const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: { success: true, data: { callId: 'call-1', mode: 'p2p', iceServers: TURN, ...(ttl === null ? {} : { ttl }) } } } });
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

  test('une liste vide ne remplace pas les serveurs tenus', async () => {
    const h = await connected(1_000);
    h.engine.handle(SERVER_EVENTS.CALL_ICE_SERVERS_REFRESHED, { callId: 'call-1', iceServers: [], ttl: 600 });
    expect((h.links[0] as FakeLink).iceServers).toEqual([]);
  });
});

describe('sans serveurs reçus', () => {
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
