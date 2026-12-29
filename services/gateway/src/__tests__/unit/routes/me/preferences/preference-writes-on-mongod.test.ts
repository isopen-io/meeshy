/**
 * Les écritures de réglages sur un vrai MongoDB : ce que le double en mémoire
 * modélise (`helpers/user-preferences-store`), le serveur l'exécute ici — les
 * opérateurs du pipeline, et des gestes réellement simultanés.
 *
 * @jest-environment node
 */
import { it, expect, jest, beforeAll, afterAll } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

jest.mock('../../../../../middleware/auth', () => ({
  ...(jest.requireActual('../../../../../middleware/auth') as object),
  createUnifiedAuthMiddleware: () => async (request: FastifyRequest) => {
    (request as unknown as { auth: unknown }).auth = { userId: request.headers['x-user'], isAuthenticated: true };
  },
}));
jest.mock('../../../../../services/ConsentValidationService', () => ({
  ConsentValidationService: jest.fn().mockImplementation(() => ({ validatePreferences: async () => [] })),
}));

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../../helpers/mongod-suite';
import { userPreferencesRoutes } from '../../../../../routes/me/preferences/index';

jest.setTimeout(120_000);

const userId = (n: number): string => n.toString(16).padStart(24, '0');
type Body = Readonly<Record<string, unknown>>;

describeWithMongod('les réglages s’écrivent dans la base, sans perdre le geste voisin', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;
  let app: FastifyInstance;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('reglages')) as unknown as PrismaClient;
    await prisma.$runCommandRaw({
      createIndexes: 'user_preferences',
      indexes: [{ key: { userId: 1 }, name: 'user_preferences_userId_key', unique: true }],
    });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('socketIOHandler', { getManager: () => ({ getIO: () => ({ to: () => ({ emit: () => undefined }) }) }) } as never);
    app.decorate('mutationLogService', null as never);
    await app.register(userPreferencesRoutes, { prefix: '/me/preferences' });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const send = async (user: string, method: 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: Body) =>
    (await app.inject({ method, url: `/me/preferences${url}`, headers: { 'x-user': user }, ...(payload ? { payload } : {}) })).statusCode;
  const stored = async (user: string, category: 'privacy' | 'notification') =>
    (await prisma.userPreferences.findUnique({ where: { userId: user } }))?.[category] as Body | null | undefined;

  const CUTS: readonly Body[] = [
    { showOnlineStatus: false },
    { showLastSeen: false },
    { showReadReceipts: false },
    { showTypingIndicator: false },
    { allowContactRequests: false },
    { allowGroupInvites: false },
    { autoAcquaintance: false },
    { showStoryViews: false },
  ];
  const EVERY_CUT = Object.assign({}, ...CUTS) as Body;

  it('huit coupures de confidentialité au même instant : les huit restent', async () => {
    const user = userId(1);
    await prisma.userPreferences.create({ data: { userId: user, privacy: { showOnlineStatus: true, encryptionPreference: 'always' } } });

    const statuses = await Promise.all(CUTS.map((cut, n) =>
      n % 2 === 0 ? send(user, 'PATCH', '/privacy', cut) : send(user, 'PATCH', '', { privacy: cut })));

    expect(statuses).toEqual(CUTS.map(() => 200));
    expect(await stored(user, 'privacy')).toMatchObject({ ...EVERY_CUT, encryptionPreference: 'always' });
  });

  it('les tout premiers réglages, envoyés ensemble, naissent sur une seule ligne et gardent un refus de janvier', async () => {
    const user = userId(2);
    await prisma.userPreference.create({ data: { userId: user, key: 'save-media-to-gallery', value: 'true' } });

    const statuses = await Promise.all(CUTS.map((cut) => send(user, 'PATCH', '/privacy', cut)));

    expect(statuses).toEqual(CUTS.map(() => 200));
    expect(await prisma.userPreferences.count({ where: { userId: user } })).toBe(1);
    expect(await stored(user, 'privacy')).toMatchObject({ ...EVERY_CUT, saveMediaToGallery: true });
    expect(await prisma.userPreference.count({ where: { userId: user } })).toBe(0);
  });

  it.each([
    ['PUT', '/privacy', { showLastSeen: false }, { showLastSeen: false, autoAcquaintance: false, showStoryViews: false }],
    ['PATCH', '?mode=replace', { privacy: { showLastSeen: false } }, { showLastSeen: false, autoAcquaintance: false, showStoryViews: false }],
    ['DELETE', '/privacy', undefined, { autoAcquaintance: false, showStoryViews: false }],
    ['DELETE', '?categories=privacy', undefined, { autoAcquaintance: false, showStoryViews: false }],
  ] as const)('%s %s garde les refus que le geste ne nomme pas, et eux seuls', async (method, url, payload, expected) => {
    const user = userId(10 + method.length * 100 + url.length);
    await prisma.userPreferences.create({
      data: { userId: user, privacy: { autoAcquaintance: false, showStoryViews: false, showLastSeen: true, showOnlineStatus: false } },
    });

    expect(await send(user, method, url, payload)).toBe(200);

    const after = await stored(user, 'privacy');
    expect(after).toMatchObject(expected);
    // Le PUT complète par les défauts ; les trois autres n'écrivent que ce qu'ils nomment et gardent.
    if (method === 'PUT') expect(after?.showOnlineStatus).toBe(true);
    else expect(after).toEqual(expected);
  });

  it('réinitialiser rend la colonne vide quand rien n’est à garder, et ne crée aucune ligne', async () => {
    const [written, never] = [userId(3), userId(4)];
    await prisma.userPreferences.create({ data: { userId: written, privacy: { showLastSeen: false } } });

    expect(await send(written, 'DELETE', '/privacy')).toBe(200);
    expect(await send(never, 'DELETE', '/privacy')).toBe(200);

    expect(await stored(written, 'privacy')).toBeNull();
    expect(await prisma.userPreferences.count({ where: { userId: never } })).toBe(0);
  });

  it('un bloc remplacé pendant qu’un autre appareil refuse la Connaissance automatique ne lève jamais ce refus', async () => {
    const users = Array.from({ length: 12 }, (_unused, n) => userId(100 + n));
    await prisma.userPreferences.createMany({ data: users.map((user) => ({ userId: user, privacy: { autoAcquaintance: true } })) });

    await Promise.all(users.flatMap((user) => [
      send(user, 'PATCH', '/privacy', { autoAcquaintance: false }),
      send(user, 'PUT', '/privacy', { showLastSeen: false }),
    ]));

    const refusals = await Promise.all(users.map(async (user) => (await stored(user, 'privacy'))?.autoAcquaintance));
    expect(refusals).toEqual(users.map(() => false));
  });
});
