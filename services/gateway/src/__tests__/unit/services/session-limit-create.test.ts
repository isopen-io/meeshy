/**
 * #21192 — `createSession`, porte de toutes les connexions, applique le
 * plafond : la moins utilisée des sessions déconnectées tombe, une session
 * connectée jamais ; toutes connectées, la connexion est refusée en 409
 * `SESSION_LIMIT_REACHED` et aucune session n'est fermée.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { createSession, initSessionService, setSessionConnectionsReader } from '../../../services/SessionService';
import { connectedSessionsOf } from '../../../socketio/connectedSessions';
import { SessionLimitReachedError } from '../../../errors/custom-errors';
import type { RequestContext } from '../../../services/GeoIPService';

const USER = 'user-1';
const NOW = Date.now();
const minutesAgo = (m: number) => new Date(NOW - m * 60 * 1000);
const row = (id: string, activeMinutesAgo: number) => ({
  id,
  userId: USER,
  createdAt: minutesAgo(activeMinutesAgo + 60),
  lastActivityAt: minutesAgo(activeMinutesAgo),
  isValid: true,
  isMobile: false,
  isTrusted: false,
});

const context: RequestContext = { ip: '203.0.113.7', userAgent: null, geoData: null, deviceInfo: null };

const world = (existing: ReturnType<typeof row>[], connectedIds: readonly string[]) => {
  const newcomer = row('newcomer', 0);
  const sockets = connectedIds.map((sessionId) => ({ data: { sessionId }, emit: jest.fn(), disconnect: jest.fn() }));
  const updateMany = jest.fn(async (_args: { where: { id: string } }) => ({ count: 1 }));
  const deleteMany = jest.fn(async (_args: { where: { id: string } }) => ({ count: 1 }));
  const findMany = jest.fn(async () => [...existing, newcomer]);
  const prisma = {
    user: { findUnique: async () => ({ birthDate: null }) },
    userSession: { create: async () => newcomer, findMany, updateMany, deleteMany },
  };
  initSessionService(prisma as never);
  const fetchSockets = jest.fn(async () => sockets);
  setSessionConnectionsReader((userId) => connectedSessionsOf({ in: () => ({ fetchSockets }) }, userId));
  const closed = () => updateMany.mock.calls.map(([args]) => args.where.id);
  return { closed, deleteMany, fetchSockets, sockets };
};

const open = () => createSession({ userId: USER, token: 'a'.repeat(64), requestContext: context, loginMethod: 'password' });

describe('createSession — plafond de dix sessions (#21192)', () => {
  it('ferme la moins utilisée des sessions déconnectées, sans couper aucun socket', async () => {
    const existing = Array.from({ length: 10 }, (_, i) => row(`s-${i}`, 100 + i * 10));
    const { closed, sockets } = world(existing, ['s-9', 's-8', 's-1']);

    await open();

    expect(closed()).toEqual(['s-7']);
    expect(sockets.some((s) => s.disconnect.mock.calls.length > 0)).toBe(false);
  });

  it("ne ferme jamais le téléphone connecté du titulaire, même quand c'est la session la plus récente", async () => {
    const thief = Array.from({ length: 9 }, (_, i) => row(`thief-${i}`, 5 + i));
    const { closed } = world([...thief, row('phone', 1)], ['phone']);

    await open();

    expect(closed()).toEqual(['thief-8']);
    expect(closed()).not.toContain('phone');
  });

  it('refuse la onzième connexion quand les dix sessions sont connectées, et ne ferme aucune session', async () => {
    const existing = Array.from({ length: 10 }, (_, i) => row(`s-${i}`, 100 + i));
    const { closed, deleteMany } = world(existing, existing.map((s) => s.id));

    const refusal = await open().catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(SessionLimitReachedError);
    expect(refusal).toMatchObject({ statusCode: 409, code: 'SESSION_LIMIT_REACHED' });
    expect(closed()).toEqual([]);
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: 'newcomer' } });
  });

  it("coupe le socket qu'une session évincée aurait ouvert entre la lecture et la fermeture", async () => {
    const existing = Array.from({ length: 10 }, (_, i) => row(`s-${i}`, 100 + i * 10));
    const { closed, sockets } = world(existing, ['s-9', 's-8']);
    const late = { data: { sessionId: 's-7' }, emit: jest.fn(), disconnect: jest.fn() };
    const fetchSockets = jest.fn(async () => (fetchSockets.mock.calls.length > 1 ? [...sockets, late] : sockets));
    const io = { in: () => ({ fetchSockets }) };
    setSessionConnectionsReader((userId) => connectedSessionsOf(io, userId), io);

    await open();
    await new Promise((resolve) => setImmediate(resolve));

    expect(closed()).toEqual(['s-7']);
    expect(late.disconnect).toHaveBeenCalledWith(true);
  });

  it('ne ferme rien et ne consulte pas les sockets pour un compte à neuf sessions', async () => {
    const existing = Array.from({ length: 9 }, (_, i) => row(`s-${i}`, 100 + i));
    const { closed, fetchSockets } = world(existing, []);

    await open();

    expect(closed()).toEqual([]);
    expect(fetchSockets).not.toHaveBeenCalled();
  });

  it("refuse sans rien fermer quand aucun lecteur des sockets n'est branché", async () => {
    const existing = Array.from({ length: 10 }, (_, i) => row(`s-${i}`, 100 + i));
    const { closed } = world(existing, []);
    setSessionConnectionsReader(null);

    await expect(open()).rejects.toBeInstanceOf(SessionLimitReachedError);
    expect(closed()).toEqual([]);
  });
});
