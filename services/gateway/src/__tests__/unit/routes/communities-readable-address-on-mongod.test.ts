/**
 * UNE COMMUNAUTÉ S'OUVRE PAR SON ADRESSE LISIBLE, SUR UN MONGODB RÉEL (#26903).
 *
 * Un lien partagé porte l'adresse lisible (`mshy_…`), pas l'identifiant. Chercher cette valeur par `id` fait lever
 * Prisma avant le repli, et la page rendait une panne. Un double répond « rien trouvé » là où le vrai client lève :
 * seule la base réelle prouve cette route.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { registerCoreRoutes } from '../../../routes/communities/core';

jest.setTimeout(120_000);

const [OWNER, STRANGER] = ['a'.repeat(24), 'b'.repeat(24)];
const [PUBLIC, PRIVATE, CLOSED] = ['1'.repeat(24), '2'.repeat(24), '3'.repeat(24)];

describeWithMongod('le détail d’une communauté par son adresse lisible', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;
  let app: FastifyInstance;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('adresses')) as unknown as PrismaClient;
    await prisma.user.createMany({ data: [OWNER, STRANGER].map((id) => ({
      id, username: `u${id}`, displayName: 'P', firstName: 'A', lastName: 'B', email: `${id}@exemple.test`, password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr',
    })) as never });
    await prisma.community.createMany({ data: [
      { id: PUBLIC, identifier: 'mshy_publique', name: 'Publique', isPrivate: false, createdBy: OWNER },
      { id: PRIVATE, identifier: 'mshy_privee', name: 'Privée', isPrivate: true, createdBy: OWNER },
      { id: CLOSED, identifier: 'mshy_fermee', name: 'Fermée', isPrivate: false, createdBy: OWNER, isActive: false, deletedAt: new Date() },
    ] });
    await prisma.communityMember.createMany({ data: [PUBLIC, PRIVATE, CLOSED].map((communityId) => ({ communityId, userId: OWNER, role: 'admin' })) });

    app = Fastify({ logger: false });
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', async (request: unknown) => {
      const userId = String((request as { headers: Record<string, unknown> }).headers['x-user']);
      Object.assign(request as object, { authContext: { isAuthenticated: true, userId, registeredUser: { id: userId, role: 'USER' } } });
    });
    await registerCoreRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const open = async (address: string, userId = OWNER) => {
    const response = await app.inject({ method: 'GET', url: `/communities/${address}`, headers: { 'x-user': userId } });
    return { status: response.statusCode, id: response.json().data?.id as string | undefined };
  };

  it('rend la même communauté par son adresse lisible et par son identifiant', async () => {
    expect(await open('mshy_publique')).toEqual({ status: 200, id: PUBLIC });
    expect(await open(PUBLIC)).toEqual({ status: 200, id: PUBLIC });
    expect(await open('mshy_publique', STRANGER)).toEqual({ status: 200, id: PUBLIC });
  });

  it('rend 404 pour une adresse inconnue, fermée, ou privée vue par un étranger', async () => {
    expect((await open('mshy_inconnue')).status).toBe(404);
    expect((await open('f'.repeat(24))).status).toBe(404);
    expect((await open('mshy_fermee')).status).toBe(404);
    expect((await open('mshy_privee', STRANGER)).status).toBe(404);
    expect(await open('mshy_privee')).toEqual({ status: 200, id: PRIVATE });
  });
});
