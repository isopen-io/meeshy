/**
 * #21192 — quelles sessions d'un compte ont un socket vivant, lu sur la grappe
 * (`fetchSockets` passe par l'adaptateur Redis quand il y en a un) ; dans le
 * doute, la réponse est « inconnu », jamais « aucune ».
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { connectedSessionsOf } from '../connectedSessions';

const socket = (data: Record<string, unknown>) => ({ data, emit: jest.fn(), disconnect: jest.fn() });
const ioWith = (sockets: ReturnType<typeof socket>[]) => {
  const rooms: string[] = [];
  return { rooms, io: { in: (room: string) => (rooms.push(room), { fetchSockets: async () => sockets }) } };
};

describe('connectedSessionsOf', () => {
  it('rend les sessions dont un socket du compte est vivant, sans couper aucun socket', async () => {
    const sockets = [socket({ sessionId: 'phone' }), socket({ sessionId: 'laptop' }), socket({ sessionId: 'phone' })];
    const { io, rooms } = ioWith(sockets);

    const connected = await connectedSessionsOf(io, 'user-1');

    expect(rooms).toEqual(['user:user-1']);
    expect(connected).toEqual({ kind: 'known', ids: new Set(['phone', 'laptop']) });
    expect(sockets.every((s) => s.disconnect.mock.calls.length === 0)).toBe(true);
  });

  it("rend « inconnu » quand un socket du compte ne dit pas sa session", async () => {
    const { io } = ioWith([socket({ sessionId: 'phone' }), socket({})]);

    expect(await connectedSessionsOf(io, 'user-1')).toEqual({ kind: 'unknown' });
  });

  it("rend « inconnu » quand la grappe ne répond pas", async () => {
    const io = { in: () => ({ fetchSockets: async () => Promise.reject(new Error('timeout reached: only 1 responses received out of 2')) }) };

    expect(await connectedSessionsOf(io, 'user-1')).toEqual({ kind: 'unknown' });
  });

  it("rend « inconnu » à l'échéance quand la grappe ne répond jamais", async () => {
    const io = { in: () => ({ fetchSockets: () => new Promise<never>(() => undefined) }) };

    expect(await connectedSessionsOf(io, 'user-1', { deadlineMs: 20 })).toEqual({ kind: 'unknown' });
  });

  it('rend « inconnu » sans serveur temps réel', async () => {
    expect(await connectedSessionsOf(null, 'user-1')).toEqual({ kind: 'unknown' });
  });

  it("rend un ensemble vide quand aucun socket n'est ouvert", async () => {
    expect(await connectedSessionsOf(ioWith([]).io, 'user-1')).toEqual({ kind: 'known', ids: new Set() });
  });
});
