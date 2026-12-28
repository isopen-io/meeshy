/**
 * PostCommentService.deleteComment — le fil retiré, son décompte, ses
 * notifications, et ce que le retrait rend à son appelant.
 *
 * Extrait de `PostCommentService.test.ts` (budget de taille des suites, #4531).
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach } from '@jest/globals';
import { PostCommentService } from '../../../services/PostCommentService';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

// ---------------------------------------------------------------------------
// deleteComment — cascade & commentCount invariant
//
// Regression: deleting a top-level comment decremented commentCount by exactly 1
// and never touched its replies. Since addComment increments commentCount for
// EVERY comment (top-level + reply), a parent with N surviving replies left
// commentCount over-counted by N and orphaned those replies (invisible via
// getComments, and getReplies is never called for a deleted parent).
// ---------------------------------------------------------------------------

const idsOf = ({ id }: { id: string | { in: string[] } }): string[] => (typeof id === 'string' ? [id] : id.in);
/** Tous les commentaires que ce geste a écrits comme retirés, dans l'ordre. */
const softDeletedBy = (updateMany: jest.Mock): string[] => updateMany.mock.calls.flatMap(([{ where }]) => idsOf(where));

const buildPrismaForDelete = (
  target: { id: string; authorId: string; postId: string; parentId: string | null },
  subtree: Record<string, Array<{ id: string }>> = {},
  // Ce qu'un AUTRE geste a retiré entre la lecture du fil et l'écriture.
  removedMeanwhile: readonly string[] = [],
) => {
  // Relue à la date de CE geste, une ligne qu'un autre a retirée n'y est pas.
  const findFirst = jest.fn(async ({ where }: { where: { id: string; deletedAt?: unknown } }) =>
    where.deletedAt instanceof Date && removedMeanwhile.includes(where.id) ? null : target);
  const findMany = jest.fn().mockImplementation(async (args: any) => {
    const parents: string[] = args.where.parentId.in;
    return parents.flatMap((p) => subtree[p] ?? []);
  });
  const updateMany = jest.fn().mockImplementation(async ({ where }: any) => ({
    count: idsOf(where).filter((id) => where.deletedAt === undefined || !removedMeanwhile.includes(id)).length,
  }));
  const update = jest.fn().mockResolvedValue({});
  const postUpdate = jest.fn().mockResolvedValue({});
  // Le retrait des notifications produites par le commentaire lit par commande
  // brute (le lien vit dans deux chemins JSON, que Prisma ne sait pas filtrer
  // sur MongoDB). Défaut = fil vide : les cas de cascade ci-dessous portent sur
  // les compteurs et n'ont pas à se soucier de l'inbox.
  const runCommandRaw = jest.fn().mockResolvedValue({ cursor: { firstBatch: [] }, ok: 1 });
  const notificationDeleteMany = jest.fn().mockResolvedValue({ count: 0 });
  const prisma = {
    postComment: { findFirst, findMany, updateMany, update },
    post: { update: postUpdate },
    $runCommandRaw: runCommandRaw,
    notification: { deleteMany: notificationDeleteMany },
  } as unknown as PrismaClient;
  return { prisma, findMany, updateMany, update, postUpdate, runCommandRaw, notificationDeleteMany };
};

describe('PostCommentService.deleteComment', () => {
  it('returns null when the comment does not exist', async () => {
    const { prisma } = buildPrismaForDelete({ id: 'x', authorId: 'u1', postId: 'p1', parentId: null });
    (prisma.postComment.findFirst as jest.Mock).mockResolvedValue(null);

    const service = new PostCommentService(prisma);
    expect(await service.deleteComment('x', 'u1')).toBeNull();
  });

  it('throws FORBIDDEN when a non-author deletes the comment', async () => {
    const { prisma } = buildPrismaForDelete({ id: 'c1', authorId: 'owner', postId: 'p1', parentId: null });
    const service = new PostCommentService(prisma);
    await expect(service.deleteComment('c1', 'intruder')).rejects.toThrow('FORBIDDEN');
  });

  it('decrements commentCount by 1 for a leaf top-level comment', async () => {
    const { prisma, updateMany, postUpdate } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
    );
    const service = new PostCommentService(prisma);
    await service.deleteComment('c1', 'u1');

    expect(softDeletedBy(updateMany)).toEqual(['c1']);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { deletedAt: expect.any(Date) } }));
    expect(postUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'p1' }, data: { commentCount: { decrement: 1 } } }),
    );
  });

  it('cascades to surviving replies and decrements commentCount by 1 + reply count', async () => {
    const { prisma, updateMany, postUpdate } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
      { c1: [{ id: 'r1' }, { id: 'r2' }] },
    );
    const service = new PostCommentService(prisma);
    await service.deleteComment('c1', 'u1');

    expect(softDeletedBy(updateMany).sort()).toEqual(['c1', 'r1', 'r2']);
    expect(postUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { commentCount: { decrement: 3 } } }),
    );
  });

  it('cascades through arbitrary-depth reply chains', async () => {
    const { prisma, updateMany, postUpdate } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
      { c1: [{ id: 'r1' }], r1: [{ id: 'r1a' }], r1a: [{ id: 'r1a1' }] },
    );
    const service = new PostCommentService(prisma);
    await service.deleteComment('c1', 'u1');

    expect(softDeletedBy(updateMany).sort()).toEqual(['c1', 'r1', 'r1a', 'r1a1']);
    expect(postUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { commentCount: { decrement: 4 } } }),
    );
  });

  it("decrements the direct parent's replyCount by 1 when deleting a reply", async () => {
    const { prisma, update } = buildPrismaForDelete(
      { id: 'r1', authorId: 'u1', postId: 'p1', parentId: 'c1' },
    );
    const service = new PostCommentService(prisma);
    await service.deleteComment('r1', 'u1');

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'c1' }, data: { replyCount: { decrement: 1 } } }),
    );
  });

  // Le décrément ci-dessus ne touche que le parent DIRECT, et l'affordance
  // « N réponses » qui l'affiche ne se voit que fil REPLIÉ — donc quand la
  // cible n'est PAS dans le cache du client et ne peut pas livrer son propre
  // parent. Le rendre est la seule façon pour un client de refléter le
  // décrément.
  it("rend le parent direct de la cible pour que l'annonce puisse le porter", async () => {
    const { prisma } = buildPrismaForDelete(
      { id: 'r1', authorId: 'u1', postId: 'p1', parentId: 'c1' },
    );
    const service = new PostCommentService(prisma);
    const result = await service.deleteComment('r1', 'u1');

    expect(result?.parentId).toBe('c1');
  });

  it("rend parentId: null pour une cible racine — rien à décrémenter", async () => {
    const { prisma } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
    );
    const service = new PostCommentService(prisma);
    const result = await service.deleteComment('c1', 'u1');

    expect(result?.parentId).toBeNull();
  });

  // Double appui, nouvel essai réseau, auteur et modérateur au même moment :
  // plusieurs retraits lisent le commentaire vivant, un seul l'a retiré.
  it('une réponse déjà retirée par un autre geste n’est pas décomptée une seconde fois', async () => {
    const { prisma, postUpdate } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
      { c1: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }] },
      ['r2'],
    );

    await new PostCommentService(prisma).deleteComment('c1', 'u1');

    expect(postUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { commentCount: { decrement: 3 } } }));
  });

  it('le retrait devancé ne décompte, ne reprend et ne retire rien ; l’auteur obtient la réponse d’un rejeu', async () => {
    const { prisma, update, postUpdate, runCommandRaw } = buildPrismaForDelete(
      { id: 'r1', authorId: 'u1', postId: 'p1', parentId: 'c1' },
      { r1: [{ id: 'r1a' }] },
      ['r1', 'r1a'],
    );
    const engagement = { recordActivity: jest.fn(), reclaimSource: jest.fn() };

    const result = await new PostCommentService(prisma, undefined, engagement as never).deleteComment('r1', 'u1');

    expect(result).toEqual({ success: true, postId: 'p1', deletedCommentIds: ['r1'] });
    [update, postUpdate, runCommandRaw, engagement.reclaimSource].forEach((effect) => expect(effect).not.toHaveBeenCalled());
  });

  it('le retrait devancé qui emporte une réponse arrivée entre-temps ne décompte qu’elle, jamais la cible', async () => {
    const { prisma, update, postUpdate } = buildPrismaForDelete(
      { id: 'r1', authorId: 'u1', postId: 'p1', parentId: 'c1' },
      { r1: [{ id: 'r1a' }] },
      ['r1'],
    );
    const engagement = { recordActivity: jest.fn(), reclaimSource: jest.fn() };

    const result = await new PostCommentService(prisma, undefined, engagement as never).deleteComment('r1', 'u1');

    expect(result).toEqual({ success: true, postId: 'p1', deletedCommentIds: ['r1', 'r1a'] });
    expect(postUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { commentCount: { decrement: 1 } } }));
    [update, engagement.reclaimSource].forEach((effect) => expect(effect).not.toHaveBeenCalled());
  });

  it('le modérateur devancé apprend que le commentaire n’est plus là : son geste ne se consigne pas', async () => {
    const { prisma, postUpdate } = buildPrismaForDelete({ id: 'c1', authorId: 'u1', postId: 'p1', parentId: null }, {}, ['c1']);

    await expect(new PostCommentService(prisma).deleteComment('c1', 'mod', undefined, { byModeration: true })).resolves.toBeNull();

    expect(postUpdate).not.toHaveBeenCalled();
  });

  it("does not touch replyCount when deleting a top-level comment", async () => {
    const { prisma, update } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
    );
    const service = new PostCommentService(prisma);
    await service.deleteComment('c1', 'u1');

    expect(update).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// deleteComment — les notifications que le commentaire a produites
//
// Sixième occurrence de la famille des cycles 46/47/48/50/51 : le retrait est
// DOUX (`deletedAt`), le lien vers la ligne vit dans un blob JSON, et la
// notification garde une copie DÉNORMALISÉE du contenu retiré (`content` =
// l'extrait du commentaire). Aucune cascade ne peut se déclencher, aucun filtre
// à la lecture ne peut rattraper : la ligne ne relit jamais le commentaire.
//
// Ce que ces témoins verrouillent, et que les compteurs ci-dessus ne voient
// pas : le retrait porte sur le SOUS-ARBRE ENTIER — même liste d'ids que le
// soft-delete — et il n'a pas le droit de transformer une suppression réussie
// en erreur.
// ---------------------------------------------------------------------------

describe('PostCommentService.deleteComment — retrait des notifications', () => {
  const announcer = { announceNotificationsRetracted: jest.fn().mockResolvedValue(undefined) };

  beforeEach(() => {
    announcer.announceNotificationsRetracted.mockClear();
  });

  it('retire les notifications de TOUT le sous-arbre soft-deleté, pas seulement de la cible', async () => {
    const { prisma, runCommandRaw } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
      { c1: [{ id: 'r1' }], r1: [{ id: 'r1a' }] },
    );
    const service = new PostCommentService(prisma);

    await service.deleteComment('c1', 'u1', announcer);

    expect(runCommandRaw).toHaveBeenCalledWith(
      expect.objectContaining({
        find: 'Notification',
        filter: {
          $or: [
            { 'context.commentId': { $in: ['c1', 'r1', 'r1a'] } },
            { 'metadata.commentId': { $in: ['c1', 'r1', 'r1a'] } },
          ],
        },
      }),
    );
  });

  it("n'annonce le retrait qu'APRÈS le soft-delete durable", async () => {
    const order: string[] = [];
    const { prisma, updateMany, runCommandRaw, notificationDeleteMany } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
    );
    updateMany.mockImplementation(async () => {
      order.push('soft-delete');
      return { count: 1 };
    });
    runCommandRaw.mockResolvedValue({
      cursor: { firstBatch: [{ _id: { $oid: 'n1' }, userId: { $oid: 'u9' }, delivery: { pushSent: true } }] },
      ok: 1,
    });
    notificationDeleteMany.mockImplementation(async () => {
      order.push('retract');
      return { count: 1 };
    });
    const service = new PostCommentService(prisma);

    await service.deleteComment('c1', 'u1', announcer);

    expect(order).toEqual(['soft-delete', 'retract']);
    expect(announcer.announceNotificationsRetracted).toHaveBeenCalledWith([
      { id: 'n1', userId: 'u9', pushSent: true },
    ]);
  });

  /**
   * Best-effort DÉLIBÉRÉ, comme les quatre effets du retrait de post : quand le
   * retrait s'exécute, `deletedAt` est déjà committé. Une inbox récalcitrante ne
   * doit pas transformer une suppression réussie en 500 — le commentaire EST
   * retiré, c'est l'invariant qui compte pour la personne qui a cliqué.
   */
  it('rend la suppression réussie même si le retrait des notifications échoue', async () => {
    const { prisma, runCommandRaw } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
    );
    runCommandRaw.mockRejectedValue(new Error('mongo down'));
    const service = new PostCommentService(prisma);

    await expect(service.deleteComment('c1', 'u1', announcer)).resolves.toEqual(
      expect.objectContaining({ success: true }),
    );
  });

  it('ne retire rien quand la suppression est refusée', async () => {
    const { prisma, runCommandRaw } = buildPrismaForDelete(
      { id: 'c1', authorId: 'owner', postId: 'p1', parentId: null },
    );
    const service = new PostCommentService(prisma);

    await expect(service.deleteComment('c1', 'intruder', announcer)).rejects.toThrow('FORBIDDEN');
    expect(runCommandRaw).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// deleteComment — ce que le retrait REND à son appelant
//
// Le soft-delete, le décompte et le retrait des notifications portent déjà sur
// le SOUS-ARBRE ENTIER (témoins ci-dessus). Mais la valeur de retour ne disait
// que « c'est fait » : la liste des ids réellement retirés mourait dans la
// méthode. Son seul appelant — la route DELETE — n'avait donc rien d'autre à
// annoncer que la cible, et les réponses survivaient à l'écran de tout client
// qui les avait dépliées (elles ne reviennent d'aucun refetch : `getComments`
// filtre `parentId: null`, et leur parent supprimé n'est plus rendu, donc
// `getReplies` n'est plus jamais appelé pour elles).
//
// Ces témoins verrouillent le CONTRAT : le retrait rend la même liste que celle
// qu'il a soft-deletée, cible en tête.
// ---------------------------------------------------------------------------

describe('PostCommentService.deleteComment — les ids retirés remontent à l\'appelant', () => {
  it('rend la cible seule quand elle n\'a aucune réponse', async () => {
    const { prisma } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
    );
    const service = new PostCommentService(prisma);

    await expect(service.deleteComment('c1', 'u1')).resolves.toEqual(
      expect.objectContaining({ deletedCommentIds: ['c1'] }),
    );
  });

  it('rend TOUT le sous-arbre retiré, pas seulement la cible', async () => {
    const { prisma } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
      { c1: [{ id: 'r1' }, { id: 'r2' }], r1: [{ id: 'r1a' }] },
    );
    const service = new PostCommentService(prisma);

    const result = await service.deleteComment('c1', 'u1');

    expect([...(result?.deletedCommentIds ?? [])].sort()).toEqual(['c1', 'r1', 'r1a', 'r2']);
  });

  /**
   * La liste rendue est la MÊME que celle passée au soft-delete — pas une
   * seconde dérivation qui pourrait s'en écarter en silence.
   */
  it('rend exactement la liste soft-deletée', async () => {
    const { prisma, updateMany } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p1', parentId: null },
      { c1: [{ id: 'r1' }], r1: [{ id: 'r1a' }] },
    );
    const service = new PostCommentService(prisma);

    const result = await service.deleteComment('c1', 'u1');

    expect(result?.deletedCommentIds).toEqual(softDeletedBy(updateMany));
  });

  /**
   * Le post du COMMENTAIRE remonte aussi, pour la même raison que la liste :
   * c'est la seule chose que l'appelant ne peut pas redériver sans une lecture
   * supplémentaire — après le soft-delete, `NOT_DELETED` masque la ligne. La
   * route DELETE n'avait donc, pour adresser son annonce, que le `:postId` du
   * chemin, que le client choisit. Le service, lui, tient déjà la vérité : il
   * s'en sert deux lignes plus haut pour décrémenter `commentCount`.
   */
  it('rend le post du COMMENTAIRE — la seule adresse possible de son annonce', async () => {
    const { prisma, postUpdate } = buildPrismaForDelete(
      { id: 'c1', authorId: 'u1', postId: 'p-racine', parentId: null },
    );
    const service = new PostCommentService(prisma);

    const result = await service.deleteComment('c1', 'u1');

    expect(result?.postId).toBe('p-racine');
    // Le même post que celui dont le compteur bouge : une seule vérité.
    expect(postUpdate.mock.calls[0][0].where.id).toBe('p-racine');
  });
});
