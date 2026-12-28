/**
 * Une paire ne porte qu'UNE demande en suspens (#26473). Deux téléphones côte à côte s'ajoutent au même moment : seul un
 * MongoDB réel laisse les deux envois lire « aucune demande » avant qu'aucun des deux n'ait écrit.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { directoryFriendRequestsRoutes } from '../../../../routes/directory/friend-requests';

jest.setTimeout(120_000);

const PAIRS = 20;
const id = (n: number): string => n.toString(16).padStart(24, '0');
const [leftOf, rightOf] = [(n: number) => id(1_000 + n), (n: number) => id(2_000 + n)];
const everyPair = Array.from({ length: PAIRS }, (_, n) => n);

describeWithMongod('deux envois simultanés dans une même paire, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;
  let app: FastifyInstance;
  const announced = jest.fn();

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('friend_request_once'));
    await prisma.user.createMany({ data: everyPair.flatMap((n) => [leftOf(n), rightOf(n)]).map((userId) => ({
      id: userId, username: `u${userId}`, displayName: userId, firstName: 'U', lastName: 'U', password: 'x', email: `${userId}@example.org`, phoneNumber: `+${userId}`, systemLanguage: 'fr', regionalLanguage: 'fr',
    })) });
    // La collection existe toujours en production ; une transaction ne la crée pas pendant qu'une autre s'y essaie.
    await prisma.$runCommandRaw({ create: 'FriendRequest' });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('notificationService', { createFriendRequestNotification: async () => undefined, emitFriendRequestNew: announced } as never);
    app.decorate('socialEvents', null as never);
    app.decorate('authenticate', async (request: FastifyRequest) => {
      const userId = String(request.headers['x-test-user']);
      Object.assign(request, { user: { userId }, authContext: { isAuthenticated: true, type: 'user', userId, registeredUser: { id: userId, role: 'USER' } } });
    });
    await app.register(directoryFriendRequestsRoutes, { prefix: '/api/v1/directory' });
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    await prisma.friendRequest.deleteMany({});
    announced.mockClear();
  });

  const send = (from: string, to: string) => app.inject({
    method: 'POST', url: '/api/v1/directory/friend-requests', headers: { 'x-test-user': from }, payload: { receiverId: to, targetLevel: 'ACQUAINTANCE' },
  });

  it.each([
    ['le même envoi parti deux fois', (n: number) => [send(leftOf(n), rightOf(n)), send(leftOf(n), rightOf(n))]],
    ['deux personnes qui s’ajoutent l’une l’autre', (n: number) => [send(leftOf(n), rightOf(n)), send(rightOf(n), leftOf(n))]],
  ])('%s : une demande, une annonce, et la réponse « déjà » pour le second', async (_label, both) => {
    // Une paire à la fois, ses deux envois ensemble : la course est dans la paire, quarante transactions n'y ajoutent que de l'attente.
    const answers = await everyPair.reduce<Promise<Array<Awaited<ReturnType<typeof send>>[]>>>(async (done, n) => [...(await done), await Promise.all(both(n))], Promise.resolve([]));

    const rows = await prisma.friendRequest.findMany({ select: { senderId: true, receiverId: true, status: true } });
    expect(answers.map((pair) => pair.map((answer) => answer.statusCode).sort())).toEqual(everyPair.map(() => [201, 409]));
    expect(rows.map(({ senderId, receiverId }) => [senderId, receiverId].sort()[0]).sort()).toEqual(everyPair.map(leftOf));
    expect(new Set(rows.map(({ status }) => status))).toEqual(new Set(['pending']));
    expect(announced).toHaveBeenCalledTimes(PAIRS);
  });

  it('une demande retirée se renvoie, sous un identifiant neuf', async () => {
    const first = (await send(leftOf(0), rightOf(0))).json().data.id;
    await prisma.friendRequest.deleteMany({ where: { id: first } });

    const second = await send(leftOf(0), rightOf(0));

    expect(second.statusCode).toBe(201);
    expect(second.json().data.id).not.toBe(first);
  });
});
