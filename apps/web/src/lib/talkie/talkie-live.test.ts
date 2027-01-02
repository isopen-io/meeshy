import { describe, expect, test } from 'bun:test';

import { TALKIE_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/talkie-event-names';
import { TALKIE_INCOMING_CEILING_MS, TALKIE_SEALED_CODEC } from '@meeshy/shared/types/talkie-constants';

import type { SocketClient } from '@/lib/net/socket';

import { bindTalkieLive, createTalkieStore, decodeTalkieChunk, decodeTalkieEnded, decodeTalkieIncoming } from './talkie-live';
import type { TalkieSink } from './talkie-player';

/**
 * LE TALKIE REÇU, ONGLET OUVERT (#16638, `proche-talkie@web`) — `talkie:incoming`
 * ouvre une prise de parole, chaque `talkie:chunk` se JOUE dès son arrivée, dans
 * l'ordre, `talkie:ended` la ferme ; un blocage (`cut`) fait taire sur-le-champ.
 */

const ME = 'me';
const PROCHE = 'proche';
const NOW = Date.parse('2026-11-07T10:00:05.000Z');

const incoming = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  talkieId: 't1',
  fromUserId: PROCHE,
  codec: 'aac-adts',
  startedAt: '2026-11-07T10:00:00.000Z',
  maxDurationMs: 30_000,
  ...overrides,
});

const chunk = (seq: number, overrides: Readonly<Record<string, unknown>> = {}) => ({
  talkieId: 't1',
  fromUserId: PROCHE,
  seq,
  data: new Uint8Array([seq, 1, 2]).buffer,
  relayedAt: NOW,
  ...overrides,
});

const ended = (reason: string, overrides: Readonly<Record<string, unknown>> = {}) => ({
  talkieId: 't1',
  fromUserId: PROCHE,
  toUserId: ME,
  reason,
  endedAt: '2026-11-07T10:00:06.000Z',
  ...overrides,
});

function fakeSocket() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const socket = {
    on: (event: string, handler: (payload: unknown) => void) => {
      handlers.set(event, new Set([...(handlers.get(event) ?? []), handler]));
    },
    off: (event: string, handler: (payload: unknown) => void) => {
      handlers.get(event)?.delete(handler);
    },
  } as unknown as SocketClient;
  const fire = (event: string, payload: unknown) => [...(handlers.get(event) ?? [])].forEach((handler) => handler(payload));
  const count = () => [...handlers.values()].reduce((total, set) => total + set.size, 0);
  return { socket, fire, count };
}

function recordingSink() {
  const played: { readonly talkieId: string; readonly first: number }[] = [];
  const silenced: string[] = [];
  const released: string[] = [];
  const prepared: string[] = [];
  const sink: TalkieSink & { prepare: (talkieId: string) => void } = {
    play: (talkieId, bytes) => played.push({ talkieId, first: bytes[0] ?? -1 }),
    silence: (talkieId) => silenced.push(talkieId),
    release: (talkieId) => released.push(talkieId),
    prepare: (talkieId) => prepared.push(talkieId),
  };
  return { sink, played, silenced, released, prepared };
}

function bound() {
  const store = createTalkieStore({ now: () => NOW });
  const { socket, fire, count } = fakeSocket();
  const { sink, played, silenced, released, prepared } = recordingSink();
  const unbind = bindTalkieLive({ socket, store, sink, viewerId: () => ME });
  return { store, fire, count, played, silenced, released, prepared, unbind };
}

describe('les décodeurs du talkie', () => {
  test('une charge complète se lit ; une charge incomplète ou d’un autre encodage est IGNORÉE entière', () => {
    expect(decodeTalkieIncoming(incoming())).toEqual(incoming());
    expect(decodeTalkieIncoming(incoming({ codec: 'opus' }))).toBeNull();
    expect(decodeTalkieIncoming(incoming({ maxDurationMs: -1 }))).toBeNull();
    expect(decodeTalkieEnded(ended('sender'))?.reason).toBe('sender');
    expect(decodeTalkieEnded(ended('blocked'))).toBeNull();
  });

  test('#13949 — une voix SCELLÉE n’est jamais ouverte comme de l’AAC : ce client ne la déchiffre pas', () => {
    expect(decodeTalkieIncoming(incoming({ codec: TALKIE_SEALED_CODEC, sealed: { keyId: 'q7Hk2-_xVb9LmN0pRsT4uW' } }))).toBeNull();
  });

  test('un fragment se lit en octets, qu’il arrive en ArrayBuffer ou en vue typée ; du texte n’est pas de l’audio', () => {
    expect(decodeTalkieChunk(chunk(0))?.data).toEqual(new Uint8Array([0, 1, 2]));
    expect(decodeTalkieChunk(chunk(1, { data: new Uint8Array([9]) }))?.data).toEqual(new Uint8Array([9]));
    expect(decodeTalkieChunk(chunk(2, { data: 'AAEC' }))).toBeNull();
    expect(decodeTalkieChunk(chunk(-1))).toBeNull();
  });
});

describe('la prise de parole reçue', () => {
  test('`talkie:incoming` ouvre la prise de parole : l’indicateur la lit dans le magasin', () => {
    const { store, fire } = bound();
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming());
    expect(store.getState().active.map((entry) => entry.fromUserId)).toEqual([PROCHE]);
  });

  test('chaque fragment se JOUE dès son arrivée, dans l’ordre ; un doublon ou un fragment en retard ne rejoue rien', () => {
    const { fire, played } = bound();
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming());
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(0));
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(1));
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(1));
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(0));
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(3));
    expect(played.map((entry) => entry.first)).toEqual([0, 1, 3]);
  });

  test('un fragment d’une prise de parole inconnue, ou d’un autre émetteur que celui annoncé, ne joue pas', () => {
    const { fire, played } = bound();
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(0));
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming());
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(1, { fromUserId: 'intrus' }));
    expect(played).toEqual([]);
  });

  test('ma propre voix (un autre de mes appareils) ne s’ouvre jamais ici', () => {
    const { store, fire } = bound();
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming({ fromUserId: ME }));
    expect(store.getState().active).toEqual([]);
  });

  test('fin par l’émetteur : l’indicateur part, ce qui est déjà en file finit de sonner, rien de plus ne joue', () => {
    const { store, fire, played, silenced, released } = bound();
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming());
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(0));
    fire(TALKIE_SERVER_EVENTS.TALKIE_ENDED, ended('sender'));
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(1));
    expect(store.getState().active).toEqual([]);
    expect(played.map((entry) => entry.first)).toEqual([0]);
    expect(silenced).toEqual([]);
    expect(released).toEqual(['t1']);
  });

  test('coupure (blocage, réglage, appel) : le son se TAIT sur-le-champ', () => {
    const { store, fire, silenced } = bound();
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming());
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(0));
    fire(TALKIE_SERVER_EVENTS.TALKIE_ENDED, ended('cut'));
    expect(silenced).toEqual(['t1']);
    expect(store.getState().active).toEqual([]);
  });

  test('une prise de parole coupée ici (« Couper ») ne rejoue plus rien de sa suite', () => {
    const { store, fire, played } = bound();
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming());
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(0));
    store.getState().close('t1');
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(1));
    expect(played.map((entry) => entry.first)).toEqual([0]);
    expect(store.getState().active).toEqual([]);
  });

  test('une prise de parole close ne se rouvre pas sur un `talkie:incoming` en retard', () => {
    const { store, fire } = bound();
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming());
    fire(TALKIE_SERVER_EVENTS.TALKIE_ENDED, ended('sender'));
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming());
    expect(store.getState().active).toEqual([]);
  });

  test('sans `talkie:ended` (socket coupée), la prise de parole se ferme passé sa durée maximale, comptée à l’horloge de cet onglet', () => {
    let now = NOW;
    const store = createTalkieStore({ now: () => now });
    store.getState().open(decodeTalkieIncoming(incoming())!);
    expect(store.getState().expire()).toEqual([]);
    expect(store.getState().active).toHaveLength(1);
    now = Date.parse('2026-11-07T10:00:40.000Z');
    expect(store.getState().expire()).toEqual(['t1']);
    expect(store.getState().active).toEqual([]);
  });

  test('#21156 — une durée annoncée au-delà de 30 s est bornée à 30 s, comme sur iOS et Android : rien ne reste ouvert indéfiniment', () => {
    let now = NOW;
    const store = createTalkieStore({ now: () => now });
    store.getState().open(decodeTalkieIncoming(incoming({ maxDurationMs: 600_000 }))!);
    expect(store.getState().active[0]?.maxDurationMs).toBe(TALKIE_INCOMING_CEILING_MS);
    now = NOW + TALKIE_INCOMING_CEILING_MS + 2_999;
    expect(store.getState().expire()).toEqual([]);
    now = NOW + TALKIE_INCOMING_CEILING_MS + 3_000;
    expect(store.getState().expire()).toEqual(['t1']);
  });

  test('se détacher retire chaque écouteur posé', () => {
    const { count, unbind } = bound();
    expect(count()).toBe(3);
    unbind();
    expect(count()).toBe(0);
  });
});

describe('#17094 — préparer la sortie à l’annonce', () => {
  test('`talkie:incoming` prépare le lecteur avant le premier fragment', () => {
    const { fire, prepared, played } = bound();
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming());
    expect(prepared).toEqual(['t1']);
    expect(played).toEqual([]);
  });

  test('ma propre voix ne prépare rien', () => {
    const { fire, prepared } = bound();
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming({ fromUserId: ME }));
    expect(prepared).toEqual([]);
  });

  test('un lecteur sans prepare continue de jouer : la préparation est optionnelle', () => {
    const store = createTalkieStore({ now: () => NOW });
    const { socket, fire } = fakeSocket();
    const played: number[] = [];
    const sink: TalkieSink = {
      play: (_talkieId, bytes) => played.push(bytes[0] ?? -1),
      silence: () => undefined,
      release: () => undefined,
    };
    bindTalkieLive({ socket, store, sink, viewerId: () => ME });
    fire(TALKIE_SERVER_EVENTS.TALKIE_INCOMING, incoming());
    fire(TALKIE_SERVER_EVENTS.TALKIE_CHUNK, chunk(0));
    expect(played).toEqual([0]);
  });
});
