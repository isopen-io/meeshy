/**
 * Unit tests for MaintenanceService.
 * Covers: startMaintenanceTasks (stale presence reset, with/without isCurrentlyConnected
 * predicate, interval setup), stopMaintenanceTasks (safe double-stop),
 * updateUserOnlineStatus (isOnline:true sets lastActiveAt, isOnline:false does not,
 * broadcast), updateUserLastActive (user vs anonymous, error swallowed),
 * updateAnonymousOnlineStatus (sets status, lastActiveAt when online, broadcast),
 * cleanupExpiredData (deletes expired anonymous sessions and share links),
 * getMaintenanceStats (shape, DB error → null).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../utils/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
}));

// La logique d'anonymisation elle-même (#5689) a son propre témoin exhaustif
// — `messaging/__tests__/anonymizeDeletedAccountMessages.test.ts` — jamais
// ré-implémentée ici. Ce fichier-ci ne garde que la FRONTIÈRE : le balayage
// l'appelle-t-il, avec le bon id, au bon moment ?
// #20805 — la sortie du compte a sa frontière dans `MaintenanceService.account-exit.test.ts` ; ici elle délègue.
jest.mock('../../../services/relations/accountExitLive', () => ({
  accountExitDepsOf: () => ({}),
  withAccountExit: async (_d: unknown, _u: string, steps: { write: () => Promise<unknown>; afterWrite?: () => Promise<void> }) => {
    const written = await steps.write();
    if (steps.afterWrite) await steps.afterWrite();
    return written;
  },
}));

jest.mock('../../../services/messaging/anonymizeDeletedAccountMessages', () => ({
  anonymizeMessagesOfDeletedAccount: jest.fn<any>().mockResolvedValue({ anonymized: 0 }),
}));

// Même raison, même patron — le témoin exhaustif de #5690 vit dans
// `__tests__/unit/services/purgeDeletedAccountMedia.test.ts`.
jest.mock('../../../services/purgeDeletedAccountMedia', () => ({
  purgeMediaOfDeletedAccount: jest.fn<any>().mockResolvedValue({ attachmentsDeleted: 0, postMediaDeleted: 0 }),
}));

// Même raison, même patron — le témoin exhaustif de #5801 vit dans
// `__tests__/unit/services/deactivateDeletedAccountCommunityMemberships.test.ts`.
jest.mock('../../../services/deactivateDeletedAccountCommunityMemberships', () => ({
  deactivateCommunityMembershipsOfDeletedAccount: jest.fn<any>().mockResolvedValue({ deactivated: 0 }),
}));

// `cleanupExpiredSessions` (#5712) est un singleton de module (`getPrisma()`
// interne, alimenté par `initSessionService` au démarrage — le même
// `fastify.prisma` que ce service reçoit par injection). Le mocker ici garde
// ce fichier sur SA frontière : le balayage journalier l'appelle-t-il, et
// absorbe-t-il son échec ? Son propre comportement (le filtre `expiresAt`,
// le motif d'invalidation) est le témoin exhaustif de `SessionService.test.ts`.
const cutTogetherWhere = jest.fn(async (_scope: unknown) => undefined);
jest.mock('../../../services/together/togetherDeps', () => ({
  cutTogetherWhere: (scope: unknown) => cutTogetherWhere(scope),
}));

jest.mock('../../../services/SessionService', () => ({
  cleanupExpiredSessions: jest.fn<any>().mockResolvedValue(0),
}));

// `anonymizeUserIdentity` (#5691) tourne en VRAI ici, comme sa jumelle
// `purgeAccountIsolatedData` (#3632) — seul son collaborateur bcrypt est
// mocké, pour la vitesse et le déterminisme.
jest.mock('../../../utils/password-hash', () => ({
  hashPassword: jest.fn(async () => '$2b$12$hash-de-test'),
}));

import { MaintenanceService } from '../../../services/MaintenanceService';
import { ACCOUNT_SCOPED_MODELS } from '../../../services/accountScopedErasure';
import { logger } from '../../../utils/logger';
import { anonymizeMessagesOfDeletedAccount } from '../../../services/messaging/anonymizeDeletedAccountMessages';
import { purgeMediaOfDeletedAccount } from '../../../services/purgeDeletedAccountMedia';
import { deactivateCommunityMembershipsOfDeletedAccount } from '../../../services/deactivateDeletedAccountCommunityMemberships';
import { cleanupExpiredSessions } from '../../../services/SessionService';
// La réparation de #6501 tourne en VRAI, sur la base en mémoire : sous
// `bun test`, un `jest.mock` de son module l'aurait éteinte pour les fichiers
// suivants du même processus, dont son propre témoin exhaustif.
import { makeOrphanedSenderDb } from '../../helpers/orphaned-sender-db';

// ─── Factories ────────────────────────────────────────────────────────────────

function makePrisma(overrides: {
  onlineUsers?: { id: string }[];
  onlineAnon?: { id: string }[];
} = {}) {
  const { onlineUsers = [], onlineAnon = [] } = overrides;

  return {
    user: {
      findMany: jest.fn<any>().mockResolvedValue(onlineUsers),
      updateMany: jest.fn<any>().mockResolvedValue({ count: onlineUsers.length }),
      update: jest.fn<any>().mockResolvedValue({}),
      count: jest.fn<any>().mockResolvedValue(0),
    },
    participant: {
      findMany: jest.fn<any>().mockResolvedValue(onlineAnon),
      updateMany: jest.fn<any>().mockResolvedValue({ count: onlineAnon.length }),
      update: jest.fn<any>().mockResolvedValue({}),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      count: jest.fn<any>().mockResolvedValue(0),
    },
    conversationShareLink: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      findFirst: jest.fn<any>(async ({ where }: { where: { id: string } }) => ({ id: where.id })),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    userSession: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    pushToken: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    userVoiceModel: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    userRelation: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    pairInteractionDay: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    friendSuggestion: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    relationFeatureSetting: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    bloodLocationPoint: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    bloodLocationConsultation: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    storyHighlight: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    communityJoinRequest: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    ...Object.fromEntries(ACCOUNT_SCOPED_MODELS.map((model) => [model, { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) }])),
    friendRequest: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    notification: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    userContact: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    contactAlias: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    contactJoinNotice: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    communityMember: {
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    messageAttachment: {
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    message: {
      findRaw: jest.fn<any>().mockResolvedValue([]),
      aggregateRaw: jest.fn<any>().mockResolvedValue([]),
    },
    messageAttachmentForEmptyMessage: {
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    accountDeletionRequest: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      update: jest.fn<any>().mockResolvedValue({}),
    },
    $transaction: jest.fn<any>().mockResolvedValue([]),
    $runCommandRaw: jest.fn<any>().mockResolvedValue({}),
  };
}

const attachmentService = { deleteAttachment: jest.fn<any>().mockResolvedValue(undefined) };

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});

afterEach(() => {
  jest.useRealTimers();
});

// ─── startMaintenanceTasks ────────────────────────────────────────────────────

describe('startMaintenanceTasks', () => {
  it('resets all online users to isOnline:false when no isCurrentlyConnected predicate is set', async () => {
    const prisma = makePrisma({ onlineUsers: [{ id: 'u1' }, { id: 'u2' }] });
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.startMaintenanceTasks();

    expect(prisma.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { isOnline: true }, data: { isOnline: false } })
    );
  });

  it('resets all online anonymous participants to isOnline:false on startup', async () => {
    const prisma = makePrisma({ onlineAnon: [{ id: 'p1' }] });
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.startMaintenanceTasks();

    expect(prisma.participant.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isOnline: true, type: 'anonymous' }),
        data: { isOnline: false },
      })
    );
  });

  it('excludes users that are still connected via isCurrentlyConnected predicate', async () => {
    const prisma = makePrisma({ onlineUsers: [{ id: 'u-alive' }, { id: 'u-stale' }] });
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    sut.setIsCurrentlyConnected((userId) => userId === 'u-alive');

    await sut.startMaintenanceTasks();

    expect(prisma.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['u-stale'] } },
        data: { isOnline: false },
      })
    );
  });

  it('makes getMaintenanceStats report maintenanceActive:true after start', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.startMaintenanceTasks();
    const stats = await sut.getMaintenanceStats();

    expect(stats).not.toBeNull();
    expect(stats.maintenanceActive).toBe(true);
  });
});

// ─── les tâches périodiques ne laissent jamais un rejet sans écouteur ─────────

/**
 * Recense les rejets de promesse laissés SANS écouteur pendant `body`.
 *
 * Jumeau des helpers de `NotificationService.socketEmitIsolation.test.ts` et
 * `MeeshySocketIOManager.test.ts` : une promesse détachée ne se prouve pas par
 * le retour de son appelant — seul le verdict du runtime distingue « gardée »
 * de « abandonnée ». D'où l'écoute de `unhandledRejection` et le passage par la
 * phase « check » (`setImmediate`), où Node tranche.
 */
async function captureUnhandledRejections(body: () => Promise<void>): Promise<unknown[]> {
  const captured: unknown[] = [];
  const onUnhandled = (reason: unknown) => { captured.push(reason); };
  process.on('unhandledRejection', onUnhandled);
  try {
    await body();
    await new Promise<void>(resolve => setImmediate(resolve));
    await new Promise<void>(resolve => setImmediate(resolve));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  return captured;
}

/**
 * Capture les callbacks passés à `setInterval` au lieu de les laisser courir
 * sur l'horloge de 15 s / 1 h — on les déclenche à la main. Rend un `unref`
 * factice pour que `this.maintenanceInterval.unref?.()` ne casse pas.
 */
function captureIntervalCallbacks(): { readonly callbacks: Array<() => void>; restore: () => void } {
  const callbacks: Array<() => void> = [];
  const spy = jest
    .spyOn(global, 'setInterval')
    .mockImplementation(((cb: () => void) => {
      callbacks.push(cb);
      return { unref: () => {} } as unknown as NodeJS.Timeout;
    }) as never);
  return { callbacks, restore: () => spy.mockRestore() };
}

describe('periodic tasks never leave an unhandled rejection', () => {
  it('catches a maintenance-interval failure instead of crashing the process', async () => {
    jest.useRealTimers();
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    // Rejette HORS du try/catch interne de la vraie méthode — exactement ce qui
    // arriverait dès qu'une instruction non gardée précède son propre catch.
    (sut as any).updateOfflineUsers = jest.fn<any>().mockRejectedValue(new Error('boom-maintenance'));

    const timers = captureIntervalCallbacks();
    const captured = await captureUnhandledRejections(async () => {
      await sut.startMaintenanceTasks();
      timers.callbacks[0]?.(); // la tâche de maintenance (15 s)
    });
    timers.restore();

    expect(captured).toHaveLength(0);
    expect(logger.error).toHaveBeenCalled();
  });

  it('catches a daily-cleanup-interval failure instead of crashing the process', async () => {
    jest.useRealTimers();
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    // Résout à l'appel immédiat du démarrage, rejette quand l'intervalle le rappelle.
    (sut as any).runDailyCleanup = jest
      .fn<any>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new Error('boom-daily'));

    const timers = captureIntervalCallbacks();
    const captured = await captureUnhandledRejections(async () => {
      await sut.startMaintenanceTasks();
      timers.callbacks[1]?.(); // le nettoyage journalier (1 h)
    });
    timers.restore();

    expect(captured).toHaveLength(0);
    expect(logger.error).toHaveBeenCalled();
  });
});

// ─── stopMaintenanceTasks ─────────────────────────────────────────────────────

describe('stopMaintenanceTasks', () => {
  it('is safe to call without starting first', () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    expect(() => sut.stopMaintenanceTasks()).not.toThrow();
  });

  it('sets maintenanceActive to false after stop', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    await sut.startMaintenanceTasks();

    sut.stopMaintenanceTasks();
    const stats = await sut.getMaintenanceStats();

    expect(stats.maintenanceActive).toBe(false);
  });

  it('is idempotent (safe to call twice)', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    await sut.startMaintenanceTasks();

    sut.stopMaintenanceTasks();
    expect(() => sut.stopMaintenanceTasks()).not.toThrow();
  });
});

// ─── updateUserOnlineStatus ───────────────────────────────────────────────────

describe('updateUserOnlineStatus', () => {
  it('updates isOnline:true and sets lastActiveAt when going online', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.updateUserOnlineStatus('user-1', true);

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
        data: expect.objectContaining({ isOnline: true, lastActiveAt: expect.any(Date) }),
      })
    );
  });

  it('updates isOnline:false without setting lastActiveAt when going offline', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.updateUserOnlineStatus('user-2', false);

    const call = (prisma.user.update as jest.Mock<any>).mock.calls[0][0];
    expect(call.data.isOnline).toBe(false);
    expect(call.data.lastActiveAt).toBeUndefined();
  });

  it('invokes the statusBroadcastCallback when broadcast is true', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    const callback = jest.fn<any>();
    sut.setStatusBroadcastCallback(callback);

    await sut.updateUserOnlineStatus('user-3', true, true);

    expect(callback).toHaveBeenCalledWith('user-3', true, false);
  });

  it('does not invoke the statusBroadcastCallback when broadcast is false', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    const callback = jest.fn<any>();
    sut.setStatusBroadcastCallback(callback);

    await sut.updateUserOnlineStatus('user-4', true, false);

    expect(callback).not.toHaveBeenCalled();
  });
});

// ─── updateUserLastActive ─────────────────────────────────────────────────────

describe('updateUserLastActive', () => {
  it('updates user.lastActiveAt when isAnonymous is false', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.updateUserLastActive('user-5', false);

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-5' },
        data: { lastActiveAt: expect.any(Date) },
      })
    );
    expect(prisma.participant.update).not.toHaveBeenCalled();
  });

  it('updates participant.lastActiveAt when isAnonymous is true', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.updateUserLastActive('part-1', true);

    expect(prisma.participant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'part-1' },
        data: { lastActiveAt: expect.any(Date) },
      })
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('silently swallows DB errors', async () => {
    const prisma = makePrisma();
    (prisma.user.update as jest.Mock<any>).mockRejectedValue(new Error('DB crash'));
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await expect(sut.updateUserLastActive('user-6', false)).resolves.toBeUndefined();
  });
});

// ─── updateAnonymousOnlineStatus ──────────────────────────────────────────────

describe('updateAnonymousOnlineStatus', () => {
  it('updates isOnline:true and sets lastActiveAt when going online', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.updateAnonymousOnlineStatus('part-2', true);

    expect(prisma.participant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'part-2' },
        data: expect.objectContaining({ isOnline: true, lastActiveAt: expect.any(Date) }),
      })
    );
  });

  it('updates isOnline:false without lastActiveAt when going offline', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.updateAnonymousOnlineStatus('part-3', false);

    const call = (prisma.participant.update as jest.Mock<any>).mock.calls[0][0];
    expect(call.data.isOnline).toBe(false);
    expect(call.data.lastActiveAt).toBeUndefined();
  });

  it('calls statusBroadcastCallback with isAnonymous:true when broadcast:true', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    const callback = jest.fn<any>();
    sut.setStatusBroadcastCallback(callback);

    await sut.updateAnonymousOnlineStatus('part-4', false, true);

    expect(callback).toHaveBeenCalledWith('part-4', false, true);
  });
});

// ─── cleanupExpiredData ───────────────────────────────────────────────────────

describe('cleanupExpiredData', () => {
  it('deletes anonymous participants inactive for more than 24 hours', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.cleanupExpiredData();

    expect(prisma.participant.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ type: 'anonymous' }),
      })
    );
  });

  it('deletes expired conversation share links — only those it found expired, after ending their guests (#10437)', async () => {
    const prisma = makePrisma();
    (prisma.conversationShareLink.findMany as jest.Mock<any>).mockResolvedValue([{ id: 'link-expired' }]);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.cleanupExpiredData();

    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ expiresAt: expect.objectContaining({ lt: expect.any(Date) }) }),
      })
    );
    // #10440 — la suppression relit l'échéance : un lien prolongé entre la
    // lecture et la suppression reste.
    expect(prisma.conversationShareLink.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['link-expired'] }, expiresAt: { lt: expect.any(Date) } },
    });
  });

  it('does not throw on DB error during cleanup', async () => {
    const prisma = makePrisma();
    (prisma.participant.deleteMany as jest.Mock<any>).mockRejectedValue(new Error('DB error'));
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await expect(sut.cleanupExpiredData()).resolves.toBeUndefined();
  });

  // #5712 — `cleanupExpiredSessions` existait déjà (filtre `expiresAt`, motif
  // `expired`) mais n'avait aucun appelant de production : « appelé
  // uniquement par ses propres tests ». Les 140 `UserSession` mesurées
  // expirées-mais-`isValid:true` ne se soldent qu'une fois ce balayage
  // rejoint au nettoyage journalier.
  it('invalidates expired UserSession rows via cleanupExpiredSessions', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.cleanupExpiredData();

    expect(cleanupExpiredSessions).toHaveBeenCalledTimes(1);
  });

  it('does not throw when cleanupExpiredSessions fails — best-effort, like its neighbors', async () => {
    (cleanupExpiredSessions as jest.Mock<any>).mockRejectedValueOnce(new Error('Mongo down'));
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await expect(sut.cleanupExpiredData()).resolves.toBeUndefined();
  });

  // #6501 — `Message.sender` est une relation REQUISE. Purger un anonyme qui a
  // écrit rendait chacun de ses messages orphelin, et UN orphelin suffit à faire
  // rejeter par Prisma toute lecture de la conversation.
  it('spares anonymous participants who wrote — their messages would lose their sender (#6501)', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.cleanupExpiredData();

    expect(prisma.participant.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ type: 'anonymous', sentMessages: { none: {} } }),
      })
    );
  });

  // Épargner ne doit pas PROLONGER : la purge était la seule échéance d'une
  // session anonyme (aucune n'est lue à l'authentification). Un anonyme expiré
  // qui a écrit garde sa ligne — ses messages gardent leur auteur — mais sa
  // session se termine, exactement comme `endGuestSession` la termine.
  it('ends the session of the expired anonymous writers it spares (#6501)', async () => {
    const prisma = makePrisma();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.cleanupExpiredData();

    expect(prisma.participant.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        type: 'anonymous',
        isActive: true,
        lastActiveAt: expect.objectContaining({ lt: expect.any(Date) }),
        sentMessages: { some: {} },
      }),
      data: expect.objectContaining({ isActive: false, isOnline: false, leftAt: expect.any(Date) }),
    });
  });

  it('repairs orphaned message senders across EVERY conversation (#6501)', async () => {
    const conversationA = 'aaaaaaaaaaaaaaaaaaaaaaa1';
    const conversationB = 'aaaaaaaaaaaaaaaaaaaaaaa2';
    const ghostA = 'bbbbbbbbbbbbbbbbbbbbbbb1';
    const ghostB = 'bbbbbbbbbbbbbbbbbbbbbbb2';
    const db = makeOrphanedSenderDb({
      conversations: [conversationA, conversationB].map((id) => ({
        id,
        lastMessageAt: new Date('2026-09-01T00:00:00.000Z'),
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      })),
      messages: [
        { id: 'a1', conversationId: conversationA, senderId: ghostA, messageSource: 'user', createdAt: new Date('2026-08-01') },
        { id: 'b1', conversationId: conversationB, senderId: ghostB, messageSource: 'agent', createdAt: new Date('2026-08-02') },
      ],
    });
    const base = makePrisma();
    const prisma = {
      ...base,
      ...db.prisma,
      participant: { ...base.participant, ...db.prisma.participant },
      message: { ...base.message, ...db.prisma.message },
    };
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sut.cleanupExpiredData();

    expect(db.state.participants.map((participant) => participant.id).sort()).toEqual([ghostA, ghostB]);
  });

  it('keeps sweeping when the orphan repair fails — best-effort, like its neighbors (#6501)', async () => {
    const prisma = makePrisma();
    prisma.message.aggregateRaw.mockRejectedValueOnce(new Error('aggregate refused'));
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await expect(sut.cleanupExpiredData()).resolves.toBeUndefined();
    expect(prisma.message.aggregateRaw).toHaveBeenCalledTimes(1);
    expect(cleanupExpiredSessions).toHaveBeenCalledTimes(1);
  });
});

// ─── getMaintenanceStats ──────────────────────────────────────────────────────

describe('getMaintenanceStats', () => {
  it('returns stats with the correct shape and values from DB', async () => {
    const prisma = makePrisma();
    (prisma.user.count as jest.Mock<any>).mockResolvedValue(42);
    (prisma.participant.count as jest.Mock<any>).mockResolvedValue(7);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    const stats = await sut.getMaintenanceStats();

    expect(stats).toMatchObject({
      onlineUsers: 42,
      totalUsers: 42,
      anonymousSessions: 7,
      onlineAnonymous: 7,
      offlineThresholdMinutes: 30,
      maintenanceActive: false,
    });
  });

  it('returns null when DB throws an error', async () => {
    const prisma = makePrisma();
    (prisma.user.count as jest.Mock<any>).mockRejectedValue(new Error('DB down'));
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    const stats = await sut.getMaintenanceStats();

    expect(stats).toBeNull();
  });
});

// ─── processAccountDeletionRequests — fin de période de grâce (F9 bis) ────────
// Le balayage journalier met hors service, EN LOT, chaque compte dont la
// période de grâce est échue (`isActive: false` + `deletedAt`). Le révocateur
// est injecté comme les deux autres capacités côté socket (`setStatusBroadcastCallback`,
// `setIsCurrentlyConnected`) : le service ne touche jamais le manager.

type DeletionSweep = { processAccountDeletionRequests(): Promise<void> };
const sweepDeletions = (sut: MaintenanceService) =>
  (sut as unknown as DeletionSweep).processAccountDeletionRequests();

function expiredRequest(id: string, userId: string) {
  return { id, userId, status: 'CONFIRMED', gracePeriodEndsAt: new Date(Date.now() - 1000) };
}

function makeRevoker(order: string[], failFor?: string) {
  return jest.fn<(userId: string) => Promise<number>>(async (userId) => {
    if (userId === failFor) throw new Error('adapter down');
    order.push(`revoked:${userId}`);
    return 1;
  });
}

describe('processAccountDeletionRequests — la fin de période de grâce coupe les sockets du compte', () => {
  it("révoque chaque compte expiré avec son id, APRÈS que sa transaction a abouti", async () => {
    const order: string[] = [];
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a'), expiredRequest('req-b', 'user-b')]);
    prisma.$transaction = jest.fn<() => Promise<unknown[]>>(async () => { order.push('written'); return []; });
    const revokeSessions = makeRevoker(order);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    sut.setSessionRevoker(revokeSessions);

    await sweepDeletions(sut);

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(revokeSessions).toHaveBeenNthCalledWith(1, 'user-a');
    expect(revokeSessions).toHaveBeenNthCalledWith(2, 'user-b');
    expect(order).toEqual(['written', 'revoked:user-a', 'written', 'revoked:user-b']);
  });

  it("#17022 — la fin de grâce coupe aussi les séances « ensemble » du compte, et seulement après l'écriture", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a'), expiredRequest('req-b', 'user-b')]);
    prisma.$transaction = jest.fn<() => Promise<unknown[]>>()
      .mockRejectedValueOnce(new Error('write conflict'))
      .mockResolvedValueOnce([]);
    cutTogetherWhere.mockClear();
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sweepDeletions(sut);

    expect(cutTogetherWhere.mock.calls).toEqual([[{ userId: 'user-b' }]]);
  });

  it("une transaction qui échoue ne révoque PAS ce compte — il n'est pas hors service — et n'arrête pas le lot", async () => {
    const order: string[] = [];
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a'), expiredRequest('req-b', 'user-b')]);
    prisma.$transaction = jest.fn<() => Promise<unknown[]>>()
      .mockRejectedValueOnce(new Error('write conflict'))
      .mockResolvedValueOnce([]);
    const revokeSessions = makeRevoker(order);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    sut.setSessionRevoker(revokeSessions);

    await expect(sweepDeletions(sut)).resolves.toBeUndefined();

    expect(revokeSessions).toHaveBeenCalledTimes(1);
    expect(revokeSessions).toHaveBeenCalledWith('user-b');
  });

  it("échec de la révocation ⇒ la transaction est faite, le lot continue, l'échec est journalisé", async () => {
    const order: string[] = [];
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a'), expiredRequest('req-b', 'user-b')]);
    const revokeSessions = makeRevoker(order, 'user-a');
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    sut.setSessionRevoker(revokeSessions);

    await expect(sweepDeletions(sut)).resolves.toBeUndefined();

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(revokeSessions).toHaveBeenCalledTimes(2);
    expect(order).toEqual(['revoked:user-b']);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('user-a'), expect.any(Error));
  });

  // La purge refuse un identifiant qui n'est pas un ObjectId (audit #14448 M2) : ces deux
  // témoins portent donc un vrai identifiant de compte.
  const PURGED_ID = '507f1f77bcf86cd799439aaa';

  it('purge les tables ISOLÉES (sessions, profil vocal, liens de partage, notifications, carnet — #8284) de chaque compte expiré, sans attendre un clic sur « supprimer maintenant » (#3632)', async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', PURGED_ID)]);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    sut.setSessionRevoker(makeRevoker([]));

    await sweepDeletions(sut);

    expect(prisma.userSession.deleteMany).toHaveBeenCalledWith({ where: { userId: PURGED_ID } });
    expect(prisma.userVoiceModel.deleteMany).toHaveBeenCalledWith({ where: { userId: PURGED_ID } });
    // #10492 — les liens du compte sont LUS, leurs invités révoqués, puis supprimés.
    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith({ where: { createdBy: PURGED_ID }, select: { id: true } });
    expect(prisma.notification.deleteMany).toHaveBeenCalledWith({ where: { userId: PURGED_ID } });
    expect(prisma.userContact.deleteMany).toHaveBeenCalledWith({ where: { ownerId: PURGED_ID } });
    expect(prisma.contactJoinNotice.deleteMany).toHaveBeenCalledWith({ where: { recipientId: PURGED_ID } });
    expect(prisma.contactJoinNotice.deleteMany).toHaveBeenCalledWith({ where: { joinerId: PURGED_ID } });
  });

  it("un échec de la purge isolée ne fait pas compter l'expiration comme ratée — le lot continue", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', PURGED_ID)]);
    prisma.userSession.deleteMany.mockRejectedValueOnce(new Error('mongo down'));
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    sut.setSessionRevoker(makeRevoker([]));

    await expect(sweepDeletions(sut)).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(PURGED_ID), expect.any(Error));
  });

  it('sans révocateur injecté, le lot expire les demandes sans lever', async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a')]);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await expect(sweepDeletions(sut)).resolves.toBeUndefined();

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  // `privacy.json` promet l'anonymisation des messages à la fin de la grâce
  // (#5689) — même moment que la révocation de sessions, APRÈS l'écriture.
  it("anonymise les messages de CHAQUE compte expiré, APRÈS que sa transaction a abouti", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a'), expiredRequest('req-b', 'user-b')]);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sweepDeletions(sut);

    expect(anonymizeMessagesOfDeletedAccount).toHaveBeenNthCalledWith(1, prisma, 'user-a', expect.any(Object));
    expect(anonymizeMessagesOfDeletedAccount).toHaveBeenNthCalledWith(2, prisma, 'user-b', expect.any(Object));
  });

  // #19575 — la purge annonce chaque message retiré aux appareils déjà ouverts :
  // le manager Socket.IO naît après ce service, il est donc injecté et résolu À
  // L'APPEL, jamais capturé.
  it("remet à l'anonymisation le manager résolu AU MOMENT de la purge, pour qu'elle annonce les retraits", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a')]);
    const manager = { getIO: jest.fn(), enqueueOfflineMessageMutation: jest.fn() };
    let live: typeof manager | null = null;
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    sut.setMessageMutationManager(() => live);
    live = manager;

    await sweepDeletions(sut);

    expect(anonymizeMessagesOfDeletedAccount).toHaveBeenCalledWith(prisma, 'user-a', { manager, replayBudget: expect.any(Object) });
  });

  // #19575 (audit C3) — le balayage purge TOUS les comptes échus d'une passe : un
  // budget de rejeu par compte multiplierait le plafond de la file hors ligne.
  it("les comptes purgés d'un même balayage partagent UN budget de rejeu hors ligne", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([
      expiredRequest('req-a', 'user-a'),
      expiredRequest('req-b', 'user-b'),
    ]);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sweepDeletions(sut);

    const budgets = (anonymizeMessagesOfDeletedAccount as jest.Mock).mock.calls.map(([, , options]) => (options as { replayBudget: unknown }).replayBudget);
    expect(budgets).toHaveLength(2);
    expect(budgets[0]).toBe(budgets[1]);
  });

  it("sans manager injecté, la purge anonymise sans rien annoncer", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a')]);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sweepDeletions(sut);

    expect(anonymizeMessagesOfDeletedAccount).toHaveBeenCalledWith(prisma, 'user-a', { manager: undefined, replayBudget: expect.any(Object) });
  });

  it("une transaction qui échoue n'anonymise PAS les messages de ce compte", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a')]);
    prisma.$transaction = jest.fn<() => Promise<unknown[]>>().mockRejectedValueOnce(new Error('write conflict'));
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await expect(sweepDeletions(sut)).resolves.toBeUndefined();

    expect(anonymizeMessagesOfDeletedAccount).not.toHaveBeenCalled();
  });

  it("un échec d'anonymisation est journalisé et n'arrête pas le lot", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a'), expiredRequest('req-b', 'user-b')]);
    (anonymizeMessagesOfDeletedAccount as jest.Mock)
      .mockRejectedValueOnce(new Error('mongo down'))
      .mockResolvedValueOnce({ anonymized: 0 });
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await expect(sweepDeletions(sut)).resolves.toBeUndefined();

    expect(anonymizeMessagesOfDeletedAccount).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('user-a'), expect.any(Error));
  });

  // Les médias physiques du compte (#5690) — même moment que l'anonymisation
  // des messages, APRÈS que sa transaction a abouti.
  it("purge les médias de CHAQUE compte expiré, APRÈS que sa transaction a abouti", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a'), expiredRequest('req-b', 'user-b')]);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sweepDeletions(sut);

    expect(purgeMediaOfDeletedAccount).toHaveBeenNthCalledWith(1, prisma, attachmentService, expect.anything(), 'user-a');
    expect(purgeMediaOfDeletedAccount).toHaveBeenNthCalledWith(2, prisma, attachmentService, expect.anything(), 'user-b');
  });

  it("une transaction qui échoue ne purge PAS les médias de ce compte", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a')]);
    prisma.$transaction = jest.fn<() => Promise<unknown[]>>().mockRejectedValueOnce(new Error('write conflict'));
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await expect(sweepDeletions(sut)).resolves.toBeUndefined();

    expect(purgeMediaOfDeletedAccount).not.toHaveBeenCalled();
  });

  it('un échec de purge des médias est journalisé et n\'arrête pas le lot', async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a'), expiredRequest('req-b', 'user-b')]);
    (purgeMediaOfDeletedAccount as jest.Mock)
      .mockRejectedValueOnce(new Error('mongo down'))
      .mockResolvedValueOnce({ attachmentsDeleted: 0, postMediaDeleted: 0 });
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await expect(sweepDeletions(sut)).resolves.toBeUndefined();

    expect(purgeMediaOfDeletedAccount).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('user-a'), expect.any(Error));
  });

  // L'identité de la ligne `User` (#5691) — dernière des quatre catégories
  // promises par `privacy.json`, même moment que ses voisines ci-dessus.
  it("anonymise l'identité de CHAQUE compte expiré (#5691)", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a')]);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    sut.setSessionRevoker(makeRevoker([]));

    await sweepDeletions(sut);

    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-a', username: { not: 'compte-supprime-user-a' } },
      data: expect.objectContaining({ username: 'compte-supprime-user-a', displayName: null }),
    });
  });

  it("un échec de l'anonymisation d'identité ne fait pas compter l'expiration comme ratée — le lot continue", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a')]);
    prisma.user.updateMany.mockRejectedValueOnce(new Error('mongo down'));
    const sut = new MaintenanceService(prisma as any, attachmentService as any);
    sut.setSessionRevoker(makeRevoker([]));

    await expect(sweepDeletions(sut)).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('user-a'), expect.any(Error));
  });

  // Les adhésions aux communautés du compte (#5801) — même moment que la
  // purge des médias, APRÈS que sa transaction a abouti.
  it("désactive les adhésions aux communautés de CHAQUE compte expiré, APRÈS que sa transaction a abouti", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a'), expiredRequest('req-b', 'user-b')]);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sweepDeletions(sut);

    expect(deactivateCommunityMembershipsOfDeletedAccount).toHaveBeenNthCalledWith(1, prisma, 'user-a', expect.any(Function));
    expect(deactivateCommunityMembershipsOfDeletedAccount).toHaveBeenNthCalledWith(2, prisma, 'user-b', expect.any(Function));
  });

  // #18769 — le départ d'un compte supprimé se voit chez les membres restants,
  // par le serveur Socket.IO que le manager injecte après sa naissance.
  it("le départ d'un compte supprimé s'annonce aux membres restants par le serveur injecté (#18769)", async () => {
    jest.useRealTimers();
    const prisma = makePrisma() as any;
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a')]);
    prisma.community = { findFirst: jest.fn<any>().mockResolvedValue({ id: 'community-1', createdBy: 'creator-1' }) };
    prisma.communityMember = { findMany: jest.fn<any>().mockResolvedValue([{ userId: 'member-1', role: 'member' }]) };
    const emitted: Array<{ room: string; event: string; payload: any }> = [];
    const io = { to: (room: string) => ({ emit: (event: string, payload: unknown) => { emitted.push({ room, event, payload }); return true; } }) };
    const sut = new MaintenanceService(prisma, attachmentService as any);
    sut.setShareLinkRevocationLive({ resolveIO: () => io as any });

    await sweepDeletions(sut);
    const announce = (deactivateCommunityMembershipsOfDeletedAccount as jest.Mock).mock.calls[0]![2] as (changes: unknown[]) => void;
    announce([{ kind: 'left', communityId: 'community-1', userId: 'user-a', reason: 'removed' }]);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(emitted.map((e) => e.room).sort()).toEqual(['user:creator-1', 'user:member-1', 'user:user-a']);
    expect(emitted.every((e) => e.event === 'community:member-left')).toBe(true);
    expect(emitted[0]!.payload).toEqual({
      communityId: 'community-1',
      userId: 'user-a',
      reason: 'removed',
      memberCount: 1,
      at: expect.any(String),
    });
  });

  it("sans serveur Socket.IO injecté, l'annonce ne fait rien et ne lève pas", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a')]);
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await sweepDeletions(sut);
    const announce = (deactivateCommunityMembershipsOfDeletedAccount as jest.Mock).mock.calls[0]![2] as (changes: unknown[]) => void;

    expect(() => announce([{ kind: 'left', communityId: 'community-1', userId: 'user-a', reason: 'removed' }])).not.toThrow();
  });

  it("une transaction qui échoue ne désactive PAS les adhésions de ce compte", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a')]);
    prisma.$transaction = jest.fn<() => Promise<unknown[]>>().mockRejectedValueOnce(new Error('write conflict'));
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await expect(sweepDeletions(sut)).resolves.toBeUndefined();

    expect(deactivateCommunityMembershipsOfDeletedAccount).not.toHaveBeenCalled();
  });

  it("un échec de désactivation des adhésions est journalisé et n'arrête pas le lot", async () => {
    const prisma = makePrisma();
    prisma.accountDeletionRequest.findMany.mockResolvedValueOnce([expiredRequest('req-a', 'user-a'), expiredRequest('req-b', 'user-b')]);
    (deactivateCommunityMembershipsOfDeletedAccount as jest.Mock)
      .mockRejectedValueOnce(new Error('mongo down'))
      .mockResolvedValueOnce({ deactivated: 0 });
    const sut = new MaintenanceService(prisma as any, attachmentService as any);

    await expect(sweepDeletions(sut)).resolves.toBeUndefined();

    expect(deactivateCommunityMembershipsOfDeletedAccount).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('user-a'), expect.any(Error));
  });
});
