/**
 * #24762 — ce que la lecture d'un fil sert dans `meta.mentionedUsers`.
 *
 * Seules les mentions ÉCRITES (`CommentMention`) se décrivent : elles ont passé
 * la loi de portée à l'écriture. Le texte brut d'un commentaire ne fait plus
 * foi — « @pseudo » d'un compte bloqué ou caché ne sert ni nom ni avatar.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
const mockReach = jest.fn(async (_prisma: unknown, _params: unknown) => new Set(['a']));
jest.mock('../postMentionReach', () => ({
  reachablePostMentions: (prisma: unknown, params: unknown) => mockReach(prisma, params),
}));

import { commentMentionReach, commentMentionScope } from '../commentMentionScope';

describe('commentMentionScope (#24762)', () => {
  it('ne retient que les pseudos des mentions écrites sur ces commentaires', async () => {
    const findMany = jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([
      { mentionedUser: { username: 'Ami' } },
      { mentionedUser: { username: 'Voisin' } },
    ]);

    const scope = await commentMentionScope({ commentMention: { findMany } } as never, ['c1', 'c2']);

    expect(scope).toEqual({ validated: ['Ami', 'Voisin'] });
    expect(findMany).toHaveBeenCalledWith({
      where: { commentId: { in: ['c1', 'c2'] } },
      select: { mentionedUser: { select: { username: true } } },
    });
  });

  it('aucun commentaire ⇒ aucune lecture, rien de servi', async () => {
    const findMany = jest.fn<(args: unknown) => Promise<unknown[]>>();

    const scope = await commentMentionScope({ commentMention: { findMany } } as never, []);

    expect(scope).toEqual({ validated: [] });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('une lecture en échec ne sert rien plutôt que le texte brut', async () => {
    const findMany = jest.fn<(args: unknown) => Promise<unknown[]>>().mockRejectedValue(new Error('mongo down'));

    const scope = await commentMentionScope({ commentMention: { findMany } } as never, ['c1']);

    expect(scope).toEqual({ validated: [] });
  });
});

describe('commentMentionReach (#24762)', () => {
  it('interroge la loi des posts pour l’auteur du COMMENTAIRE, sous le post où il est rangé', async () => {
    const prisma = { marker: 'prisma' };

    const reach = commentMentionReach(prisma as never, { postId: 'post-1', authorId: 'commenter-1' });
    const admitted = await reach(['a', 'b']);

    expect(mockReach).toHaveBeenCalledWith(prisma, { postId: 'post-1', authorId: 'commenter-1', candidateIds: ['a', 'b'] });
    expect([...admitted]).toEqual(['a']);
  });
});
