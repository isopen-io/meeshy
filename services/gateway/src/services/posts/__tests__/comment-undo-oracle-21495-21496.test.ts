/**
 * #21495, #21496 — DÉFAIRE CE QU'ON N'A JAMAIS POSÉ N'EST PAS « DÉFAIRE ».
 *
 * La décision du porteur du 2026-12-03 garde PERMIS le retrait d'une réaction
 * sur le fil d'un auteur qui vous a bloqué : « le geste ne sert rien du
 * commentaire et défait ce que le lecteur avait posé avant le blocage ».
 *
 * **Cette description n'est vraie que lorsqu'il y a quelque chose à défaire.**
 * Quand il n'y a RIEN à retirer, le chemin sert l'agrégat du commentaire
 * (`likeCount`, carte emoji → compte), DIFFUSE un événement social qui nomme le
 * lecteur, et ÉCRIT (`syncCommentLikeCounters`) — pour un commentaire que la
 * liste tait (#20205). Côté socket, ses deux accusés distinguaient « rien à
 * retirer » (`success: true`) d'« introuvable » (`success: false`) : **un bit
 * d'existence par requête**, c'est-à-dire la surveillance d'un identifiant
 * détenu d'avant le blocage.
 *
 * Le régime `interact-undo` de la porte porte donc la nuance que la décision
 * suppose : **séparé, on ne passe que si on a réellement quelque chose à
 * défaire.** La décision est préservée mot pour mot ; ce qui disparaît est le
 * geste qui ne défait rien.
 *
 * **Témoin de RANG** : le vecteur porte un blocage. Sans blocage, les deux
 * branches rendent le même verdict et aucun témoin ne peut tomber.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { PostVisibility } from '@meeshy/shared/prisma/client';
import { admitCommentThread } from '../commentThreadGate';

const POST_AUTHOR = 'post-author-1';
const COMMENT_AUTHOR = 'comment-author-1';
const READER = 'reader-1';
const COMMENT_ID = '507f1f77bcf86cd799439011';
const POST_ID = '507f1f77bcf86cd799439022';

const POST = {
  id: POST_ID,
  authorId: POST_AUTHOR,
  visibility: PostVisibility.PUBLIC,
  visibilityUserIds: [] as string[],
  expiresAt: null,
  communityId: null,
  isQuote: false,
  repostOfId: null,
  originalRepostOfId: null,
  snapshotAuthorId: null,
};

/** Répond PAR SUJET sur `where.OR` : un double à valeur fixe ne distingue pas les auteurs. */
const makePrisma = (opts: { blockedBy?: readonly string[]; ownReaction?: boolean } = {}) => {
  const by = new Set(opts.blockedBy ?? []);
  const reaction = jest.fn<any>().mockResolvedValue(opts.ownReaction ? { id: 'r1' } : null);
  return {
    prisma: {
      user: {
        findFirst: jest.fn<any>(async ({ where }: any) => {
          const pair = where?.OR as ReadonlyArray<{ id: string }> | undefined;
          const other = pair?.find((c) => c.id !== READER);
          return other && by.has(other.id) ? { id: other.id } : null;
        }),
      },
      post: { findFirst: jest.fn<any>().mockResolvedValue(POST), findMany: jest.fn<any>().mockResolvedValue([]) },
      postComment: {
        findFirst: jest.fn<any>().mockResolvedValue({ postId: POST_ID, authorId: COMMENT_AUTHOR, post: POST }),
      },
      commentReaction: { findFirst: reaction },
      friendRequest: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'fr-1' }) },
      participant: { findFirst: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
      communityMember: { findFirst: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
      postMention: { findUnique: jest.fn<any>().mockResolvedValue(null) },
      userRelation: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    } as any,
    reaction,
  };
};

describe('#21495/#21496 — le régime « interact-undo » séparé exige qu’il y ait quelque chose à défaire', () => {
  it('séparé AVEC une réaction posée : le retrait passe — la décision du porteur est intacte', async () => {
    const { prisma } = makePrisma({ blockedBy: [COMMENT_AUTHOR], ownReaction: true });
    expect(await admitCommentThread(prisma, COMMENT_ID, READER, 'interact-undo')).not.toBeNull();
  });

  it('séparé SANS rien à défaire : refusé comme un commentaire absent', async () => {
    const { prisma } = makePrisma({ blockedBy: [COMMENT_AUTHOR], ownReaction: false });
    expect(await admitCommentThread(prisma, COMMENT_ID, READER, 'interact-undo')).toBeNull();
  });

  it('le blocage de l’auteur du POST ferme aussi ce régime', async () => {
    const { prisma } = makePrisma({ blockedBy: [POST_AUTHOR], ownReaction: false });
    expect(await admitCommentThread(prisma, COMMENT_ID, READER, 'interact-undo')).toBeNull();
  });

  it('NON séparé et rien à défaire : le retrait idempotent passe — aucune lecture de réaction dépensée', async () => {
    const { prisma, reaction } = makePrisma({ ownReaction: false });
    expect(await admitCommentThread(prisma, COMMENT_ID, READER, 'interact-undo')).not.toBeNull();
    expect(reaction).not.toHaveBeenCalled();
  });

  it('les régimes « read » et « interact » ne dépensent jamais cette lecture', async () => {
    for (const mode of ['read', 'interact'] as const) {
      const { prisma, reaction } = makePrisma({ ownReaction: true });
      await admitCommentThread(prisma, COMMENT_ID, READER, mode);
      expect(reaction).not.toHaveBeenCalled();
    }
  });
});
