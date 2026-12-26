/**
 * #23314 — l'identité anonymisée d'un compte purgé atteint les listes déjà en
 * cache des autres. Ce fichier garde la FRONTIÈRE, c'est-à-dire l'ORDRE : la
 * capture des audiences part AVANT l'effacement des liens
 * (`purgeAccountIsolatedData` supprime `UserRelation` et `FriendRequest`, après
 * quoi `profileChangedAudience` ne nomme plus personne) et l'annonce APRÈS
 * l'écriture qui anonymise. La loi elle-même est témoignée par
 * `accountPurgeIdentityAnnounce.test.ts`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

const mockJournal: string[] = [];

jest.mock('../../../services/relations/accountExitLive', () => ({
  accountExitDepsOf: () => ({}),
  withAccountExit: async (_deps: unknown, _userId: string, steps: { write: () => Promise<unknown>; afterWrite?: () => Promise<void> }) => {
    const written = await steps.write();
    if (steps.afterWrite) await steps.afterWrite();
    return written;
  },
}));
jest.mock('../../../services/messaging/anonymizeDeletedAccountMessages', () => ({
  anonymizeMessagesOfDeletedAccount: jest.fn(async (_prisma: unknown, userId: string) => {
    mockJournal.push(`messages:${userId}`);
  }),
}));
jest.mock('../../../services/official-agent/forgetExchange', () => ({
  forgetExchange: jest.fn(async (_deps: unknown, userId: string) => {
    mockJournal.push(`agent-oublié:${userId}`);
    return true;
  }),
}));
jest.mock('../../../services/purgeDeletedAccountMedia', () => ({
  purgeMediaOfDeletedAccount: jest.fn(async () => ({ attachmentsDeleted: 0, postMediaDeleted: 0 })),
}));
jest.mock('../../../services/deactivateDeletedAccountCommunityMemberships', () => ({
  deactivateCommunityMembershipsOfDeletedAccount: jest.fn(async () => ({ deactivated: 0 })),
}));
jest.mock('../../../services/AccountPurgeService', () => ({
  purgeAccountIsolatedData: jest.fn(async (_prisma: unknown, userId: string) => {
    mockJournal.push(`liens-effacés:${userId}`);
  }),
  anonymizeUserIdentity: jest.fn(async (_prisma: unknown, userId: string) => {
    mockJournal.push(`anonymisé:${userId}`);
  }),
}));
jest.mock('../../../services/accountPurgeIdentityAnnounce', () => ({
  preparePurgedIdentityAnnounce: jest.fn(async (_deps: unknown, userId: string) => {
    mockJournal.push(`audience-capturée:${userId}`);
    return async () => {
      mockJournal.push(`annoncé:${userId}`);
    };
  }),
}));
jest.mock('../../../services/together/togetherDeps', () => ({ cutTogetherWhere: jest.fn(async () => undefined) }));
jest.mock('../../../services/SessionService', () => ({ cleanupExpiredSessions: jest.fn(async () => 0) }));

import { MaintenanceService } from '../../../services/MaintenanceService';
import { preparePurgedIdentityAnnounce } from '../../../services/accountPurgeIdentityAnnounce';
import { forgetExchange } from '../../../services/official-agent/forgetExchange';

type DeletionSweep = { processAccountDeletionRequests(): Promise<void> };

const expired = (id: string, userId: string) => ({ id, userId, status: 'CONFIRMED', gracePeriodEndsAt: new Date(Date.now() - 1000) });

function prismaOf() {
  let served = false;
  return {
    accountDeletionRequest: {
      findMany: jest.fn(async () => {
        if (served) return [];
        served = true;
        return [expired('req-a', 'user-a')];
      }),
      update: jest.fn(async () => ({})),
    },
    user: { update: jest.fn(async () => ({})) },
    $transaction: jest.fn(async () => []),
  };
}

describe("processAccountDeletionRequests — l'identité anonymisée s'annonce (#23314)", () => {
  it('capture AVANT l\'effacement des liens, annonce APRÈS l\'anonymisation', async () => {
    mockJournal.length = 0;
    const sut = new MaintenanceService(prismaOf() as never, { deleteAttachment: jest.fn() } as never);

    await (sut as unknown as DeletionSweep).processAccountDeletionRequests();

    expect(mockJournal).toEqual([
      'audience-capturée:user-a',
      'agent-oublié:user-a',
      'liens-effacés:user-a',
      'messages:user-a',
      'anonymisé:user-a',
      'annoncé:user-a',
    ]);
  });

  it("un échange avec l'agent impossible à effacer ne retient aucune étape de la purge (#24284)", async () => {
    mockJournal.length = 0;
    jest.mocked(forgetExchange).mockRejectedValueOnce(new Error('mongo down'));
    const sut = new MaintenanceService(prismaOf() as never, { deleteAttachment: jest.fn() } as never);

    await (sut as unknown as DeletionSweep).processAccountDeletionRequests();

    expect(mockJournal).toEqual(['audience-capturée:user-a', 'liens-effacés:user-a', 'messages:user-a', 'anonymisé:user-a', 'annoncé:user-a']);
  });

  /**
   * Les quatre étapes qui suivent la capture SONT la purge — ce que
   * `privacy.json` promet. Un accroc sur ce canal latéral les faisait toutes
   * sauter : la capture était le seul des cinq appels hors d'un
   * `bestEffortDeletionStep`, donc son rejet remontait au `catch` de la
   * boucle, qui abandonne la demande entière.
   */
  it('une capture qui LÈVE ne fait sauter aucune étape de la purge', async () => {
    mockJournal.length = 0;
    jest.mocked(preparePurgedIdentityAnnounce).mockRejectedValueOnce(new Error('audience illisible'));
    const sut = new MaintenanceService(prismaOf() as never, { deleteAttachment: jest.fn() } as never);

    await expect((sut as unknown as DeletionSweep).processAccountDeletionRequests()).resolves.toBeUndefined();

    expect(mockJournal).toEqual(['agent-oublié:user-a', 'liens-effacés:user-a', 'messages:user-a', 'anonymisé:user-a']);
  });
});
