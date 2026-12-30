/**
 * #14272 — resserrer l'audience d'un post retire les notifications de qui ne
 * peut plus le lire, et seulement les leurs.
 *
 * Le verdict « encore visible » est `canUserConsumePost`, exercé RÉEL :
 * le double Prisma porte les relations, les communautés et les références, et
 * la fonction doit juger chaque destinataire distinct contre l'ACL rechargée
 * une fois — jamais ordonner les visibilités entre elles. PUBLIC → ONLY [A]
 * est le témoin : B perd ses lignes (et l'annonce), A et l'auteur les gardent.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { PostVisibility } from '@meeshy/shared/prisma/client';
import { usableAccountsFindMany } from '../../../__tests__/helpers/usable-accounts';
import { retractLostAudienceNotifications } from '../retractLostAudienceNotifications';

const POST_ID = '507f1f77bcf86cd799439011';
const OTHER_POST_ID = '507f1f77bcf86cd799439012';

const AUTHOR_ID = '64a000000000000000000001';
const A_ID = '64a00000000000000000000a';
const B_ID = '64a00000000000000000000b';
const C_ID = '64a00000000000000000000c';

interface NotificationRow {
  readonly id: string;
  readonly userId: string;
  readonly postId: string | null;
  readonly repostId?: string;
  readonly originalPostId?: string;
  readonly type?: string;
}

interface World {
  readonly acl: Record<string, unknown> | null;
  readonly aclError?: Error;
  /** Paires d'amis (ordre indifférent). */
  readonly friends: ReadonlyArray<readonly [string, string]>;
  /** userId → communautés partagées avec l'auteur. */
  readonly communities: Readonly<Record<string, readonly string[]>>;
  /** Utilisateurs nommés dans le post (référence). */
  readonly mentions: ReadonlySet<string>;
}

const aclOf = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: POST_ID,
  authorId: AUTHOR_ID,
  visibility: PostVisibility.ONLY,
  visibilityUserIds: [A_ID],
  expiresAt: null,
  communityId: null,
  ...overrides,
});

let rows: NotificationRow[] = [];
const runCommandRaw = jest.fn<any>();
const deleteMany = jest.fn<any>();
const announceNotificationsRetracted = jest.fn<any>();
const announcer = { announceNotificationsRetracted } as any;

function matchesClause(row: NotificationRow, clause: Record<string, { $in?: string[] }>): boolean {
  return Object.entries(clause).every(([path, predicate]) => {
    const byPath: Record<string, string | null | undefined> = {
      'context.postId': row.postId,
      'metadata.repostId': row.repostId,
      'metadata.originalPostId': row.originalPostId,
    };
    const value = byPath[path];
    return value != null && (predicate.$in ?? []).includes(value);
  });
}

function seed(seeded: NotificationRow[]): void {
  rows = [...seeded];
  runCommandRaw.mockImplementation(async (command: any) => {
    const clauses: Array<Record<string, { $in?: string[] }>> | undefined = command?.filter?.$or;
    const excludedType: string | undefined = command?.filter?.type?.$ne;
    const matched = rows.filter(
      (row) =>
        (excludedType === undefined || row.type !== excludedType) &&
        (clauses === undefined || clauses.some((clause) => matchesClause(row, clause))),
    );
    const batch = matched.slice(0, command?.batchSize ?? matched.length);
    return {
      cursor: {
        firstBatch: batch.map((row) => ({
          _id: { $oid: row.id },
          userId: { $oid: row.userId },
          delivery: { pushSent: true },
        })),
      },
      ok: 1,
    };
  });
  deleteMany.mockImplementation(async ({ where }: any) => {
    const removing: string[] = where?.id?.in ?? [];
    const before = rows.length;
    rows = rows.filter((row) => !removing.includes(row.id));
    return { count: before - rows.length };
  });
}

const pairKey = (a: string, b: string): string => [a, b].sort().join('|');

function makePrisma(world: World) {
  const friendPairs = new Set(world.friends.map(([a, b]) => pairKey(a, b)));
  const communities = world.communities;
  return {
    post: {
      findFirst: jest.fn<any>(async () => {
        if (world.aclError) throw world.aclError;
        return world.acl;
      }),
    },
    user: {
      // Aucun blocage dans ce monde : la séparation ne tranche jamais ici.
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: usableAccountsFindMany(),
    },
    userRelation: {
      findUnique: jest.fn<any>(async ({ where }: any) => {
        const { userLowId, userHighId } = where.userLowId_userHighId;
        if (!friendPairs.has(pairKey(userLowId, userHighId))) return null;
        return { userLowId, userHighId, grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND', transitions: [] };
      }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    friendRequest: { findFirst: jest.fn<any>().mockResolvedValue(null) },
    community: { findFirst: jest.fn<any>().mockResolvedValue(null) },
    communityMember: {
      findMany: jest.fn<any>(async ({ where }: any) => {
        if (typeof where.userId === 'string') {
          return (communities[where.userId] ?? []).map((communityId) => ({ communityId }));
        }
        return [];
      }),
      findFirst: jest.fn<any>(async ({ where }: any) => {
        const shared = (communities[where.userId] ?? []).some((id) => (where.communityId?.in ?? []).includes(id));
        return shared ? { id: 'm1' } : null;
      }),
    },
    participant: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      findFirst: jest.fn<any>().mockResolvedValue(null),
    },
    postMention: {
      findUnique: jest.fn<any>(async ({ where }: any) => {
        const mentioned = where.post_user_mention_unique.mentionedUserId;
        return world.mentions.has(mentioned) ? { expiredViewAt: null } : null;
      }),
    },
    $runCommandRaw: runCommandRaw,
    notification: { deleteMany },
  } as any;
}

const notification = (id: string, userId: string, postId: string | null = POST_ID): NotificationRow => ({ id, userId, postId });

beforeEach(() => {
  jest.clearAllMocks();
  announceNotificationsRetracted.mockResolvedValue(undefined);
  seed([]);
});

describe('retractLostAudienceNotifications (#14272)', () => {
  it('témoin PUBLIC → ONLY [A] : B supprimé et annoncé, A et auteur conservés', async () => {
    const prisma = makePrisma({ acl: aclOf(), friends: [], communities: {}, mentions: new Set() });
    seed([
      notification('n-auteur', AUTHOR_ID),
      notification('n-a1', A_ID),
      notification('n-a2', A_ID),
      notification('n-b1', B_ID),
      notification('n-b2', B_ID),
      notification('n-autre-post', B_ID, OTHER_POST_ID),
    ]);

    const count = await retractLostAudienceNotifications(prisma, POST_ID, announcer);

    expect(count).toBe(2);
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['n-b1', 'n-b2'] } } });
    expect(rows.map((row) => row.id)).toEqual(['n-auteur', 'n-a1', 'n-a2', 'n-autre-post']);
    expect(announceNotificationsRetracted).toHaveBeenCalledWith([
      { id: 'n-b1', userId: B_ID, pushSent: true },
      { id: 'n-b2', userId: B_ID, pushSent: true },
    ]);
    // Une seule lecture d'ACL pour tout le balayage.
    expect(prisma.post.findFirst).toHaveBeenCalledTimes(1);
  });

  it('lit les trois chemins JSON et préserve content_removed', async () => {
    const prisma = makePrisma({ acl: aclOf(), friends: [], communities: {}, mentions: new Set() });
    seed([
      { id: 'n-repost', userId: B_ID, postId: OTHER_POST_ID, repostId: POST_ID },
      { id: 'n-relais', userId: B_ID, postId: OTHER_POST_ID, originalPostId: POST_ID },
      { id: 'n-retrait', userId: B_ID, postId: POST_ID, type: 'content_removed' },
    ]);

    const count = await retractLostAudienceNotifications(prisma, POST_ID, announcer);

    expect(count).toBe(2);
    expect(rows.map((row) => row.id)).toEqual(['n-retrait']);
    expect(runCommandRaw).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: expect.objectContaining({
          type: { $ne: 'content_removed' },
          $or: [
            { 'context.postId': { $in: [POST_ID] } },
            { 'metadata.repostId': { $in: [POST_ID] } },
            { 'metadata.originalPostId': { $in: [POST_ID] } },
          ],
        }),
      }),
    );
  });

  it('EXCEPT qui ajoute B : B part, l’ami non exclu reste, le non-ami part', async () => {
    const prisma = makePrisma({
      acl: aclOf({ visibility: PostVisibility.EXCEPT, visibilityUserIds: [B_ID] }),
      friends: [[AUTHOR_ID, A_ID], [AUTHOR_ID, B_ID]],
      communities: {},
      mentions: new Set(),
    });
    seed([
      notification('n-a', A_ID),
      notification('n-b', B_ID),
      notification('n-c', C_ID),
    ]);

    const count = await retractLostAudienceNotifications(prisma, POST_ID, announcer);

    expect(count).toBe(2);
    expect(rows.map((row) => row.id)).toEqual(['n-a']);
    expect(announceNotificationsRetracted).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'n-b', userId: B_ID }),
        expect.objectContaining({ id: 'n-c', userId: C_ID }),
      ]),
    );
  });

  it('FRIENDS → COMMUNITY : l’ami sans communauté part, le co-membre non-ami reste', async () => {
    const prisma = makePrisma({
      acl: aclOf({ visibility: PostVisibility.COMMUNITY, visibilityUserIds: [] }),
      friends: [[AUTHOR_ID, A_ID]],
      communities: { [AUTHOR_ID]: ['c-1'], [C_ID]: ['c-1'] },
      mentions: new Set(),
    });
    seed([
      notification('n-ami', A_ID),
      notification('n-comembre', C_ID),
      notification('n-auteur', AUTHOR_ID),
    ]);

    const count = await retractLostAudienceNotifications(prisma, POST_ID, announcer);

    expect(count).toBe(1);
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['n-ami'] } } });
    expect(rows.map((row) => row.id)).toEqual(['n-comembre', 'n-auteur']);
  });

  it('nommé hors liste ONLY mais encore lisible par référence : sa notification reste', async () => {
    const prisma = makePrisma({
      acl: aclOf(),
      friends: [],
      communities: {},
      mentions: new Set([B_ID]),
    });
    seed([
      notification('n-a', A_ID),
      notification('n-b-nomme', B_ID),
      notification('n-c', C_ID),
    ]);

    const count = await retractLostAudienceNotifications(prisma, POST_ID, announcer);

    expect(count).toBe(1);
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['n-c'] } } });
    expect(rows.map((row) => row.id)).toEqual(['n-a', 'n-b-nomme']);
  });

  it('draine au-delà d’un lot plein de partants', async () => {
    const prisma = makePrisma({ acl: aclOf(), friends: [], communities: {}, mentions: new Set() });
    const audience = Array.from({ length: 207 }, (_, index) => notification(`n${index}`, B_ID));
    seed(audience);

    const count = await retractLostAudienceNotifications(prisma, POST_ID, announcer);

    expect(count).toBe(207);
    expect(rows).toHaveLength(0);
    expect(runCommandRaw.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(deleteMany.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('ACL absente : abandon sans suppression ni annonce', async () => {
    const prisma = makePrisma({ acl: null, friends: [], communities: {}, mentions: new Set() });
    seed([notification('n-b', B_ID)]);

    const count = await retractLostAudienceNotifications(prisma, POST_ID, announcer);

    expect(count).toBe(0);
    expect(deleteMany).not.toHaveBeenCalled();
    expect(announceNotificationsRetracted).not.toHaveBeenCalled();
    expect(rows.map((row) => row.id)).toEqual(['n-b']);
  });

  it('ACL illisible : abandon sans suppression, l’appelant garde l’édition', async () => {
    const prisma = makePrisma({
      acl: aclOf(),
      aclError: new Error('mongo down'),
      friends: [],
      communities: {},
      mentions: new Set(),
    });
    seed([notification('n-b', B_ID)]);

    const count = await retractLostAudienceNotifications(prisma, POST_ID, announcer);

    expect(count).toBe(0);
    expect(deleteMany).not.toHaveBeenCalled();
    expect(announceNotificationsRetracted).not.toHaveBeenCalled();
    expect(rows.map((row) => row.id)).toEqual(['n-b']);
  });

  it('retire les lignes même sans annonceur branché', async () => {
    const prisma = makePrisma({ acl: aclOf(), friends: [], communities: {}, mentions: new Set() });
    seed([notification('n-b', B_ID)]);

    const count = await retractLostAudienceNotifications(prisma, POST_ID, undefined);

    expect(count).toBe(1);
    expect(rows).toHaveLength(0);
  });

  it('ne supprime rien quand tout le monde peut encore lire le post', async () => {
    const prisma = makePrisma({
      acl: aclOf({ visibility: PostVisibility.PUBLIC, visibilityUserIds: [] }),
      friends: [],
      communities: {},
      mentions: new Set(),
    });
    seed([notification('n-a', A_ID), notification('n-b', B_ID)]);

    const count = await retractLostAudienceNotifications(prisma, POST_ID, announcer);

    expect(count).toBe(0);
    expect(deleteMany).not.toHaveBeenCalled();
    expect(announceNotificationsRetracted).not.toHaveBeenCalled();
  });
});
