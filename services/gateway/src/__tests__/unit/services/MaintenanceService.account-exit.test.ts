/**
 * La fin de grâce efface l'écoute et la batterie du compte chez ceux qui les voyaient (#20805) :
 * l'audience se capture AVANT la transaction qui rend le compte inutilisable, l'effacement part
 * APRÈS la révocation de ses sessions (sans quoi une socket encore ouverte rangerait de nouveau
 * un relevé ou une écoute), et rien ne s'efface quand la transaction échoue. Le relais réel est
 * témoigné par `relations/accountExitLive.test.ts` ; ce fichier garde la FRONTIÈRE.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

jest.mock('../../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

const mockJournal: string[] = [];
jest.mock('../../../services/relations/accountExitLive', () => ({
  accountExitDepsOf: () => ({}),
  withAccountExit: async (_deps: unknown, userId: string, steps: { write: () => Promise<unknown>; afterWrite?: () => Promise<void>; forget: boolean }) => {
    mockJournal.push(`capture:${userId}`);
    const written = await steps.write();
    if (steps.afterWrite) await steps.afterWrite();
    mockJournal.push(`clear:${userId}:${steps.forget}`);
    return written;
  },
}));
jest.mock('../../../services/messaging/anonymizeDeletedAccountMessages', () => ({ anonymizeMessagesOfDeletedAccount: jest.fn(async () => ({ anonymized: 0 })) }));
jest.mock('../../../services/purgeDeletedAccountMedia', () => ({ purgeMediaOfDeletedAccount: jest.fn(async () => ({ attachmentsDeleted: 0, postMediaDeleted: 0 })) }));
jest.mock('../../../services/deactivateDeletedAccountCommunityMemberships', () => ({ deactivateCommunityMembershipsOfDeletedAccount: jest.fn(async () => ({ deactivated: 0 })) }));
const mockRevokeControl = { fail: false };
const mockRevokeTeamSharesOf = jest.fn(async (_prisma: unknown, _params: unknown) => {
  if (mockRevokeControl.fail) throw new Error('revocation injoignable');
});
jest.mock('../../../services/relations/teamShareGrant', () => ({
  revokeTeamSharesOf: mockRevokeTeamSharesOf,
}));
const mockPurgeAccountIsolatedData = jest.fn(async () => undefined);
jest.mock('../../../services/AccountPurgeService', () => ({
  purgeAccountIsolatedData: mockPurgeAccountIsolatedData,
  anonymizeUserIdentity: jest.fn(async () => undefined),
}));
jest.mock('../../../services/together/togetherDeps', () => ({ cutTogetherWhere: jest.fn(async () => undefined) }));
jest.mock('../../../services/SessionService', () => ({ cleanupExpiredSessions: jest.fn(async () => 0) }));

import { MaintenanceService } from '../../../services/MaintenanceService';
import { logger } from '../../../utils/logger';

beforeEach(() => {
  mockRevokeControl.fail = false;
  mockRevokeTeamSharesOf.mockClear();
  mockPurgeAccountIsolatedData.mockClear();
  (logger.warn as unknown as jest.Mock).mockClear();
});

const expired = (id: string, userId: string) => ({ id, userId, status: 'CONFIRMED', gracePeriodEndsAt: new Date(Date.now() - 1000) });

function prismaOf(transaction: () => Promise<unknown[]>) {
  let served = false;
  return {
    accountDeletionRequest: {
      findMany: jest.fn(async () => {
        if (served) return [];
        served = true;
        return [expired('req-a', 'user-a'), expired('req-b', 'user-b')];
      }),
      update: jest.fn(async () => ({})),
    },
    user: { update: jest.fn(async () => ({})) },
    $transaction: jest.fn(transaction),
  };
}

type DeletionSweep = { processAccountDeletionRequests(): Promise<void> };

describe('processAccountDeletionRequests — l\'écoute et la batterie s\'effacent avec le compte (#20805)', () => {
  it('capture AVANT la transaction, efface APRÈS la révocation des sessions, et rien quand la transaction échoue', async () => {
    mockJournal.length = 0;
    let call = 0;
    const prisma = prismaOf(async () => {
      call += 1;
      if (call === 1) throw new Error('write conflict');
      mockJournal.push('written');
      return [];
    });
    const sut = new MaintenanceService(prisma as never, { deleteAttachment: jest.fn() } as never);
    sut.setSessionRevoker(async (userId) => {
      mockJournal.push(`revoked:${userId}`);
      return 1;
    });

    await (sut as unknown as DeletionSweep).processAccountDeletionRequests();

    expect(mockJournal).toEqual(['capture:user-a', 'capture:user-b', 'written', 'revoked:user-b', 'clear:user-b:true']);
  });
});

describe('processAccountDeletionRequests — les accords hors rituel s\'éteignent avant la purge (#17991)', () => {
  it('revokeTeamSharesOf est appelé après l\'écriture, avant la purge des données isolées', async () => {
    mockJournal.length = 0;
    const prisma = prismaOf(async () => {
      mockJournal.push('written');
      return [];
    });
    const sut = new MaintenanceService(prisma as never, { deleteAttachment: jest.fn() } as never);
    sut.setSessionRevoker(async () => 1);

    await (sut as unknown as DeletionSweep).processAccountDeletionRequests();

    expect(mockRevokeTeamSharesOf.mock.calls.map((call) => (call[1] as { userId: string }).userId)).toEqual(['user-a', 'user-b']);
    const firstRevoke = mockRevokeTeamSharesOf.mock.calls[0] as unknown[];
    expect((firstRevoke[1] as { now: unknown }).now).toBeInstanceOf(Date);
    expect(mockRevokeTeamSharesOf.mock.invocationCallOrder[0]).toBeGreaterThan(prisma.$transaction.mock.invocationCallOrder[0]);
    expect(mockRevokeTeamSharesOf.mock.invocationCallOrder[0]).toBeLessThan(mockPurgeAccountIsolatedData.mock.invocationCallOrder[0]);
    expect(mockPurgeAccountIsolatedData).toHaveBeenCalledTimes(2);
  });

  it('l\'échec de l\'extinction est journalisé et la purge continue', async () => {
    mockRevokeControl.fail = true;
    const prisma = prismaOf(async () => {
      mockJournal.push('written');
      return [];
    });
    const sut = new MaintenanceService(prisma as never, { deleteAttachment: jest.fn() } as never);
    sut.setSessionRevoker(async () => 1);

    await expect((sut as unknown as DeletionSweep).processAccountDeletionRequests()).resolves.toBeUndefined();

    expect(mockRevokeTeamSharesOf).toHaveBeenCalledTimes(2);
    expect(mockPurgeAccountIsolatedData).toHaveBeenCalledTimes(2);
    const warn = logger.warn as unknown as jest.Mock;
    expect(warn.mock.calls.some((call: unknown[]) => typeof call[0] === 'string' && call[0].includes('user-a'))).toBe(true);
  });
});
