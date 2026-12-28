/**
 * #20216 — traduire ou liker le commentaire d'un auteur qu'un blocage sépare de
 * l'appelant répond comme un commentaire ABSENT (`404 COMMENT_NOT_FOUND`), dans
 * les deux sens du blocage.
 *
 * **#20721 y ajoute le SECOND auteur du fil : celui du POST.** « On ne réagit
 * que sur ce qu'on peut voir » (porteur, 2026-12-03). Liker le commentaire d'un
 * tiers sur la publication d'un auteur qui vous a bloqué restait ouvert : la
 * LECTURE du fil passe par `canUserConsumeThread`, fermée depuis #20717, mais
 * le LIKE passe par `canUserInteractWithThread`, qui ne lit aucun blocage.
 *
 * **Et le RETRAIT reste permis, par décision écrite** — le geste ne sert rien du
 * commentaire et défait ce que le lecteur avait posé avant le blocage. C'est
 * cette asymétrie, et elle seule, qui explique où la règle vit : dans la loi des
 * auteurs du fil, pas dans le verdict d'interaction que les deux chemins de
 * retrait appellent aussi. Un témoin la garde ci-dessous, sinon le prochain lot
 * « uniformisera » la porte et enfermera une réaction qu'on ne peut plus
 * défaire. La liste REST tait ce commentaire depuis #20205 :
 * un identifiant gardé d'avant le blocage ne doit pas rouvrir une action dessus
 * (la traduction, elle, rend du texte). Le vrai module d'ACL est chargé ; seul
 * le blocage est doublé, et une lecture qui échoue ferme.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

const mockLikeComment = jest.fn<any>();
const mockUnlikeComment = jest.fn<any>();
const mockGetReplies = jest.fn<any>();
const mockTranslateCommentOnDemand = jest.fn<any>().mockResolvedValue(undefined);

jest.mock('../../../../services/PostCommentService', () => ({
  PostCommentService: jest.fn().mockImplementation(() => ({
    likeComment: (...a: unknown[]) => mockLikeComment(...a),
    unlikeComment: (...a: unknown[]) => mockUnlikeComment(...a),
    getReplies: (...a: unknown[]) => mockGetReplies(...a),
  })),
}));

jest.mock('../../../../services/posts/PostTranslationService', () => ({
  PostTranslationService: { shared: { translateCommentOnDemand: (...a: unknown[]) => mockTranslateCommentOnDemand(...a) } },
}));

jest.mock('../../../../services/posts/PostAudioService', () => ({
  PostAudioService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../../middleware/rate-limiter', () => ({
  ...(jest.requireActual('../../../../middleware/rate-limiter') as object),
  createPostRouteRateLimitConfig: jest.fn().mockReturnValue({}),
}));

jest.mock('../../../../routes/posts/socialRateLimit', () => ({
  ...(jest.requireActual('../../../../routes/posts/socialRateLimit') as object),
  createSocialTranslateRateLimitConfig: jest.fn().mockReturnValue(false),
}));

import { registerCommentRoutes } from '../../../../routes/posts/comments';

const LECTEUR = '507f1f77bcf86cd799420216';
const COMMENTATEUR = '507f1f77bcf86cd799420217';
const AUTEUR_POST = '507f1f77bcf86cd799420218';
const POST_ID = '507f1f77bcf86cd799420219';
const COMMENT_ID = '507f1f77bcf86cd79942021a';

/**
 * Posé PAR SUJET et PAR SENS : c'est ce qui rend ces témoins capables de
 * distinguer « la porte garde l'auteur du commentaire » de « la porte garde les
 * deux auteurs ». Un vecteur qui bloquerait les deux à la fois passerait au vert
 * sous un correctif qui n'en garde qu'un.
 */
type Blocage =
  | 'aucun'
  | 'le-lecteur-a-bloque'
  | 'le-commentateur-a-bloque'
  | 'le-lecteur-a-bloque-l-auteur-du-post'
  | 'l-auteur-du-post-a-bloque'
  | 'panne';

const PAIRES: Readonly<Record<Exclude<Blocage, 'aucun' | 'panne'>, readonly [string, string]>> = {
  'le-lecteur-a-bloque': [LECTEUR, COMMENTATEUR],
  'le-commentateur-a-bloque': [COMMENTATEUR, LECTEUR],
  'le-lecteur-a-bloque-l-auteur-du-post': [LECTEUR, AUTEUR_POST],
  'l-auteur-du-post-a-bloque': [AUTEUR_POST, LECTEUR],
};

const bloque = (blocage: Blocage, qui: string, cible: string) => {
  const paire = PAIRES[blocage as Exclude<Blocage, 'aucun' | 'panne'>];
  return paire !== undefined && paire[0] === qui && paire[1] === cible;
};

async function monter(blocage: Blocage, rienARetirer = false): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const acl = { authorId: AUTEUR_POST, visibility: 'PUBLIC', visibilityUserIds: [] };
  const prisma = {
    postComment: {
      findFirst: jest.fn(async () => ({ postId: POST_ID, authorId: COMMENTATEUR, post: acl })),
      findUnique: jest.fn(async () => ({ content: 'bonjour' })),
    },
    post: { findFirst: jest.fn(async () => acl), findUnique: jest.fn(async () => null) },
    user: {
      findFirst: jest.fn(async (args: any) => {
        if (blocage === 'panne') throw new Error('mongo indisponible');
        const [a, b] = args?.where?.OR ?? [];
        const separes = [a, b].some((c: any) => c && bloque(blocage, c.id, c.blockedUserIds?.has));
        return separes ? { id: 'x' } : null;
      }),
      findUnique: jest.fn(async () => ({ blockedUserIds: [] })),
      findMany: jest.fn(async () => []),
    },
    friendRequest: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []) },
    userRelation: { findUnique: jest.fn(async () => null), findMany: jest.fn(async () => []) },
    /**
     * LA RÉACTION PROPRE DU LECTEUR — ce que « retirer SON like » veut dire
     * (#21495), et la colonne que le régime `interact-undo` d'
     * `admitCommentThread` INTERROGE (`hasOwnReaction`).
     *
     * Elle suit `rienARetirer`, parce que « retirer un like JAMAIS POSÉ » EST
     * « ce lecteur n'a pas de ligne de réaction ». Un double qui en rend une
     * dans tous les cas décrit un monde où la porte doit admettre : les cinq
     * témoins de refus répondaient alors 200, non parce que la garde avait
     * disparu mais parce que le harnais ne modélisait pas ce qu'elle lit.
     */
    commentReaction: { findFirst: jest.fn(async () => (rienARetirer ? null : { id: 'reaction-du-lecteur' })) },
  } as any;
  app.decorate('prisma', prisma);
  /**
   * `type: 'user'` et non `'registered'` : c'est ce que pose le middleware réel
   * (`middleware/auth.ts`), et `GET …/replies` lit `authContext.type` pour
   * dériver son `currentUserId` là où les autres routes lisent
   * `authContext.registeredUser.id`. Un double qui dit `'registered'` fait de ce
   * lecteur un ANONYME aux yeux de cette seule route, donc un verdict `PUBLIC`
   * — et le témoin, vert ou rouge, aurait porté sur un autre monde que la
   * production.
   */
  const auth = async (req: FastifyRequest) => {
    (req as any).authContext = {
      isAuthenticated: true,
      type: 'user',
      isAnonymous: false,
      userId: LECTEUR,
      registeredUser: { id: LECTEUR, role: 'USER' },
    };
  };
  registerCommentRoutes(app, prisma, auth);
  await app.ready();
  return app;
}

const traduire = (app: FastifyInstance) =>
  app.inject({ method: 'POST', url: `/posts/${POST_ID}/comments/${COMMENT_ID}/translate`, payload: { targetLanguage: 'en' } });
const liker = (app: FastifyInstance) =>
  app.inject({ method: 'POST', url: `/posts/${POST_ID}/comments/${COMMENT_ID}/like`, payload: {} });
const retirerSonLike = (app: FastifyInstance) =>
  app.inject({ method: 'DELETE', url: `/posts/${POST_ID}/comments/${COMMENT_ID}/like`, payload: {} });
const lireLesReponses = (app: FastifyInstance) =>
  app.inject({ method: 'GET', url: `/posts/${POST_ID}/comments/${COMMENT_ID}/replies` });

describe('#20216 — traduire ou liker le commentaire d’un auteur séparé répond 404', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
    mockLikeComment.mockReset();
    mockUnlikeComment.mockReset();
    mockGetReplies.mockReset();
    mockTranslateCommentOnDemand.mockClear();
  });

  it.each<Blocage>(['le-lecteur-a-bloque', 'le-commentateur-a-bloque', 'le-lecteur-a-bloque-l-auteur-du-post', 'l-auteur-du-post-a-bloque', 'panne'])('traduire : %s ⇒ 404 COMMENT_NOT_FOUND, rien d’enfilé', async (blocage) => {
    app = await monter(blocage);
    const res = await traduire(app);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ success: false, code: 'COMMENT_NOT_FOUND' });
    expect(mockTranslateCommentOnDemand).not.toHaveBeenCalled();
  });

  it.each<Blocage>(['le-lecteur-a-bloque', 'le-commentateur-a-bloque', 'le-lecteur-a-bloque-l-auteur-du-post', 'l-auteur-du-post-a-bloque', 'panne'])('liker : %s ⇒ 404 COMMENT_NOT_FOUND, rien d’écrit', async (blocage) => {
    app = await monter(blocage);
    const res = await liker(app);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ success: false, code: 'COMMENT_NOT_FOUND' });
    expect(mockLikeComment).not.toHaveBeenCalled();
  });

  /**
   * **#21498 — LE TROISIÈME CHEMIN DE LECTURE D'UN COMMENTAIRE.**
   *
   * Le commit de #20721 écrit que la loi des auteurs du fil vit là « que seuls
   * les chemins d'AJOUT et de LECTURE interrogent ». Il y a TROIS chemins de
   * lecture — traduire, synchroniser le roster, et LISTER LES RÉPONSES — et le
   * troisième ne gardait que `canUserConsumeThread`.
   *
   * Ce que cela servait : les réponses des TIERS au commentaire caché (le
   * filtre `withoutSeparatedAuthors` n'écarte que les lignes de son auteur), et
   * la confirmation d'existence du parent. L'oracle d'#21496, mais avec du
   * CONTENU.
   *
   * > Une énumération de chemins porte DEUX affirmations : « ces chemins
   * > appliquent la règle » (vérifiable) et « ce sont les chemins où elle
   * > s'applique » (presque jamais vérifiée). La phrase du commit était la
   * > seconde, et elle était fausse.
   */
  it.each<Blocage>(['le-lecteur-a-bloque', 'le-commentateur-a-bloque', 'le-lecteur-a-bloque-l-auteur-du-post', 'l-auteur-du-post-a-bloque', 'panne'])(
    'lister les réponses : %s ⇒ 404 COMMENT_NOT_FOUND, rien de lu',
    async (blocage) => {
      app = await monter(blocage);
      const res = await lireLesReponses(app);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ success: false, code: 'COMMENT_NOT_FOUND' });
      expect(mockGetReplies).not.toHaveBeenCalled();
    },
  );

  it('sans blocage, les réponses sont servies — contrôle positif', async () => {
    mockGetReplies.mockResolvedValue({ items: [], hasMore: false, nextCursor: null });
    app = await monter('aucun');
    const res = await lireLesReponses(app);
    expect(res.statusCode).toBe(200);
    expect(mockGetReplies).toHaveBeenCalled();
  });

  it('sans blocage, traduire est accepté et enfilé', async () => {
    app = await monter('aucun');
    const res = await traduire(app);
    expect(res.statusCode).toBe(200);
    expect(mockTranslateCommentOnDemand).toHaveBeenCalledWith(COMMENT_ID, 'en', expect.anything());
  });

  /**
   * **#21495 — L'EXEMPTION DU RETRAIT N'EST PAS UNE EXEMPTION D'ORACLE.**
   *
   * `unlikeComment` ne rend `null` que pour un commentaire ABSENT. Commentaire
   * présent + acteur sans aucune réaction ⇒ un objet TRUTHY portant `likeCount`
   * et `reactionSummary`, que la route servait — à un lecteur à qui la liste
   * TAIT ce commentaire depuis #20205. Et elle DIFFUSAIT en prime un
   * `comment:unliked` qui le NOMME, là où son jumeau au niveau POST écrit
   * « Rien retiré ⇒ rien annoncé. Un `unreacted` décrit une TRANSITION ».
   *
   * La garde se pose sur la seule branche où il n'y a RIEN à enfermer : la
   * décision du porteur — « retirer SA réaction reste permis » — ne dit pas
   * « répondre à qui n'a rien posé reste permis ». Les témoins des deux régimes
   * sont côte à côte, parce que c'est leur ÉCART qui porte la règle.
   */
  it.each<Blocage>(['le-lecteur-a-bloque', 'le-commentateur-a-bloque', 'le-lecteur-a-bloque-l-auteur-du-post', 'l-auteur-du-post-a-bloque', 'panne'])(
    'retirer un like JAMAIS POSÉ : %s ⇒ 404, aucun agrégat servi',
    async (blocage) => {
      mockUnlikeComment.mockResolvedValue({ likeCount: 7, reactionSummary: { '❤️': 5, '😂': 2 }, authorId: COMMENTATEUR, removedEmoji: null });
      app = await monter(blocage, true);
      const res = await retirerSonLike(app);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ success: false, code: 'COMMENT_NOT_FOUND' });
      expect(res.payload).not.toContain('reactionSummary');
    },
  );

  it('sans blocage, retirer un like jamais posé reste un succès idempotent', async () => {
    mockUnlikeComment.mockResolvedValue({ likeCount: 7, reactionSummary: { '❤️': 5 }, authorId: COMMENTATEUR, removedEmoji: null });
    app = await monter('aucun', true);
    const res = await retirerSonLike(app);
    expect(res.statusCode).toBe(200);
  });

  /**
   * **LE RETRAIT RESTE PERMIS, DANS LES QUATRE CONFIGURATIONS DE BLOCAGE.**
   *
   * Témoin de NON-RÉGRESSION de la décision, pas du correctif : il est vert
   * avant comme après #20721. Il tombe si quelqu'un déplace la séparation dans
   * `canUserInteractWithPost` ou `canUserInteractWithThread` — ce qui est
   * précisément la simplification qu'il faut empêcher, parce qu'elle
   * enfermerait une réaction posée avant le blocage.
   */
  it.each<Blocage>(['le-lecteur-a-bloque', 'le-commentateur-a-bloque', 'le-lecteur-a-bloque-l-auteur-du-post', 'l-auteur-du-post-a-bloque'])(
    'retirer SON like : %s ⇒ reste permis',
    async (blocage) => {
      mockUnlikeComment.mockResolvedValue({ likeCount: 0, reactionSummary: {}, authorId: COMMENTATEUR, removedEmoji: '❤️' });
      app = await monter(blocage);
      const res = await retirerSonLike(app);
      expect(res.statusCode).toBe(200);
      expect(mockUnlikeComment).toHaveBeenCalledWith(COMMENT_ID, LECTEUR, undefined);
    },
  );

  it('sans blocage, liker écrit la réaction', async () => {
    mockLikeComment.mockResolvedValue({ likeCount: 1, reactionSummary: { '❤️': 1 }, authorId: COMMENTATEUR, isNewReaction: true });
    app = await monter('aucun');
    const res = await liker(app);
    expect(res.statusCode).toBe(200);
    expect(mockLikeComment).toHaveBeenCalledWith(COMMENT_ID, LECTEUR, '❤️');
  });
});
