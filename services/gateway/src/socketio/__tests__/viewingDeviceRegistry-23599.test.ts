/**
 * #23599 — le registre des regards, lu sur la grappe.
 *
 * Ces témoins portent sur le MODULE, pas sur le handler : la forme du sac, le
 * troisième état de la lecture, et les deux arbitrages qui distinguent ce
 * module de son voisin `conversationRoomOccupants` — l'innommable y est ABSENT,
 * pas `unproven`, parce que cette liste dit qui RECEVRA et non qui ne recevra
 * pas.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import {
  SOCKET_VIEWING,
  clusterViewersOf,
  noteViewing,
  noteViewingCleared,
  noteViewingStopped,
  readViewedConversations,
  viewingPeerDevices,
} from '../viewingDeviceRegistry';

const CONV = 'conv-1';
const OTHER = 'conv-2';
const ALICE = 'alice';

const socketOf = (id: string, rooms: readonly string[], viewing?: unknown) => ({
  id,
  rooms: new Set(rooms),
  data: viewing === undefined ? {} : { [SOCKET_VIEWING]: viewing },
});

const ioOf = (sockets: readonly ReturnType<typeof socketOf>[]) => ({
  in: (room: string) => ({
    fetchSockets: async () => sockets.filter(s => s.rooms.has(room)),
  }),
});

describe('#23599 — le sac d’une socket', () => {
  it('écrit un TABLEAU, parce que le sac traverse JSON.stringify', () => {
    const socket = { id: 's1', data: undefined as unknown };
    noteViewing(socket, CONV);
    expect(Array.isArray((socket.data as Record<string, unknown>)[SOCKET_VIEWING])).toBe(true);
  });

  it('est idempotent à l’ouverture comme à la fermeture', () => {
    const socket = { id: 's1', data: undefined as unknown };
    noteViewing(socket, CONV);
    noteViewing(socket, CONV);
    expect(readViewedConversations(socket)).toEqual([CONV]);
    noteViewingStopped(socket, [OTHER]);
    expect(readViewedConversations(socket)).toEqual([CONV]);
    noteViewingStopped(socket, [CONV]);
    expect(readViewedConversations(socket)).toEqual([]);
  });

  it('retire la CLÉ quand il ne reste rien — un sac vide ne porte pas de tableau vide', () => {
    const socket = { id: 's1', data: undefined as unknown };
    noteViewing(socket, CONV);
    noteViewingCleared(socket);
    expect(Object.prototype.hasOwnProperty.call(socket.data as object, SOCKET_VIEWING)).toBe(false);
  });

  it('ne garde pas les voisins du sac — il n’est pas propriétaire de `socket.data`', () => {
    const socket = { id: 's1', data: { sessionId: 'sess-1' } as unknown };
    noteViewing(socket, CONV);
    expect((socket.data as Record<string, unknown>).sessionId).toBe('sess-1');
  });

  it('LIT « je ne sais pas » d’une forme inattendue, jamais « il y en a »', () => {
    // Un sac venu d'un AUTRE nœud a traversé `JSON.parse`. Un `Set` y arrive
    // `{}` : présent, tronqué, MUET — c'est le piège que le tableau ferme.
    expect(readViewedConversations({ data: { [SOCKET_VIEWING]: {} } })).toEqual([]);
    expect(readViewedConversations({ data: { [SOCKET_VIEWING]: CONV } })).toEqual([]);
    expect(readViewedConversations({ data: { [SOCKET_VIEWING]: [CONV, '', 7, null] } })).toEqual([CONV]);
    expect(readViewedConversations(undefined)).toEqual([]);
  });

  it('un `Set` sérialisé arrive MUET — la contrainte de transport, exercée', () => {
    const naive = { id: 's1', data: { [SOCKET_VIEWING]: new Set([CONV]) } as unknown };
    const crossedTheWire = JSON.parse(JSON.stringify({ data: naive.data })) as { data: unknown };
    expect(readViewedConversations(crossedTheWire as { data: unknown })).toEqual([]);
  });
});

describe('#23599 — QUI regarde cette conversation, sur la grappe', () => {
  it('nomme les lecteurs par leur room PERSONNELLE, jamais par le sac', async () => {
    const io = ioOf([
      socketOf('s-alice', [ROOMS.user(ALICE), ROOMS.conversation(CONV)], [CONV]),
      socketOf('s-bob', [ROOMS.user('bob'), ROOMS.conversation(CONV)], [OTHER]),
      socketOf('s-carol', [ROOMS.user('carol'), ROOMS.conversation(CONV)]),
    ]);
    const read = await clusterViewersOf({ io, conversationId: CONV, onError: () => undefined });
    expect(read.kind).toBe('viewers');
    expect([...(read as { userIds: ReadonlySet<string> }).userIds]).toEqual([ALICE]);
  });

  it('DÉDOUBLONNE les appareils d’un même compte', async () => {
    const io = ioOf([
      socketOf('s1', [ROOMS.user(ALICE), ROOMS.conversation(CONV)], [CONV]),
      socketOf('s2', [ROOMS.user(ALICE), ROOMS.conversation(CONV)], [CONV]),
    ]);
    const read = await clusterViewersOf({ io, conversationId: CONV, onError: () => undefined });
    expect([...(read as { userIds: ReadonlySet<string> }).userIds]).toEqual([ALICE]);
  });

  it('interroge la room de la CONVERSATION, et pas une autre', async () => {
    const seen: string[] = [];
    const io = {
      in: (room: string) => {
        seen.push(room);
        return { fetchSockets: async () => [] };
      },
    };
    await clusterViewersOf({ io, conversationId: CONV, onError: () => undefined });
    expect(seen).toEqual([ROOMS.conversation(CONV)]);
  });

  it('une socket INNOMMABLE est ABSENTE du résultat — pas un `unproven`', async () => {
    // L'arbitrage INVERSE de `conversationRoomOccupantKeys`, et les deux sont
    // justes : là-bas une EXCLUSION, dont un membre innommable est une fuite ;
    // ici une INCLUSION, dont un membre innommable est un point qui ne
    // s'allume pas. Une liste de présence échoue en montrant MOINS.
    const unnamable = jest.fn<(id: string) => void>();
    const io = ioOf([
      socketOf('s-orphan', [ROOMS.conversation(CONV)], [CONV]),
      socketOf('s-ambiguous', [ROOMS.user(ALICE), ROOMS.user('bob'), ROOMS.conversation(CONV)], [CONV]),
      socketOf('s-carol', [ROOMS.user('carol'), ROOMS.conversation(CONV)], [CONV]),
    ]);
    const read = await clusterViewersOf({
      io,
      conversationId: CONV,
      onError: () => undefined,
      onSocketWithoutPersonalRoom: unnamable,
    });
    expect(read.kind).toBe('viewers');
    expect([...(read as { userIds: ReadonlySet<string> }).userIds]).toEqual(['carol']);
    expect(unnamable.mock.calls.map(c => c[0])).toEqual(['s-orphan', 's-ambiguous']);
  });

  it('une room VIDE est une AFFIRMATION, pas une panne', async () => {
    const read = await clusterViewersOf({ io: ioOf([]), conversationId: CONV, onError: () => undefined });
    expect(read).toEqual({ kind: 'viewers', userIds: new Set() });
  });

  it('une lecture qui TOMBE ne dit RIEN — elle ne dit pas « personne ne regarde »', async () => {
    const onError = jest.fn<(e: unknown) => void>();
    const io = { in: () => ({ fetchSockets: async () => { throw new Error('redis down'); } }) };
    const read = await clusterViewersOf({ io, conversationId: CONV, onError });
    expect(read).toEqual({ kind: 'unproven', cause: 'fetch-failed' });
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('une lecture qui ne SETTLE JAMAIS rend `unproven` — le troisième état d’une promesse', async () => {
    const onDeadline = jest.fn<() => void>();
    const io = { in: () => ({ fetchSockets: () => new Promise<never>(() => undefined) }) };
    const read = await clusterViewersOf({
      io,
      conversationId: CONV,
      onError: () => undefined,
      onDeadline,
      deadlineMs: 10,
    });
    expect(read).toEqual({ kind: 'unproven', cause: 'fetch-timeout' });
    expect(onDeadline).toHaveBeenCalledTimes(1);
  });
});

describe('#23599 — les AUTRES appareils de ce compte', () => {
  it('interroge la room PERSONNELLE, et rend TOUTES les conversations d’un coup', async () => {
    const seen: string[] = [];
    const sockets = [
      socketOf('s1', [ROOMS.user(ALICE)], [CONV]),
      socketOf('s2', [ROOMS.user(ALICE)], [OTHER]),
    ];
    const io = {
      in: (room: string) => {
        seen.push(room);
        return { fetchSockets: async () => sockets.filter(s => s.rooms.has(room)) };
      },
    };
    const read = await viewingPeerDevices({
      io,
      personalRoomKey: ALICE,
      exceptSocketIds: new Set(),
      onError: () => undefined,
    });
    expect(seen).toEqual([ROOMS.user(ALICE)]);
    expect([...(read as { conversationIds: ReadonlySet<string> }).conversationIds].sort()).toEqual([CONV, OTHER]);
  });

  it('exclut les sockets qui POSENT la question — un ENSEMBLE, pas une', async () => {
    // Deux appareils d'un même compte qui partent ensemble se verraient
    // regarder l'un l'autre et se tairaient tous les deux : un point « ici »
    // allumé pour toujours, symptôme NEUF que le lot aurait introduit.
    const io = ioOf([
      socketOf('s1', [ROOMS.user(ALICE)], [CONV]),
      socketOf('s2', [ROOMS.user(ALICE)], [CONV]),
    ]);
    const read = await viewingPeerDevices({
      io,
      personalRoomKey: ALICE,
      exceptSocketIds: new Set(['s1', 's2']),
      onError: () => undefined,
    });
    expect(read).toEqual({ kind: 'read', conversationIds: new Set() });
  });

  it('une lecture tombée rend `unproven`, jamais un ensemble vide', async () => {
    const io = { in: () => ({ fetchSockets: async () => { throw new Error('nope'); } }) };
    const read = await viewingPeerDevices({
      io,
      personalRoomKey: ALICE,
      exceptSocketIds: new Set(),
      onError: () => undefined,
    });
    expect(read.kind).toBe('unproven');
  });
});
