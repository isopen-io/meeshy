/**
 * #21166 — la fiche d'une publication dit au LECTEUR s'il l'a déjà VUE.
 *
 * La carte d'une publication dans une conversation (#21165) allume l'œil de son
 * compteur de vues quand le lecteur a vu la publication, comme elle allume le
 * cœur (`isLikedByMe`) et le favori (`isBookmarkedByMe`) — deux états que
 * `getPostById` sert déjà. `isViewedByMe` se lit sur la ligne `PostView` du
 * LECTEUR (celle que `POST /posts/:postId/view` écrit), jamais celle d'un autre.
 *
 * Le double Prisma HONORE le `where` qu'on lui passe : il ne rend une vue que
 * pour la paire (publication, lecteur) qu'il porte — un double qui rendrait une
 * ligne quel que soit le filtre attesterait l'état d'un autre lecteur.
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../../helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
}));

jest.mock('../../../../services/posts/communityVisibility', () => ({
  getCommunityCoMemberIds: jest.fn<any>().mockResolvedValue([]),
  getReadableCommunityIds: jest.fn<any>().mockResolvedValue([]),
}));

jest.mock('../../../../services/ZmqSingleton', () => ({
  ZMQSingleton: { getInstanceSync: jest.fn<any>().mockReturnValue(null) },
}));

import { postViewerStateSchema } from '@meeshy/shared/types/post-viewer-state';
import { PostService } from '../../../../services/PostService';

const LECTEUR = '507f1f77bcf86cd799439011';
const AUTRE = '507f1f77bcf86cd799439033';
const POST_ID = '65a1b2c3d4e5f60718293a4b';

const publication = () => ({
  id: POST_ID,
  authorId: '507f1f77bcf86cd799439022',
  type: 'POST',
  visibility: 'PUBLIC',
  isQuote: false,
  repostOfId: null,
  originalRepostOfId: null,
  repostOf: null,
  expiresAt: null,
  postMentions: [],
});

type View = { readonly postId: string; readonly userId: string };

function makePrisma(params: { readonly views?: readonly View[]; readonly visible?: boolean; readonly viewReadFails?: boolean }) {
  const views = params.views ?? [];
  // La lecture groupée (`findMany … { in: [...] }`, #7408) honore le `where` :
  // une vue n'est rendue que pour la paire (publication, lecteur) demandée.
  const postViewFindMany = jest.fn<any>().mockImplementation(
    async (args: { where: { userId: string; postId: { in: readonly string[] } } }) => {
      if (params.viewReadFails) throw new Error('mongo secondary unavailable');
      return views
        .filter((view) => view.userId === args.where.userId && args.where.postId.in.includes(view.postId))
        .map((view) => ({ postId: view.postId }));
    },
  );
  const prisma = {
    user: withBlockRawRead({
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue({ blockedUserIds: [] }),
    }),
    post: {
      findFirst: jest.fn<any>().mockResolvedValue(params.visible === false ? null : publication()),
      count: jest.fn<any>().mockResolvedValue(0),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    postReaction: { findMany: jest.fn<any>().mockResolvedValue([]) },
    postBookmark: { findFirst: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    postView: { findMany: postViewFindMany },
    friendRequest: { findMany: jest.fn<any>().mockResolvedValue([]) },
    communityMember: { findMany: jest.fn<any>().mockResolvedValue([]) },
    postMention: { findUnique: jest.fn<any>().mockResolvedValue(null), updateMany: jest.fn<any>() },
  };
  return { prisma, postViewFindMany };
}

describe('PostService.getPostById — « je l’ai vue » (#21166)', () => {
  it('sert isViewedByMe: true quand le LECTEUR a une vue enregistrée', async () => {
    const { prisma } = makePrisma({ views: [{ postId: POST_ID, userId: LECTEUR }] });
    const post = await new PostService(prisma as never).getPostById(POST_ID, LECTEUR);

    expect(post).toMatchObject({ isViewedByMe: true });
    expect(postViewerStateSchema.parse(post).isViewedByMe).toBe(true);
  });

  it('sert isViewedByMe: false quand seule la vue d’un AUTRE lecteur existe', async () => {
    const { prisma, postViewFindMany } = makePrisma({ views: [{ postId: POST_ID, userId: AUTRE }] });
    const post = await new PostService(prisma as never).getPostById(POST_ID, LECTEUR);

    expect(post).toMatchObject({ isViewedByMe: false });
    expect(postViewFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: LECTEUR, postId: { in: [POST_ID] } } }),
    );
  });

  it('sert les trois états d’une carte ensemble, au contrat partagé', async () => {
    const { prisma } = makePrisma({});
    const post = await new PostService(prisma as never).getPostById(POST_ID, LECTEUR);

    expect(postViewerStateSchema.parse(post)).toEqual({
      isLikedByMe: false,
      currentUserReactions: [],
      isBookmarkedByMe: false,
      isRepostedByMe: false,
      isViewedByMe: false,
    });
  });

  it('un lecteur SANS compte lit isViewedByMe: false, sans aucune lecture de vue', async () => {
    const { prisma, postViewFindMany } = makePrisma({ views: [{ postId: POST_ID, userId: LECTEUR }] });
    const post = await new PostService(prisma as never).getPostById(POST_ID, undefined);

    expect(post).toMatchObject({ isViewedByMe: false, isLikedByMe: false, isBookmarkedByMe: false });
    expect(postViewFindMany).not.toHaveBeenCalled();
  });

  it('une publication hors audience ne sert AUCUN état', async () => {
    const { prisma, postViewFindMany } = makePrisma({ visible: false, views: [{ postId: POST_ID, userId: LECTEUR }] });
    const post = await new PostService(prisma as never).getPostById(POST_ID, LECTEUR);

    expect(post).toBeNull();
    expect(postViewFindMany).not.toHaveBeenCalled();
  });

  it('une lecture de vue qui échoue n’emporte pas la fiche : la clé est ABSENTE (« inconnu »), jamais false', async () => {
    const { prisma } = makePrisma({ viewReadFails: true });
    const post = await new PostService(prisma as never).getPostById(POST_ID, LECTEUR);

    expect(post).not.toBeNull();
    expect(post).toMatchObject({ isLikedByMe: false, isBookmarkedByMe: false });
    expect(post as object).not.toHaveProperty('isViewedByMe');
  });
});
