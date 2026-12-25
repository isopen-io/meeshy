/**
 * Unit tests for InitService.shouldInitialize.
 * Covers: production guard for FORCE_DB_RESET, force-reset flag, all entities
 * present (no init needed), any missing entity (init needed), DB error (init needed).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
}));

// Mock AuthService (required by InitService constructor)
jest.mock('../../../services/AuthService', () => ({
  AuthService: jest.fn().mockImplementation(() => ({
    register: jest.fn<any>().mockResolvedValue({ user: { id: 'user-1', username: 'test', displayName: 'Test' } }),
  })),
}));

import { InitService, reservedGlobalMemberRole } from '../../../services/InitService';

// ─── Factories ────────────────────────────────────────────────────────────────

const GLOBAL_CONV = { id: 'conv-global', identifier: 'meeshy' };
const MEESHY_USER = { id: 'user-meeshy', username: 'meeshy' };
const ADMIN_USER = { id: 'user-admin', username: 'admin' };
const ATABETH_USER = { id: 'user-atabeth', username: 'atabeth' };
const MEMBER_ENTRY = { id: 'part-1' };

function makePrisma(overrides: {
  globalConv?: any;
  meeshyUser?: any;
  adminUser?: any;
  atabethUser?: any;
  bigbossMember?: any;
  adminMember?: any;
} = {}) {
  const {
    globalConv = GLOBAL_CONV,
    meeshyUser = MEESHY_USER,
    adminUser = ADMIN_USER,
    atabethUser = ATABETH_USER,
    bigbossMember = MEMBER_ENTRY,
    adminMember = MEMBER_ENTRY,
  } = overrides;

  let findFirstCallCount = 0;
  // shouldInitialize calls conversation.findFirst and user.findFirst (3x) and participant.findFirst (2x)
  // We track by type — simplest: use separate mocks per model
  return {
    conversation: {
      findFirst: jest.fn<any>().mockResolvedValue(globalConv),
      create: jest.fn<any>().mockResolvedValue(globalConv),
    },
    user: {
      findFirst: jest.fn<any>()
        .mockResolvedValueOnce(meeshyUser)
        .mockResolvedValueOnce(adminUser)
        .mockResolvedValueOnce(atabethUser)
        .mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
      update: jest.fn<any>().mockResolvedValue({}),
      create: jest.fn<any>().mockResolvedValue({}),
    },
    participant: {
      findFirst: jest.fn<any>()
        .mockResolvedValueOnce(bigbossMember)
        .mockResolvedValueOnce(adminMember)
        .mockResolvedValue(null),
      create: jest.fn<any>().mockResolvedValue({}),
      createMany: jest.fn<any>().mockResolvedValue({}),
    },
    $runCommandRaw: jest.fn<any>().mockResolvedValue({}),
  };
}

const originalEnv = process.env;

beforeEach(() => {
  process.env = { ...originalEnv };
});

afterEach(() => {
  process.env = originalEnv;
});

// ─── shouldInitialize ─────────────────────────────────────────────────────────

describe('InitService.shouldInitialize', () => {
  it('returns false when FORCE_DB_RESET=true in production (safety guard)', async () => {
    process.env.FORCE_DB_RESET = 'true';
    process.env.NODE_ENV = 'production';
    // #3623 — le constructeur exige désormais un JWT_SECRET fort en production.
    process.env.JWT_SECRET = 'a-strong-test-secret-with-32-plus-characters';
    const sut = new InitService(makePrisma() as any);

    const result = await sut.shouldInitialize();

    expect(result).toBe(false);
  });

  it('returns true immediately when FORCE_DB_RESET=true and not in production', async () => {
    process.env.FORCE_DB_RESET = 'true';
    process.env.NODE_ENV = 'development';
    const sut = new InitService(makePrisma() as any);

    const result = await sut.shouldInitialize();

    expect(result).toBe(true);
  });

  it('returns false when all required entities already exist', async () => {
    delete process.env.FORCE_DB_RESET;
    process.env.NODE_ENV = 'test';
    const sut = new InitService(makePrisma() as any);

    const result = await sut.shouldInitialize();

    expect(result).toBe(false);
  });

  it('returns true when the global conversation is missing', async () => {
    delete process.env.FORCE_DB_RESET;
    const sut = new InitService(makePrisma({ globalConv: null }) as any);

    const result = await sut.shouldInitialize();

    expect(result).toBe(true);
  });

  it('returns true when the meeshy (bigboss) user is missing', async () => {
    delete process.env.FORCE_DB_RESET;
    const sut = new InitService(makePrisma({ meeshyUser: null }) as any);

    const result = await sut.shouldInitialize();

    expect(result).toBe(true);
  });

  it('returns true when the admin user is missing', async () => {
    delete process.env.FORCE_DB_RESET;
    const sut = new InitService(makePrisma({ adminUser: null }) as any);

    const result = await sut.shouldInitialize();

    expect(result).toBe(true);
  });

  it('returns true when a user membership entry is missing', async () => {
    delete process.env.FORCE_DB_RESET;
    const sut = new InitService(makePrisma({ bigbossMember: null }) as any);

    const result = await sut.shouldInitialize();

    expect(result).toBe(true);
  });

  it('returns true when a DB error occurs during the check', async () => {
    delete process.env.FORCE_DB_RESET;
    const prisma = makePrisma();
    (prisma.conversation.findFirst as jest.Mock<any>).mockRejectedValue(new Error('DB down'));
    const sut = new InitService(prisma as any);

    const result = await sut.shouldInitialize();

    expect(result).toBe(true);
  });
});

// ─── reservedGlobalMemberRole — casse du rôle ────────────────────────────────
//
// `Participant.role` est une casse UNIQUE en base (minuscules, `MemberRole` de
// `@meeshy/shared/types/role-types`) — la casse que les gardes comparent
// (`hasMinimumMemberRole`, `role === 'admin'` dans `routes/conversations/participants.ts`).
// Ce seed écrivait `'CREATOR'` / `'ADMIN'` / `'MEMBER'` : un « ADMIN » du salon
// global n'était administrateur nulle part (#3875). L'ajout lui-même est
// désormais délégué à `ensureGlobalConversationMembership` (#3876, source
// unique, sa propre suite de tests) — ce module ne garde que le mapping
// username → rôle réservé, propre au seed.

describe('InitService.reservedGlobalMemberRole', () => {
  it.each([
    ['meeshy', 'creator'],
    ['admin', 'admin'],
    ['some-regular-user', 'member'],
  ])('username=%s → role=%s, jamais la casse majuscule', (username, expectedRole) => {
    expect(reservedGlobalMemberRole(username)).toBe(expectedRole);
  });
});

// ─── ensurePostGeoIndex ───────────────────────────────────────────────────────
//
// L'index `2dsphere` de `Post.geoPoint` vivait dans `initializeDatabase()`,
// que `server.ts` ne lance que si `shouldInitialize()` est vrai — c'est-à-dire
// sur une base VIDE. Une base déjà peuplée ne le recevait donc jamais :
// `/posts/nearby` et `/posts/nearby/density` rendaient 500 en production
// (`$geoNear requires a 2d or 2dsphere index, but none were found`,
// 2026-08-25). L'index est un invariant de CHAQUE boot, pas du premier.

describe('InitService.ensurePostGeoIndex', () => {
  const GEO_INDEX_COMMAND = {
    createIndexes: 'Post',
    indexes: [{ key: { geoPoint: '2dsphere' }, name: 'Post_geoPoint_2dsphere' }],
  };

  it('creates the 2dsphere index on Post.geoPoint on an already-initialized database', async () => {
    delete process.env.FORCE_DB_RESET;
    const prisma = makePrisma();
    const sut = new InitService(prisma as any);
    expect(await sut.shouldInitialize()).toBe(false);

    await sut.ensurePostGeoIndex();

    expect(prisma.$runCommandRaw).toHaveBeenCalledWith(GEO_INDEX_COMMAND);
  });

  it('rethrows when MongoDB refuses the index — the boot must not continue on a silent miss', async () => {
    const prisma = makePrisma();
    (prisma.$runCommandRaw as jest.Mock<any>).mockRejectedValue(new Error('not authorized on meeshy'));
    const sut = new InitService(prisma as any);

    await expect(sut.ensurePostGeoIndex()).rejects.toThrow('not authorized on meeshy');
  });
});

// ─── Un index reconnu à sa CLÉ (#26452) ─────────────────────────────────────
//
// Réponse relevée sur une MongoDB 8.0.40 réelle : le même index, posé par
// `prisma db push` sous le nom que Prisma lui donne, fait répondre 85. L'index
// EXISTE — seul son nom diffère —, donc l'invariant est satisfait.

describe('InitService — un index déjà posé sous un autre nom est un index posé', () => {
  const refusal = (message: string) =>
    Object.assign(new Error('Raw query failed'), { code: 'P2010', meta: { code: 'unknown', message } });
  const SAME_INDEX_OTHER_NAME = refusal(
    'Kind: Command failed: Error code 85 (IndexOptionsConflict): Index already exists with a different name: UserContact_ownerId_updatedAt_idx, labels: {}, source: None',
  );
  const steps = ['ensurePostGeoIndex', 'ensureFriendRequestIndexes', 'ensureContactDeltaIndex'] as const;

  it.each(steps)('%s ne lève pas', async (step) => {
    const prisma = makePrisma();
    (prisma.$runCommandRaw as jest.Mock<any>).mockRejectedValue(SAME_INDEX_OTHER_NAME);

    await expect(new InitService(prisma as any)[step]()).resolves.toBeUndefined();
  });

  it.each(steps)('%s lève toujours quand MongoDB refuse pour une autre raison', async (step) => {
    const prisma = makePrisma();
    (prisma.$runCommandRaw as jest.Mock<any>).mockRejectedValue(refusal('Error code 13 (Unauthorized): not authorized'));

    await expect(new InitService(prisma as any)[step]()).rejects.toThrow();
  });
});

// ─── ensureMessageDedupIndexes (#18621) ──────────────────────────────────────
//
// L'index unique PARTIEL `(conversationId, clientMessageId)` est la seule chose
// qui ferme la fenêtre de concurrence du dedup d'envoi. Il vivait dans une
// migration `.mongodb.js` qu'aucun déploiement ne joue — il a manqué DEUX MOIS
// en production sans que rien ne le détecte. La méthode ci-dessous le pose au
// même titre que ses voisins, et ce témoin mesure le CÂBLAGE : que la commande
// part bien vers la base de CE service, pas seulement que la spec est juste.

describe('InitService.ensureMessageDedupIndexes', () => {
  it('demande l’index de dedup sur une base DÉJÀ initialisée — c’est elle qui porte les messages', async () => {
    delete process.env.FORCE_DB_RESET;
    const prisma = makePrisma();
    (prisma.$runCommandRaw as jest.Mock<any>).mockResolvedValue({ numIndexesBefore: 1, numIndexesAfter: 2 });
    const sut = new InitService(prisma as any);
    expect(await sut.shouldInitialize()).toBe(false);

    await sut.ensureMessageDedupIndexes();

    expect(prisma.$runCommandRaw).toHaveBeenCalledWith({
      createIndexes: 'Message',
      indexes: [{
        key: { conversationId: 1, clientMessageId: 1 },
        name: 'messages_conversationId_clientMessageId_unique',
        unique: true,
        partialFilterExpression: { clientMessageId: { $exists: true, $type: 'string', $gt: '' } },
      }],
    });
  });

  /**
   * Un `E11000` dit que des doublons existent DÉJÀ — exactement ce que l'index
   * devait empêcher. Le taire ferait du démarrage le complice du défaut qu'il
   * vient mesurer, et personne ne regarderait plus jamais.
   */
  it('remonte une erreur qui n’est pas un conflit d’index — le boot ne continue pas sur un dedup inexistant', async () => {
    const prisma = makePrisma();
    (prisma.$runCommandRaw as jest.Mock<any>).mockRejectedValue(new Error('E11000 duplicate key'));
    const sut = new InitService(prisma as any);

    await expect(sut.ensureMessageDedupIndexes()).rejects.toThrow('E11000');
  });

  /**
   * Un conflit 85/86 est l'autre moitié, et il ne se traite PAS pareil : un
   * index du même nom avec une autre spec existe, et le droper sous une base
   * vivante est l'affaire d'une migration nommée. Le démarrage le SIGNALE et
   * continue — refuser de servir laisserait en prime personne pour diagnostiquer.
   */
  it('n’arrête pas le boot sur un conflit de spec — il le SIGNALE', async () => {
    const prisma = makePrisma();
    (prisma.$runCommandRaw as jest.Mock<any>).mockRejectedValue(
      Object.assign(new Error('Error code 85 (IndexOptionsConflict)'), {
        meta: { message: 'Error code 85 (IndexOptionsConflict): different options' },
      }),
    );
    const sut = new InitService(prisma as any);

    await expect(sut.ensureMessageDedupIndexes()).resolves.toBeUndefined();
  });
});

// #10000 — World Wide se sème à CHAQUE boot. Son échec ne doit pas arrêter la
// passerelle : la messagerie entière ne tombe pas parce que la porte publique
// n'a pas pu être posée — l'erreur est journalisée, le boot suivant réessaie.
describe('InitService.ensureWorldConversation', () => {
  // Audit #10000 — promouvoir le CODE ne doit pas écrire en production : le seed
  // ne s'exécute que sur un `WORLD_SEED_ENABLED=true` explicite.
  it.each([undefined, '', 'false', '1', 'TRUE '])('n’écrit RIEN tant que WORLD_SEED_ENABLED vaut %p', async (flag) => {
    if (flag === undefined) delete process.env.WORLD_SEED_ENABLED;
    else process.env.WORLD_SEED_ENABLED = flag;
    const prisma = makePrisma();
    const sut = new InitService(prisma as any);

    await sut.ensureWorldConversation();

    expect(prisma.conversation.findFirst).not.toHaveBeenCalled();
    expect(prisma.conversation.create).not.toHaveBeenCalled();
    expect(prisma.participant.create).not.toHaveBeenCalled();
  });

  it('sème World Wide quand WORLD_SEED_ENABLED=true', async () => {
    process.env.WORLD_SEED_ENABLED = 'true';
    const prisma = makePrisma({ globalConv: null });
    (prisma.conversation.create as jest.Mock<any>).mockResolvedValue({ id: 'conv-world' });
    const sut = new InitService(prisma as any);

    await sut.ensureWorldConversation();

    expect(prisma.conversation.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ identifier: 'world' }) }),
    );
  });

  it('ne rejette pas quand la base refuse le seed — le démarrage continue', async () => {
    process.env.WORLD_SEED_ENABLED = 'true';
    const prisma = makePrisma();
    (prisma.conversation.findFirst as jest.Mock<any>).mockRejectedValue(new Error('not authorized on meeshy'));
    const sut = new InitService(prisma as any);

    await expect(sut.ensureWorldConversation()).resolves.toBeUndefined();
  });
});
