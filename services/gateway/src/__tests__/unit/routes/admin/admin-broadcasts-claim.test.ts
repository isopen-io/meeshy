/**
 * Un envoi se RÉSERVE : la base désigne un seul gagnant (#26478).
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describe, it, expect, beforeEach, jest } from '@jest/globals';

const mockEmailRuns = jest.fn(async (_id: string) => undefined);
const mockInAppRuns = jest.fn(async (_id: string) => undefined);
const mockTranslate = jest.fn(async () => ({ subjects: {}, bodies: {} }));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })) },
}));
jest.mock('../../../../services/admin/broadcast-translation.service', () => ({
  BroadcastTranslationService: jest.fn().mockImplementation(() => ({ translateContent: () => mockTranslate() })),
}));
jest.mock('../../../../jobs/broadcast-sender', () => ({ BroadcastSenderJob: jest.fn().mockImplementation(() => ({ execute: mockEmailRuns })) }));
jest.mock('../../../../jobs/broadcast-inapp-sender', () => ({ BroadcastInAppSenderJob: jest.fn().mockImplementation(() => ({ execute: mockInAppRuns })) }));
jest.mock('../../../../services/EmailService', () => ({ EmailService: jest.fn().mockImplementation(() => ({})) }));

import { broadcastRoutes } from '../../../../routes/admin/broadcasts';
import { BROADCAST_ID, broadcastRow, broadcastWorld } from '../../../helpers/broadcast-world';

const ADMIN = '507f1f77bcf86cd799439099';
const MINUTE = 60_000;

async function build(world: ReturnType<typeof broadcastWorld>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', world.prisma as never);
  app.decorate('authenticate', async (request: { authContext?: unknown }) => {
    request.authContext = { isAuthenticated: true, userId: ADMIN, registeredUser: { id: ADMIN, role: 'ADMIN' } };
  });
  await app.register(broadcastRoutes);
  await app.ready();
  return app;
}

const worldWith = (over: Record<string, unknown>) => broadcastWorld({ broadcast: broadcastRow(over) });
const post = (app: FastifyInstance, action: string) => app.inject({ method: 'POST', url: `/${BROADCAST_ID}/${action}` });

/** Les deux demandes ont LU la diffusion avant que l'une des deux l'écrive. */
function readTogether(world: ReturnType<typeof broadcastWorld>, readers: number) {
  const read = world.prisma.adminBroadcast.findUnique;
  let release: () => void = () => undefined;
  const everyone = new Promise<void>((resolve) => { release = resolve; });
  let arrived = 0;
  world.prisma.adminBroadcast.findUnique = async (args) => {
    const row = await read(args);
    arrived += 1;
    if (arrived === readers) release();
    await everyone;
    return row;
  };
  return world;
}

beforeEach(() => jest.clearAllMocks());

describe('POST /:id/send', () => {
  it('deux demandes simultanées : une seule part, l’autre reçoit un 409, une seule trace', async () => {
    const world = readTogether(worldWith({ status: 'READY' }), 2);
    const app = await build(world);

    const answers = await Promise.all([post(app, 'send'), post(app, 'send')]);

    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(answers.find((r) => r.statusCode === 409)?.json()).toMatchObject({ success: false, code: 'BROADCAST_ALREADY_SENT' });
    expect(mockEmailRuns).toHaveBeenCalledTimes(1);
    expect(world.audits.filter((line) => line.action === 'SEND_BROADCAST')).toHaveLength(1);
    expect(world.broadcast()).toMatchObject({ status: 'SENDING', sentById: ADMIN, sentAt: expect.any(Date) });
    await app.close();
  });
});

describe('POST /:id/send-inapp', () => {
  it('deux demandes simultanées : une seule part', async () => {
    const app = await build(readTogether(worldWith({ status: 'READY' }), 2));

    const answers = await Promise.all([post(app, 'send-inapp'), post(app, 'send-inapp')]);

    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(mockInAppRuns).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it.each([
    ['jamais lancée, colonne absente', {}, 200],
    ['jamais lancée, colonne nulle', { inAppSentAt: null, inAppCompletedAt: null }, 200],
    ['en cours', { inAppSentAt: new Date(), inAppCompletedAt: null }, 409],
    ['terminée', { inAppSentAt: new Date(), inAppCompletedAt: new Date() }, 200],
    ['interrompue avant les reprises, sans signe de vie depuis onze minutes', { inAppSentAt: new Date(0), inAppCompletedAt: null, updatedAt: new Date(Date.now() - 11 * MINUTE) }, 200],
    ['interrompue, et qui reprendra seule', { inAppSentAt: new Date(0), inAppCompletedAt: null, inAppRunId: 'r1', updatedAt: new Date(Date.now() - 11 * MINUTE) }, 409],
  ])('%s', async (_cas, over, code) => {
    const app = await build(worldWith({ status: 'SENT', ...over }));

    expect((await post(app, 'send-inapp')).statusCode).toBe(code);
    expect(mockInAppRuns).toHaveBeenCalledTimes(code === 200 ? 1 : 0);
    await app.close();
  });
});

describe('une fois réservé, l’envoi part : il partirait sinon tout seul, après une réponse d’échec', () => {
  it.each([
    ['send', mockEmailRuns, { emailRunId: expect.any(String) }],
    ['send-inapp', mockInAppRuns, { inAppRunId: expect.any(String) }],
  ] as const)('%s : le journal d’administration en panne ne rend pas une erreur', async (action, runs, claimed) => {
    const world = worldWith({ status: 'READY' });
    world.prisma.adminAuditLog.create = async () => { throw new Error('mongo blip'); };
    const app = await build(world);

    expect((await post(app, action)).statusCode).toBe(200);

    expect(world.broadcast()).toMatchObject(claimed);
    expect(runs.mock.calls).toEqual([[BROADCAST_ID, Object.values(claimed)[0]]]);
    await app.close();
  });
});

describe('POST /:id/preview', () => {
  it('une diffusion partie pendant la traduction n’est pas remise prête à partir', async () => {
    const world = worldWith({ status: 'READY' });
    mockTranslate.mockImplementationOnce(async () => { world.broadcast().status = 'SENDING'; return { subjects: { en: 'Hello' }, bodies: {} }; });
    const app = await build(world);

    expect((await post(app, 'preview')).statusCode).toBe(200);

    expect(world.broadcast()).toMatchObject({ status: 'SENDING', translatedSubjects: { en: 'Hello' } });
    await app.close();
  });
});

describe('DELETE /:id', () => {
  it('une diffusion interrompue se supprime, et la réponse dit que des personnes l’ont peut-être reçue', async () => {
    const world = worldWith({ status: 'FAILED', sentCount: 59 });
    const app = await build(world);

    const res = await app.inject({ method: 'DELETE', url: `/${BROADCAST_ID}` });

    expect(res.statusCode).toBe(200);
    expect(res.json().message).toMatch(/peut-etre deja recu/);
    expect(world.broadcasts).toHaveLength(0);
    expect(JSON.parse(String(world.audits.at(-1)?.metadata))).toMatchObject({ status: 'FAILED', sentCount: 59 });
    await app.close();
  });
});
