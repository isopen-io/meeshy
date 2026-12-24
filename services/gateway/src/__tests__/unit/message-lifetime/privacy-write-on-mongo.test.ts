/**
 * #26334 — régler sa confidentialité ne fait partir un minuteur que si la
 * personne CESSE de montrer sa réception. Les vraies routes, un MongoDB réel.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { createUnifiedAuthMiddleware } from '../../../middleware/auth';
import { userPreferencesRoutes } from '../../../routes/me/preferences/index';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { awaiting, directWorld, fromNow, HOUR, message, withholdsReceipts, type RealPrisma } from './world-on-mongo';

jest.mock('../../../middleware/auth', () => ({
  ...(jest.requireActual('../../../middleware/auth') as object),
  createUnifiedAuthMiddleware: jest.fn(),
}));

jest.setTimeout(120_000);

const ONE_HOUR = 3600;
const GHOST = { showDeliveryReceipts: false, showReadReceipts: false };
const NEIGHBOUR = { showTypingIndicator: false };

/** Chaque porte par laquelle une personne règle sa confidentialité. */
const DOORS = [
  ['PATCH de la catégorie', 'PATCH', '/me/preferences/privacy', (body: object) => body],
  ['PUT de la catégorie', 'PUT', '/me/preferences/privacy', (body: object) => body],
  ['PATCH unifié', 'PATCH', '/me/preferences', (privacy: object) => ({ privacy })],
  ['PATCH unifié, en remplacement', 'PATCH', '/me/preferences?mode=replace', (privacy: object) => ({ privacy })],
] as const;

describeWithMongod('régler sa confidentialité, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: RealPrisma;
  let app: FastifyInstance;
  let caller = '';

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('message_lifetime_privacy'));
    (createUnifiedAuthMiddleware as jest.Mock).mockImplementation(() => async (request: FastifyRequest) => {
      (request as FastifyRequest & { auth: unknown }).auth = { userId: caller, isAuthenticated: true };
    });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as unknown as FastifyInstance['prisma']);
    app.decorate('socketIOHandler', { getManager: () => null } as never);
    app.decorate('mutationLogService', null as never);
    await app.register(userPreferencesRoutes, { prefix: '/me/preferences' });
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    clearPrivacyPreferencesCache();
    await prisma.$runCommandRaw({ dropDatabase: 1 });
  });

  const waitingWorld = async () => {
    const { bob, conv, a } = await directWorld(prisma, ONE_HOUR);
    caller = bob.id;
    const sent = await message(prisma, conv.id, a.id, awaiting(ONE_HOUR, fromNow(-3 * HOUR)));
    const startedAt = async () => {
      // La route répond avant : le départ des minuteurs la suit.
      await new Promise((resolve) => setTimeout(resolve, 300));
      return (await prisma.message.findUniqueOrThrow({ where: { id: sent.id }, select: { lifetimeStartedAt: true } })).lifetimeStartedAt;
    };
    return { bob, startedAt };
  };

  it.each(DOORS)('%s : il devient fantôme, ce qui l’attendait part maintenant', async (_name, method, url, bodyOf) => {
    const { startedAt } = await waitingWorld();
    const before = Date.now();
    expect((await app.inject({ method, url, payload: bodyOf(GHOST) })).statusCode).toBe(200);
    expect((await startedAt())?.getTime()).toBeGreaterThanOrEqual(before);
  });

  it.each(DOORS)('%s : fantôme de longue date, il règle autre chose — rien ne part', async (_name, method, url, bodyOf) => {
    const { bob, startedAt } = await waitingWorld();
    await withholdsReceipts(prisma, bob.id);
    expect((await app.inject({ method, url, payload: bodyOf({ ...GHOST, ...NEIGHBOUR }) })).statusCode).toBe(200);
    expect(await startedAt()).toBeNull();
  });

  it.each(['/me/preferences/privacy', '/me/preferences?categories=privacy'])('DELETE %s : réinitialiser ne fait rien partir', async (url) => {
    const { bob, startedAt } = await waitingWorld();
    await withholdsReceipts(prisma, bob.id);
    expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(200);
    expect(await startedAt()).toBeNull();
  });
});
