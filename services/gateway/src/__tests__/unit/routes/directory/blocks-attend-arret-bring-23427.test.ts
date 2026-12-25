/**
 * #23427 — la réponse à un blocage n'est rendue qu'une fois les Brings en vol arrêtés.
 *
 * `stopBringsAfterUserBlock` partait sans être attendu : l'acquittement du blocage précédait
 * l'arrêt, et une sonnerie rejugée juste avant l'écriture du blocage pouvait démarrer après
 * lui. La route l'attend désormais ; un arrêt en échec est journalisé et ne rend pas 500 sur
 * un blocage écrit.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({ del: jest.fn(async () => undefined) }),
}));
jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn(async (args: { op: () => Promise<unknown> }) => args.op()),
}));
jest.mock('../../../../services/nowPlaying/nowPlayingDeps', () => ({
  captureNowPlayingBefore: async () => new Map(),
  refreshNowPlayingAfter: async () => undefined,
}));
jest.mock('../../../../services/deviceState/deviceStateRelays', () => ({
  captureDeviceStateBefore: async () => new Map(),
  refreshDeviceStateAfter: async () => undefined,
}));
jest.mock('../../../../services/sharedLocation/sharedLocationDeps', () => ({
  ...(jest.requireActual('../../../../services/sharedLocation/sharedLocationDeps') as object),
  forgetSharedLocationBefore: async () => undefined,
  captureSharedLocationBefore: async () => new Map(),
  refreshSharedLocationAfter: async () => undefined,
}));
jest.mock('../../../../services/together/togetherDeps', () => ({ rejudgeTogetherAfter: async () => undefined }));
jest.mock('../../../../services/relations/autoAcquaintance', () => ({ cancelAutoAcquaintanceOnBlock: () => undefined }));
jest.mock('../../../../services/relations/ritualShareWithdrawal', () => ({
  ...(jest.requireActual('../../../../services/relations/ritualShareWithdrawal') as object),
  withdrawRitualSharesBetween: async () => undefined,
}));
const gate: { release: () => void; promise: Promise<void> } = (() => {
  let release = () => undefined as void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { release: () => release(), promise };
})();
const stopped: string[] = [];
jest.mock('../../../../routes/bring', () => ({
  stopBringsAfterUserBlock: async (_fastify: unknown, blockerId: string, blockedId: string) => {
    await gate.promise;
    stopped.push(`${blockerId}→${blockedId}`);
  },
}));
jest.mock('../../../../services/talkie/talkieCut', () => ({
  cutTalkiesOnBlock: async () => undefined,
  talkieCutDepsOf: () => ({}),
}));

import { directoryBlocksRoutes } from '../../../../routes/directory/blocks';

const MOI = '507f1f77bcf86cd799439099';
const CIBLE = '507f1f77bcf86cd799439011';

async function monter() {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', {
    user: {
      findUnique: async (args: { where: { id: string } }) => (args.where.id === MOI ? { blockedUserIds: [] } : { id: args.where.id }),
      update: async () => ({}),
    },
    relationFeatureSetting: { updateMany: async () => ({ count: 0 }), deleteMany: async () => ({ count: 0 }) },
  } as never);
  app.decorate('socketIOHandler', { getManager: () => ({ getIO: () => ({ to: () => ({ emit: () => undefined }) }) }) } as never);
  const authenticate = async (req: { authContext?: unknown }) => {
    req.authContext = { isAuthenticated: true, type: 'user', userId: MOI, registeredUser: { id: MOI, role: 'USER' } };
  };
  app.decorate('authenticate', authenticate as never);
  await app.register(directoryBlocksRoutes, { prefix: '/api/v1/directory' });
  await app.ready();
  return app;
}

const ticks = async (n: number) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };

describe('#23427 — le blocage attend l’arrêt des Brings en vol', () => {
  it('la réponse ne part qu’une fois l’arrêt posé', async () => {
    const app = await monter();
    let answered = false;
    const pending = app.inject({ method: 'PUT', url: `/api/v1/directory/blocks/${CIBLE}` }).then((res) => { answered = true; return res; });

    await ticks(50);
    expect(answered).toBe(false);

    gate.release();
    const res = await pending;
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(stopped).toEqual([`${MOI}→${CIBLE}`]);
  });
});
