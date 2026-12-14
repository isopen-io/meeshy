/**
 * #23600 — LE MODULE du registre partagé des partages de position.
 *
 * Il répond à trois questions, et chacune a ses témoins : qu'écrit-on dans le
 * sac, que lit-on d'un sac qui a traversé la grappe, et que rend une lecture
 * qui n'a rien prouvé.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import {
  SOCKET_LIVE_LOCATION,
  clusterLiveLocationsOf,
  readLiveLocationSessions,
  writeLiveLocationSessions,
  type LiveLocationWireSession,
} from '../liveLocationDeviceRegistry';

const CONV = 'conv-23600';
const OTHER_CONV = 'conv-23600-other';
const ALICE = 'alice-23600';

const wire = (over: Partial<LiveLocationWireSession> = {}): LiveLocationWireSession => ({
  conversationId: CONV,
  userId: ALICE,
  username: 'Alice',
  latitude: 48.8566,
  longitude: 2.3522,
  durationMinutes: 60,
  startedAtMs: 1_700_000_000_000,
  expiresAtMs: 1_700_003_600_000,
  ...over,
});

/** Ce que l'adaptateur Redis fait du sac d'une socket d'un AUTRE nœud. */
const acrossTheCluster = (socket: { id: string; data: unknown }) =>
  JSON.parse(JSON.stringify({ id: socket.id, data: socket.data })) as { id: string; data: unknown };

const roomIo = (sockets: ReadonlyArray<{ id: string; data: unknown }>) => ({
  in: (room: string) => ({
    fetchSockets: async () => (room === ROOMS.conversation(CONV) ? sockets : []),
  }),
});

describe('#23600 — le sac d’une socket porte ses partages en direct', () => {
  it('écrit, relit, et VIDE la clé quand il ne reste rien', () => {
    const socket: { id: string; data?: unknown } = { id: 'socket-a' };

    writeLiveLocationSessions(socket, [wire()]);
    expect(readLiveLocationSessions(socket)).toEqual([wire()]);

    // La clé est RETIRÉE plutôt que posée à `[]` : un sac qui voyage ne porte
    // pas une clé vide, et son absence dit la même chose.
    writeLiveLocationSessions(socket, []);
    expect((socket.data as Record<string, unknown>)[SOCKET_LIVE_LOCATION]).toBeUndefined();
    expect(readLiveLocationSessions(socket)).toEqual([]);
  });

  it('une socket sans sac, ou dont le sac n’est pas un tableau, ne partage RIEN', () => {
    expect(readLiveLocationSessions(undefined)).toEqual([]);
    expect(readLiveLocationSessions({ data: undefined })).toEqual([]);
    // La forme qu'un `Set` prend après `JSON.stringify` (le piège de #23599) :
    // un objet, qui se lit « je ne sais pas », jamais « il y en a ».
    expect(readLiveLocationSessions({ data: { [SOCKET_LIVE_LOCATION]: {} } })).toEqual([]);
  });

  it('SURVIT au transport : un sac qui a traversé `JSON.stringify` relit à l’identique', () => {
    const socket: { id: string; data?: unknown } = { id: 'socket-a' };
    writeLiveLocationSessions(socket, [wire(), wire({ userId: 'bob-23600', conversationId: OTHER_CONV })]);

    const distante = acrossTheCluster(socket as { id: string; data: unknown });

    expect(readLiveLocationSessions(distante)).toEqual([
      wire(),
      wire({ userId: 'bob-23600', conversationId: OTHER_CONV }),
    ]);
  });

  it('LE PIÈGE DE LA `Date` : écrite telle quelle, elle traverse en CHAÎNE et le temps n’est plus comparable', () => {
    // La forme naïve — celle qu'on écrit en copiant la session du handler.
    const naive = {
      id: 'socket-a',
      data: {
        [SOCKET_LIVE_LOCATION]: [{ ...wire(), expiresAt: new Date(1_700_003_600_000), startedAt: new Date(1_700_000_000_000) }],
      },
    };

    const distante = acrossTheCluster(naive);
    const [entree] = (distante.data as Record<string, Array<Record<string, unknown>>>)[SOCKET_LIVE_LOCATION];

    // Elle n'arrive pas VIDE, elle arrive DÉGRADÉE — et c'est ce qui la rend
    // pire qu'un `Set` : à l'inspection, elle a l'air d'une date.
    expect(typeof entree.expiresAt).toBe('string');
    expect(entree.expiresAt instanceof Date).toBe(false);

    // Et la comparaison de vivacité ne lève pas, ne prévient pas, et exclut
    // TOUTE entrée distante : l'opérateur relationnel convertit la `Date` en
    // nombre et la chaîne ISO en `NaN`.
    const now = new Date(1_700_000_001_000);
    expect(now < (entree.expiresAt as unknown as Date)).toBe(false);
    expect(now >= (entree.expiresAt as unknown as Date)).toBe(false);

    // L'épocha, elle, se compare.
    expect(now.getTime() < wire().expiresAtMs).toBe(true);
  });

  it('une entrée MALFORMÉE est jetée, et ses voisines survivent — la liste est une INCLUSION', () => {
    const bag = {
      id: 'socket-a',
      data: {
        [SOCKET_LIVE_LOCATION]: [
          wire(),
          null,
          'pas un objet',
          { ...wire(), userId: '' },
          { ...wire(), latitude: 'nord' },
          { ...wire(), expiresAtMs: Number.NaN },
          { ...wire(), userId: 'bob-23600' },
        ],
      },
    };

    expect(readLiveLocationSessions(bag)).toEqual([wire(), wire({ userId: 'bob-23600' })]);
  });

  it('un `username` VIDE est admis : un libellé manquant ne retire pas une épingle vivante', () => {
    const bag = { id: 'socket-a', data: { [SOCKET_LIVE_LOCATION]: [{ ...wire(), username: '' }] } };
    expect(readLiveLocationSessions(bag)).toEqual([wire({ username: '' })]);
  });
});

describe('#23600 — la lecture de grappe', () => {
  const onError = () => {
    throw new Error('la lecture ne devait pas échouer');
  };

  it('rend les partages des sockets de la room, le NÔTRE compris', async () => {
    const local: { id: string; data?: unknown } = { id: 'socket-local' };
    writeLiveLocationSessions(local, [wire()]);
    const remote: { id: string; data?: unknown } = { id: 'socket-remote' };
    writeLiveLocationSessions(remote, [wire({ userId: 'bob-23600' })]);

    const outcome = await clusterLiveLocationsOf({
      io: roomIo([local, remote] as Array<{ id: string; data: unknown }>) as never,
      conversationId: CONV,
      onError,
    });

    expect(outcome.kind).toBe('sessions');
    expect((outcome as { sessions: readonly LiveLocationWireSession[] }).sessions.map(s => s.userId))
      .toEqual([ALICE, 'bob-23600']);
  });

  it('ignore le partage d’une AUTRE conversation porté par la même socket', async () => {
    const socket: { id: string; data?: unknown } = { id: 'socket-local' };
    writeLiveLocationSessions(socket, [wire({ conversationId: OTHER_CONV }), wire()]);

    const outcome = await clusterLiveLocationsOf({
      io: roomIo([socket] as Array<{ id: string; data: unknown }>) as never,
      conversationId: CONV,
      onError,
    });

    expect((outcome as { sessions: readonly LiveLocationWireSession[] }).sessions)
      .toEqual([wire()]);
  });

  it('une room VIDE est une AFFIRMATION, pas une panne', async () => {
    const outcome = await clusterLiveLocationsOf({
      io: roomIo([]) as never,
      conversationId: 'conv-sans-partage',
      onError,
    });
    expect(outcome).toEqual({ kind: 'sessions', sessions: [] });
  });

  it('une lecture qui JETTE rend `unproven`, et ne lève pas', async () => {
    const seen: unknown[] = [];
    const outcome = await clusterLiveLocationsOf({
      io: { in: () => ({ fetchSockets: async () => { throw new Error('PUBSUB NUMSUB refused'); } }) } as never,
      conversationId: CONV,
      onError: error => seen.push(error),
    });
    expect(outcome).toEqual({ kind: 'unproven', cause: 'fetch-failed' });
    expect(seen).toHaveLength(1);
  });

  it('une lecture qui PEND rend `unproven` à l’échéance — elle ne pend pas avec elle', async () => {
    const onDeadline = jest.fn();
    const outcome = await clusterLiveLocationsOf({
      // Jamais settle : c'est la panne mesurée de `boundedRoomRead` (un client
      // `maxRetriesPerRequest: null` met la commande en file INDÉFINIMENT).
      io: { in: () => ({ fetchSockets: () => new Promise<never>(() => undefined) }) } as never,
      conversationId: CONV,
      onError,
      deadlineMs: 5,
      onDeadline,
    });
    expect(outcome).toEqual({ kind: 'unproven', cause: 'fetch-timeout' });
    expect(onDeadline).toHaveBeenCalledTimes(1);
  });
});
