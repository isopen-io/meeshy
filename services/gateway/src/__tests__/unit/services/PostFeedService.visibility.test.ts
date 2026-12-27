import { withBlockRawRead } from '../../helpers/block-raw-read';
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { PostFeedService } from '../../../services/PostFeedService';

/**
 * `user.findMany` / `user.findUnique` sont les DEUX lectures de
 * `getBlockRelatedUserIds` (#7184) : « qui m'a bloqué » et « qui j'ai
 * bloqué ». Un double qui les omettait faisait tomber tout ce fichier dès que
 * la garde est entrée dans `buildVisibilityFilter` — et c'est un bon signal :
 * une garde qui n'apparaît dans aucun double est une garde que personne
 * n'exerce.
 */
function makeMockPrisma(overrides: Record<string, any> = {}) {
  return {
    user: withBlockRawRead({
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue({ blockedUserIds: [] }),
    }),
    post: { findMany: jest.fn().mockResolvedValue([]) },
    postView: { findMany: jest.fn().mockResolvedValue([]) },
    postReaction: { findMany: jest.fn().mockResolvedValue([]) },
    userRelation: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    friendRequest: { findMany: jest.fn().mockResolvedValue([]) },
    participant: { findMany: jest.fn().mockResolvedValue([]) },
    communityMember: { findMany: jest.fn() },
    ...overrides,
  } as any;
}

describe('PostFeedService COMMUNITY visibility', () => {
  let prisma: any;
  beforeEach(() => {
    prisma = makeMockPrisma();
    // getCommunityCoMemberIds: 1) communautés du viewer, 2) co-membres
    prisma.communityMember.findMany
      .mockResolvedValueOnce([{ communityId: 'c1' }])
      .mockResolvedValueOnce([{ userId: 'co-1' }]);
  });

  it('getStories filters COMMUNITY posts to community co-members', async () => {
    const service = new PostFeedService(prisma);
    await service.getStories('viewer-1');
    const whereArg = prisma.post.findMany.mock.calls[0][0].where;
    const orClauses = whereArg.AND[0].OR;
    expect(orClauses).toContainEqual({
      visibility: 'COMMUNITY',
      authorId: { in: ['co-1'] },
      OR: [{ communityId: null }, { communityId: { isSet: false } }],
    });
  });

  it('getStatuses filters COMMUNITY posts to community co-members', async () => {
    const service = new PostFeedService(prisma);
    await service.getStatuses('viewer-1');
    const whereArg = prisma.post.findMany.mock.calls[0][0].where;
    const orClauses = whereArg.AND[0].OR;
    expect(orClauses).toContainEqual({
      visibility: 'COMMUNITY',
      authorId: { in: ['co-1'] },
      OR: [{ communityId: null }, { communityId: { isSet: false } }],
    });
  });
});

// ---------------------------------------------------------------------------
// getFeed — FRIENDS-visibility posts must be gated to the viewer's contacts.
//
// Regression: the main ranked feed used a flat `visibility: { in: ['PUBLIC',
// 'FRIENDS'] }` with NO author/friend gate, so ANY user's FRIENDS-only post was
// served to EVERY viewer — a privacy leak on the most-hit social surface. Every
// sibling method (getStories/getStatuses/getReels) already gates through
// buildVisibilityFilter; getFeed was the one that skipped it.
// ---------------------------------------------------------------------------
describe('PostFeedService.getFeed visibility gating', () => {
  function feedPrisma() {
    return makeMockPrisma({
      // Viewer 'viewer-1' is friends with 'friend-1' (accepted request).
      userRelation: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
      friendRequest: {
        findMany: jest.fn().mockResolvedValue([{ senderId: 'viewer-1', receiverId: 'friend-1' }]),
      },
      // No direct-conversation contacts (two-step lookup returns empty first).
      participant: { findMany: jest.fn().mockResolvedValue([]) },
      // Community co-member 'co-1'.
      communityMember: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ communityId: 'c1' }])
          .mockResolvedValueOnce([{ userId: 'co-1' }]),
      },
    });
  }

  it('gates FRIENDS posts to the viewer\'s contacts instead of leaking them to everyone', async () => {
    const prisma = feedPrisma();
    const service = new PostFeedService(prisma);
    await service.getFeed('viewer-1');

    const where = prisma.post.findMany.mock.calls[0][0].where;
    // No bare visibility IN-filter that would leak every FRIENDS post.
    expect(where.visibility).toBeUndefined();
    // FRIENDS branch is gated by the author being one of the viewer's contacts.
    const orClauses = where.AND[0].OR;
    expect(orClauses).toContainEqual({ visibility: 'FRIENDS', authorId: { in: ['friend-1'] } });
  });

  it('still serves PUBLIC posts, the viewer\'s own posts, and community co-members', async () => {
    const prisma = feedPrisma();
    const service = new PostFeedService(prisma);
    await service.getFeed('viewer-1');

    const orClauses = prisma.post.findMany.mock.calls[0][0].where.AND[0].OR;
    expect(orClauses).toContainEqual({ visibility: 'PUBLIC' });
    expect(orClauses).toContainEqual({ authorId: 'viewer-1' });
    expect(orClauses).toContainEqual({
      visibility: 'COMMUNITY',
      authorId: { in: ['co-1'] },
      OR: [{ communityId: null }, { communityId: { isSet: false } }],
    });
  });
});

// ---------------------------------------------------------------------------
// getUserPosts — a friend viewing a profile MUST see that author's FRIENDS
// posts; anonymous/non-contact viewers stay PUBLIC-only; the author sees all.
//
// Mirror image of the getFeed leak: getUserPosts hard-coded `visibility =
// 'PUBLIC'` for any non-author viewer, so a friend never saw the author's
// friends-only posts on their profile.
// ---------------------------------------------------------------------------
describe('PostFeedService.getUserPosts visibility gating', () => {
  it('lets an accepted friend see the author\'s FRIENDS-only posts', async () => {
    const prisma = makeMockPrisma({
      // Viewer is friends with the profile author 'author-1'.
      userRelation: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
      friendRequest: {
        findMany: jest.fn().mockResolvedValue([{ senderId: 'viewer-1', receiverId: 'author-1' }]),
      },
      participant: { findMany: jest.fn().mockResolvedValue([]) },
      communityMember: {
        findMany: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]),
      },
    });
    const service = new PostFeedService(prisma);
    await service.getUserPosts('author-1', 'viewer-1');

    const where = prisma.post.findMany.mock.calls[0][0].where;
    expect(where.authorId).toBe('author-1');
    // No bare PUBLIC-only visibility that would hide the friend's FRIENDS posts.
    expect(where.visibility).toBeUndefined();
    const orClauses = where.AND[0].OR;
    expect(orClauses).toContainEqual({ visibility: 'FRIENDS', authorId: { in: ['author-1'] } });
  });

  it('restricts an anonymous viewer to PUBLIC posts only', async () => {
    const prisma = makeMockPrisma();
    const service = new PostFeedService(prisma);
    await service.getUserPosts('author-1', undefined);

    const where = prisma.post.findMany.mock.calls[0][0].where;
    expect(where.visibility).toBe('PUBLIC');
  });

  it('shows the author every one of their own posts (no visibility filter)', async () => {
    const prisma = makeMockPrisma();
    const service = new PostFeedService(prisma);
    await service.getUserPosts('author-1', 'author-1');

    const where = prisma.post.findMany.mock.calls[0][0].where;
    expect(where.visibility).toBeUndefined();
    expect(where.AND).toBeUndefined();
  });
});

/**
 * **LE BLOCAGE FERME LE CONTENU, ET IL EST BRANCHÉ** (#7184).
 *
 * `postVisibilityBlocking.test.ts` prouve que la RÈGLE est juste ;
 * il ne prouve pas qu'elle est APPELÉE. La distance entre les deux est ce que
 * ce dépôt a payé cinq fois cette semaine — un mécanisme écrit, testé, et que
 * personne n'invoque. Ces témoins-ci partent donc du SERVICE et lisent le
 * `where` réellement soumis à Prisma.
 *
 * L'épreuve n'est pas leur vert mais leur MUTATION : retirer le quatrième
 * argument de `buildPostVisibilityOrFilter` dans `buildVisibilityFilter` doit
 * les faire tomber.
 */
describe('PostFeedService — aucun contenu ne traverse un blocage (#7184)', () => {
  const avecBlocage = () => {
    const prisma = makeMockPrisma();
    prisma.communityMember.findMany.mockResolvedValue([]);
    // « m'a bloqué » : u-bloquant ; « j'ai bloqué » : u-bloque.
    prisma.user.findMany.mockResolvedValue([{ id: 'u-bloquant' }]);
    prisma.user.findUnique.mockResolvedValue({ blockedUserIds: ['u-bloque'] });
    return prisma;
  };

  const exclusionDe = (prisma: any): unknown => {
    const where = prisma.post.findMany.mock.calls[0][0].where;
    return where.AND[0].AND?.[1];
  };

  it('getStories écarte les DEUX directions du blocage', async () => {
    const prisma = avecBlocage();

    await new PostFeedService(prisma).getStories('viewer-1');

    const exclusion = exclusionDe(prisma) as { authorId?: { notIn?: string[] } } | undefined;
    expect(exclusion?.authorId?.notIn).toEqual(expect.arrayContaining(['u-bloquant', 'u-bloque']));
  });

  it('getStatuses aussi — le mood d’un bloquant ne se pose sur aucun avatar', async () => {
    const prisma = avecBlocage();

    await new PostFeedService(prisma).getStatuses('viewer-1');

    const exclusion = exclusionDe(prisma) as { authorId?: { notIn?: string[] } } | undefined;
    expect(exclusion?.authorId?.notIn).toEqual(expect.arrayContaining(['u-bloquant', 'u-bloque']));
  });

  /**
   * LE CONTRE-TÉMOIN DE FORME : sans blocage, le `where` ne gagne AUCUN niveau
   * d'imbrication. Sans lui, on pourrait « corriger » en enveloppant toutes les
   * requêtes du fil dans un `AND` inutile, pour tous les lecteurs du service.
   */
  it('sans blocage, la forme du `where` ne bouge pas', async () => {
    const prisma = makeMockPrisma();
    prisma.communityMember.findMany.mockResolvedValue([]);

    await new PostFeedService(prisma).getStories('viewer-1');

    const where = prisma.post.findMany.mock.calls[0][0].where;
    expect(where.AND[0].OR).toBeDefined();
    expect(where.AND[0].AND).toBeUndefined();
  });
});

/**
 * **LE SENS DE LA GARDE DÉCIDE DU SENS DE LA PANNE** (#7184).
 *
 * `user.findUnique` sert DEUX choses depuis ce lot : les langues du lecteur
 * (auxiliaire — son absence dégrade un classement, et le fil s'affiche quand
 * même) et le blocage (une GARDE). Une garde qui se traverse en silence quand
 * sa lecture échoue est fail-OPEN : elle servirait le contenu d'un bloquant au
 * moment précis où elle ne peut plus le reconnaître.
 *
 * Le témoin jumeau — celui du best-effort, dans `PostFeedService.test.ts` —
 * mesure l'autre moitié : les auxiliaires tombent, le fil tient.
 */
describe('PostFeedService — la panne de la lecture de BLOCAGE ferme le fil', () => {
  it('ne sert rien plutôt que de servir sans garde', async () => {
    const prisma = makeMockPrisma();
    prisma.communityMember.findMany.mockResolvedValue([]);
    prisma.user.findUnique.mockRejectedValue(new Error('db down'));

    await expect(new PostFeedService(prisma).getStories('viewer-1')).rejects.toThrow('db down');
  });
});
