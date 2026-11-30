/**
 * #21166 — les LISTES de publications (fil, réels, auteur, hashtag, recherche,
 * communauté, favoris) disent au LECTEUR s'il a déjà VU chaque publication,
 * comme la fiche détaillée.
 *
 * `withViewerPostState` est la seule fonction qui pose l'état du lecteur sur
 * une page : `isViewedByMe` y arrive par UNE lecture `PostView` groupée pour la
 * page, jamais une par publication.
 *
 * Le double Prisma HONORE le `where` : il ne rend que les vues du lecteur
 * demandé sur les publications demandées — un double qui rendrait toute ligne
 * attesterait la vue d'un autre lecteur.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
}));

import { postViewerStateSchema } from '@meeshy/shared/types/post-viewer-state';
import { withViewerPostState } from '../../../../services/posts/viewerPostState';

const LECTEUR = '507f1f77bcf86cd799439011';
const AUTRE = '507f1f77bcf86cd799439033';
const VUE = '65a1b2c3d4e5f60718293a01';
const PAS_VUE = '65a1b2c3d4e5f60718293a02';
const VUE_PAR_AUTRE = '65a1b2c3d4e5f60718293a03';

type View = { readonly postId: string; readonly userId: string };

const publication = (id: string) => ({
  id,
  authorId: '507f1f77bcf86cd799439022',
  isQuote: false,
  repostOfId: null,
  originalRepostOfId: null,
  repostOf: null,
});

function makePrisma(params: { readonly views?: readonly View[]; readonly viewReadFails?: boolean }) {
  const views = params.views ?? [];
  const postViewFindMany = jest.fn<any>().mockImplementation(
    async (args: { where: { postId: { in: string[] }; userId: string } }) => {
      if (params.viewReadFails) throw new Error('mongo secondary unavailable');
      return views
        .filter((view) => args.where.postId.in.includes(view.postId) && view.userId === args.where.userId)
        .map((view) => ({ postId: view.postId }));
    },
  );
  const prisma = {
    postReaction: { findMany: jest.fn<any>().mockResolvedValue([]) },
    postBookmark: { findMany: jest.fn<any>().mockResolvedValue([]) },
    post: { findMany: jest.fn<any>().mockResolvedValue([]) },
    postView: { findMany: postViewFindMany },
    postEngagementCredit: { findMany: jest.fn<any>().mockResolvedValue([]) },
    postAuthorReward: { findMany: jest.fn<any>().mockResolvedValue([]) },
  };
  return { prisma, postViewFindMany };
}

const page = () => [publication(VUE), publication(PAS_VUE), publication(VUE_PAR_AUTRE)];

describe('withViewerPostState — « je l’ai vue » sur une liste (#21166)', () => {
  it('sert isViewedByMe par publication, d’après les seules vues du LECTEUR', async () => {
    const { prisma } = makePrisma({
      views: [
        { postId: VUE, userId: LECTEUR },
        { postId: VUE_PAR_AUTRE, userId: AUTRE },
      ],
    });
    const servies = await withViewerPostState(prisma as never, LECTEUR, page());

    expect(servies.map((post) => [post.id, post.isViewedByMe])).toEqual([
      [VUE, true],
      [PAS_VUE, false],
      [VUE_PAR_AUTRE, false],
    ]);
    servies.forEach((post) => expect(postViewerStateSchema.parse(post).isViewedByMe).toBeDefined());
  });

  it('lit les vues de la page en UNE requête groupée, filtrée sur le lecteur', async () => {
    const { prisma, postViewFindMany } = makePrisma({});
    await withViewerPostState(prisma as never, LECTEUR, page());

    expect(postViewFindMany).toHaveBeenCalledTimes(1);
    expect(postViewFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: LECTEUR, postId: { in: [VUE, PAS_VUE, VUE_PAR_AUTRE] } } }),
    );
  });

  it('un lecteur SANS compte lit isViewedByMe: false, sans aucune lecture de vue', async () => {
    const { prisma, postViewFindMany } = makePrisma({ views: [{ postId: VUE, userId: LECTEUR }] });
    const servies = await withViewerPostState(prisma as never, undefined, page());

    expect(servies.every((post) => post.isViewedByMe === false)).toBe(true);
    expect(postViewFindMany).not.toHaveBeenCalled();
  });

  it('une page vide ne lit aucune vue', async () => {
    const { prisma, postViewFindMany } = makePrisma({});
    expect(await withViewerPostState(prisma as never, LECTEUR, [])).toEqual([]);
    expect(postViewFindMany).not.toHaveBeenCalled();
  });

  it('une lecture de vues qui échoue n’emporte pas la page : la clé est ABSENTE (« inconnu »), jamais false', async () => {
    const { prisma } = makePrisma({ viewReadFails: true });
    const servies = await withViewerPostState(prisma as never, LECTEUR, page());

    expect(servies).toHaveLength(3);
    servies.forEach((post) => {
      expect(post).toMatchObject({ isLikedByMe: false, isBookmarkedByMe: false });
      expect(post as object).not.toHaveProperty('isViewedByMe');
    });
  });
});
