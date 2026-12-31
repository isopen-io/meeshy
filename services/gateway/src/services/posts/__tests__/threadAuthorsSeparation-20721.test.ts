/**
 * #20721 — ON NE RÉAGIT QUE SUR CE QU'ON PEUT VOIR.
 *
 * Décision du porteur du 2026-12-03 : la règle « voir ⊇ interagir » du
 * 2026-07-08 reste celle du dépôt, elle ne s'inverse pas. Sur le fil d'un
 * auteur qui vous a bloqué, la lecture est fermée (#20717) **et** la réaction à
 * un commentaire l'est aussi.
 *
 * ─── POURQUOI LA RÈGLE VIT ICI, ET PAS DANS LE VERDICT D'INTERACTION ─────
 *
 * Mesuré en énumérant les appelants de `canUserInteractWithThread` : il y en a
 * QUATRE, et deux sont les chemins de RETRAIT d'une réaction
 * (`CommentReactionHandler` `comment:reaction-remove`, `DELETE …/like`). Le
 * porteur garde le retrait PERMIS — « le geste ne sert rien du commentaire et
 * défait ce que le lecteur avait posé avant le blocage ». Poser la séparation
 * dans le verdict d'interaction fermerait donc aussi le retrait, c'est-à-dire
 * enfermerait une réaction qu'on ne peut plus défaire.
 *
 * Elle vit donc dans la loi des AUTEURS DU FIL, que seuls les chemins d'AJOUT
 * et de LECTURE interrogent. C'est une contrainte trouvée par l'énumération,
 * pas un choix de style : les deux emplacements rendent le même verdict sur le
 * cas nominal et divergent exactement sur le retrait.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { PostVisibility } from '@meeshy/shared/prisma/client';
import { threadContentAuthorsSeparatedFrom } from '../separatedCommentAuthors';

const POST_AUTHOR = 'post-author-1';
const COMMENT_AUTHOR = 'comment-author-1';
const READER = 'reader-1';

const makeThread = () => ({
  postId: '507f1f77bcf86cd799439011',
  authorId: COMMENT_AUTHOR,
  post: {
    id: '507f1f77bcf86cd799439011',
    authorId: POST_AUTHOR,
    visibility: PostVisibility.PUBLIC,
    visibilityUserIds: [] as string[],
    expiresAt: null,
    communityId: null,
  },
});

/** Répond sur la clause `where.OR` : un double à valeur fixe ne distingue pas les SUJETS. */
const makePrisma = (blockedBy: readonly string[] = [], blocking: readonly string[] = []) => {
  const by = new Set(blockedBy);
  const mine = new Set(blocking);
  return {
    user: {
      findFirst: jest.fn<any>(async ({ where }: any) => {
        const pair = where.OR as ReadonlyArray<{ id: string; blockedUserIds: { has: string } }>;
        const other = pair.find((c) => c.id !== READER);
        if (other && by.has(other.id)) return { id: other.id };
        const self = pair.find((c) => c.id === READER);
        if (self && mine.has(self.blockedUserIds.has)) return { id: READER };
        return null;
      }),
    },
  };
};

describe('#20721 — la loi des auteurs d’un fil lit les DEUX auteurs', () => {
  it('sépare quand l’auteur du COMMENTAIRE a bloqué le lecteur', async () => {
    const prisma = makePrisma([COMMENT_AUTHOR]);
    expect(await threadContentAuthorsSeparatedFrom(prisma as any, makeThread(), READER)).toBe(true);
  });

  /** Le cas de #20721 : c'est l'auteur du POST qui bloque, et il passait. */
  it('sépare quand l’auteur du POST a bloqué le lecteur', async () => {
    const prisma = makePrisma([POST_AUTHOR]);
    expect(await threadContentAuthorsSeparatedFrom(prisma as any, makeThread(), READER)).toBe(true);
  });

  it('sépare dans l’autre sens — le lecteur a bloqué l’auteur du POST', async () => {
    const prisma = makePrisma([], [POST_AUTHOR]);
    expect(await threadContentAuthorsSeparatedFrom(prisma as any, makeThread(), READER)).toBe(true);
  });

  it('ne sépare pas quand aucun des deux auteurs n’est en cause', async () => {
    const prisma = makePrisma();
    expect(await threadContentAuthorsSeparatedFrom(prisma as any, makeThread(), READER)).toBe(false);
  });

  it('est FERMÉE sur l’échec de lecture', async () => {
    const prisma = makePrisma();
    prisma.user.findFirst.mockRejectedValue(new Error('mongo down'));
    expect(await threadContentAuthorsSeparatedFrom(prisma as any, makeThread(), READER)).toBe(true);
  });

  /**
   * Un fil dont les deux auteurs sont la MÊME personne ne coûte qu'une lecture :
   * `isBlockedWithAny` dédoublonne. Le témoin le mesure, parce que c'est le cas
   * le plus fréquent d'un fil (l'auteur commente son propre post) et que la
   * règle ne doit pas y doubler le coût.
   */
  it('ne lit qu’UNE fois quand l’auteur du post commente son propre post', async () => {
    const prisma = makePrisma();
    const thread = makeThread();
    const sameAuthor = { ...thread, authorId: POST_AUTHOR };
    expect(await threadContentAuthorsSeparatedFrom(prisma as any, sameAuthor, READER)).toBe(false);
    expect(prisma.user.findFirst).toHaveBeenCalledTimes(1);
  });

  /** Le lecteur n'est jamais séparé de lui-même, et ce cas ne lit rien. */
  it('ne lit RIEN quand le lecteur est l’auteur des deux', async () => {
    const prisma = makePrisma();
    const own = { ...makeThread(), authorId: READER, post: { ...makeThread().post, authorId: READER } };
    expect(await threadContentAuthorsSeparatedFrom(prisma as any, own, READER)).toBe(false);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });
});

/**
 * #14279 — le fil d’une copie détachée de copie porte le contenu d’un auteur
 * qui n’apparaît que dans `snapshotAuthorIds` : la porte du fil doit l’interroger,
 * pas seulement le scalaire.
 */
describe('#14279 — le fil lit la liste des auteurs portés', () => {
  const CARRIED = 'carried-author-1';
  const POST_ID = '507f1f77bcf86cd799439011';

  const prismaWithPost = (blockedBy: readonly string[]) => {
    const by = new Set(blockedBy);
    return {
      post: {
        findFirst: jest.fn<any>(async () => ({
          id: POST_ID, authorId: POST_AUTHOR, repostOfId: null, originalRepostOfId: null, snapshotAuthorIds: [CARRIED],
        })),
        findMany: jest.fn<any>(async () => []),
      },
      user: {
        findFirst: jest.fn<any>(async ({ where }: any) => {
          const pair = where.OR as ReadonlyArray<{ id: string; blockedUserIds: { has: string } }>;
          const hit = pair.find((c) => c.id !== READER && by.has(c.id)) ?? pair.find((c) => c.id === READER && by.has(c.blockedUserIds.has));
          return hit ? { id: hit.id } : null;
        }),
      },
    };
  };

  it('sépare quand l’auteur porté dans la LISTE a bloqué le lecteur', async () => {
    const thread = { postId: POST_ID, authorId: COMMENT_AUTHOR, post: { id: POST_ID, authorId: POST_AUTHOR, snapshotAuthorIds: [CARRIED] } };
    expect(await threadContentAuthorsSeparatedFrom(prismaWithPost([CARRIED]) as any, thread as any, READER)).toBe(true);
  });

  it('ne sépare pas quand la liste ne porte personne de bloqué', async () => {
    const thread = { postId: POST_ID, authorId: COMMENT_AUTHOR, post: { id: POST_ID, authorId: POST_AUTHOR, snapshotAuthorIds: [CARRIED] } };
    expect(await threadContentAuthorsSeparatedFrom(prismaWithPost([]) as any, thread as any, READER)).toBe(false);
  });
});
