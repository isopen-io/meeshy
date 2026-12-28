/**
 * #18742 — un blocage éteint l'accord STOCKÉ du mode de déplacement, dans les deux sens.
 *
 * Le mode est « traité comme la position » (décision 2026-11-30, § Conformité) : un blocage
 * éteint les partages du rituel et l'accord au palier (#14924). Sans cela, l'accord
 * `motionShared` survivait au blocage, et le DÉBLOCAGE rouvrait le mode au premier rapport,
 * sans aucun geste, à la personne qu'on venait de bloquer — alors que la position, elle,
 * restait fermée. Daté chez le bloqueur, sans date chez l'autre (RG-07).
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
jest.mock('../../../../routes/bring', () => ({ stopBringsAfterUserBlock: () => undefined }));
jest.mock('../../../../services/talkie/talkieCut', () => ({
  cutTalkiesOnBlock: async () => undefined,
  talkieCutDepsOf: () => ({}),
}));

import { directoryBlocksRoutes } from '../../../../routes/directory/blocks';

const MOI = '507f1f77bcf86cd799439099';
const CIBLE = '507f1f77bcf86cd799439011';

type Row = Record<string, unknown> & { ownerId: string; otherId: string };

const matches = (row: Row, where: Record<string, unknown>): boolean =>
  Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return (value as Record<string, unknown>[]).some((branch) => matches(row, branch));
    if (value !== null && typeof value === 'object' && 'not' in (value as object)) return row[key] !== (value as { not: unknown }).not;
    return row[key] === value;
  });

async function monter(rows: Row[]) {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', {
    user: {
      findUnique: async (args: { where: { id: string } }) => (args.where.id === MOI ? { blockedUserIds: [] } : { id: args.where.id }),
      update: async () => ({}),
    },
    relationFeatureSetting: {
      updateMany: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = rows.filter((row) => matches(row, args.where));
        hit.forEach((row) => Object.assign(row, args.data));
        return { count: hit.length };
      },
    },
  } as never);
  app.decorate('socketIOHandler', { getManager: () => ({ getIO: () => ({ to: () => ({ emit: () => undefined }) }) }) } as never);
  app.decorate('authenticate', async (req: { authContext?: unknown }) => {
    req.authContext = { isAuthenticated: true, type: 'user', userId: MOI, registeredUser: { id: MOI, role: 'USER' } };
  });
  await app.register(directoryBlocksRoutes, { prefix: '/api/v1/directory' });
  await app.ready();
  return app;
}

describe('#18742 — un blocage éteint l\'accord stocké du mode de déplacement', () => {
  it('mon accord à la cible et le sien envers moi reviennent au défaut : un déblocage ne rouvre rien sans geste', async () => {
    const mien: Row = { ownerId: MOI, otherId: CIBLE, motionShared: true, motionWithdrawnAt: null };
    const sien: Row = { ownerId: CIBLE, otherId: MOI, motionShared: true, motionWithdrawnAt: null };
    const app = await monter([mien, sien]);
    const res = await app.inject({ method: 'PUT', url: `/api/v1/directory/blocks/${CIBLE}` });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(mien.motionShared).toBeNull();
    expect(mien.motionWithdrawnAt).toBeInstanceOf(Date);
    expect(sien.motionShared).toBeNull();
    expect(sien.motionWithdrawnAt).toBeNull();
  });

  it('un refus explicite (`false`) n\'est pas touché', async () => {
    const mien: Row = { ownerId: MOI, otherId: CIBLE, motionShared: false, motionWithdrawnAt: null };
    const app = await monter([mien]);
    await app.inject({ method: 'PUT', url: `/api/v1/directory/blocks/${CIBLE}` });
    await app.close();

    expect(mien.motionShared).toBe(false);
  });
});
