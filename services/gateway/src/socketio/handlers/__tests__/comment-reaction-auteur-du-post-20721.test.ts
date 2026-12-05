/**
 * **#20721 — ON NE RÉAGIT QUE SUR CE QU'ON PEUT VOIR, Y COMPRIS PAR LE SOCKET.**
 *
 * Décision du porteur du 2026-12-03 : sur le fil d'un auteur qui vous a bloqué,
 * la lecture est fermée (#20717) **et** la réaction à un commentaire l'est
 * aussi. `comment:reaction-add` gardait l'auteur du COMMENTAIRE (#20216) et
 * l'ACL du post (`canUserInteractWithThread`, qui ne lit AUCUN blocage) : un
 * lecteur séparé de l'auteur du POST pouvait donc réagir au commentaire d'un
 * tiers sur sa publication.
 *
 * **Et `comment:reaction-remove` reste PERMIS**, dans les deux sens du blocage —
 * le geste ne sert rien du commentaire et défait ce que le lecteur avait posé
 * avant le blocage. Les deux familles de témoins sont dans le MÊME fichier
 * parce que c'est leur ÉCART qui porte la décision : séparées, la prochaine
 * passe « uniformiserait » la porte et enfermerait une réaction indéfaisable.
 *
 * Le verdict d'ACL est doublé à `true` et seul le BLOCAGE est réel : ce qui se
 * mesure ici est la porte, pas l'audience.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { CommentReactionHandler } from '../CommentReactionHandler';
import { resetSeparationCacheForTests } from '../../separatedRooms';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn((_schema: unknown, data: unknown) => ({ success: true, data })),
}));

const POST_ID = '507f191e810c19729de20721';
const COMMENT_ID = '507f191e810c19729de20722';
const ACTEUR = 'acteur-20721';
const AUTEUR_COMMENTAIRE = 'auteur-commentaire-20721';
const AUTEUR_POST = 'auteur-post-20721';

jest.mock('../../../services/posts/postVisibility', () => ({
  canUserInteractWithThread: jest.fn(async () => true),
  canUserConsumeThread: jest.fn(async () => true),
  loadCommentPostAcl: jest.fn(async () => ({
    postId: '507f191e810c19729de20721',
    authorId: 'auteur-commentaire-20721',
    post: { authorId: 'auteur-post-20721', visibility: 'PUBLIC', visibilityUserIds: [] },
  })),
}));

/**
 * Posé PAR SUJET et PAR SENS. Un double à valeur fixe ne distinguerait pas « la
 * porte garde l'auteur du commentaire » de « la porte garde les deux auteurs »,
 * et un vecteur qui bloquerait les deux à la fois passerait au vert sous un
 * correctif qui n'en garde qu'un.
 */
type Blocage =
  | 'aucun'
  | 'l-acteur-a-bloque-le-commentateur'
  | 'le-commentateur-a-bloque'
  | 'l-acteur-a-bloque-l-auteur-du-post'
  | 'l-auteur-du-post-a-bloque'
  | 'panne';

const PAIRES: Readonly<Record<Exclude<Blocage, 'aucun' | 'panne'>, readonly [string, string]>> = {
  'l-acteur-a-bloque-le-commentateur': [ACTEUR, AUTEUR_COMMENTAIRE],
  'le-commentateur-a-bloque': [AUTEUR_COMMENTAIRE, ACTEUR],
  'l-acteur-a-bloque-l-auteur-du-post': [ACTEUR, AUTEUR_POST],
  'l-auteur-du-post-a-bloque': [AUTEUR_POST, ACTEUR],
};

function fauxPrisma(blocage: Blocage, rienARetirer = false): PrismaClient {
  const separe = (qui?: string, cible?: string) => {
    const paire = PAIRES[blocage as Exclude<Blocage, 'aucun' | 'panne'>];
    return paire !== undefined && paire[0] === qui && paire[1] === cible;
  };
  return {
    user: {
      findFirst: jest.fn(async (args: any) => {
        if (blocage === 'panne') throw new Error('mongo indisponible');
        const clauses = (args?.where?.OR ?? []) as ReadonlyArray<any>;
        return clauses.some((c) => separe(c?.id, c?.blockedUserIds?.has)) ? { id: 'x' } : null;
      }),
      findMany: jest.fn(async () => []),
      findUnique: jest.fn(async () => null),
    },
    friendRequest: { findMany: jest.fn(async () => []) },
    userRelation: { findUnique: jest.fn(async () => null), findMany: jest.fn(async () => []) },
    postComment: { findUnique: jest.fn(async () => ({ authorId: AUTEUR_COMMENTAIRE, content: 'bonjour' })) },
    /**
     * LA RÉACTION PROPRE DE L'ACTEUR — ce que « retirer SA réaction reste
     * permis » veut dire (#21495, #21496), et c'est la colonne que le régime
     * `interact-undo` de `admitCommentThread` INTERROGE (`hasOwnReaction`).
     *
     * Elle suit donc `rienARetirer`, au lieu de rendre une ligne dans tous les
     * cas : « rien à retirer » est exactement « ce lecteur n'a pas de réaction
     * sur ce commentaire », et un double qui rend une ligne quand même décrit
     * un monde où la porte doit ADMETTRE. C'est ce qu'il faisait, et les cinq
     * témoins de refus de ce fichier tombaient en annonçant un `success: true`
     * — non parce que la garde avait disparu, mais parce que le harnais ne
     * modélisait pas le fait qu'elle lit.
     */
    commentReaction: { findFirst: jest.fn(async () => (rienARetirer ? null : { id: 'reaction-de-l-acteur' })) },
    post: { findUnique: jest.fn(async () => ({ type: 'POST', author: { displayName: 'A', username: 'a' } })) },
  } as unknown as PrismaClient;
}

const fauxIo = () => {
  const operateur: any = {
    to: () => operateur,
    except: () => operateur,
    emit: () => true,
  };
  return { to: () => operateur } as any;
};

type Geste = 'add' | 'remove';

async function reagir(blocage: Blocage, geste: Geste, options: { rienARetirer?: boolean } = {}) {
  const service = {
    addReaction: jest.fn(async () => ({ id: 'r-1', emoji: '👍' })),
    removeReaction: jest.fn(async () => options.rienARetirer !== true),
    getCommentReactions: jest.fn(async () => []),
    createUpdateEvent: jest.fn(async () => ({
      commentId: COMMENT_ID,
      postId: POST_ID,
      userId: ACTEUR,
      emoji: '👍',
      action: geste,
      aggregation: null,
    })),
  };
  const handler = new CommentReactionHandler({
    io: fauxIo(),
    prisma: fauxPrisma(blocage, options.rienARetirer === true),
    notificationService: { createCommentReactionNotification: jest.fn(async () => undefined) } as any,
    commentReactionService: service as any,
    connectedUsers: new Map([[ACTEUR, { id: ACTEUR, socketId: 's-1', isAnonymous: false, language: 'fr' } as any]]),
    socketToUser: new Map([['s-1', ACTEUR]]),
  });
  const socket = { id: 's-1', emit: jest.fn(), to: jest.fn(() => ({ emit: jest.fn() })) } as any;
  const acks: any[] = [];
  const charge = { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' };
  if (geste === 'add') await handler.handleAddReaction(socket, charge as any, (r: any) => acks.push(r));
  else await handler.handleRemoveReaction(socket, charge as any, (r: any) => acks.push(r));
  return { service, ack: acks[0] };
}

const SEPARATIONS: readonly Blocage[] = [
  'l-acteur-a-bloque-le-commentateur',
  'le-commentateur-a-bloque',
  'l-acteur-a-bloque-l-auteur-du-post',
  'l-auteur-du-post-a-bloque',
  'panne',
];

describe('#20721 — réagir à un commentaire lit les DEUX auteurs du fil', () => {
  beforeEach(() => {
    resetSeparationCacheForTests();
  });

  it.each(SEPARATIONS)('comment:reaction-add : %s ⇒ refusé, rien d’écrit', async (blocage) => {
    const { service, ack } = await reagir(blocage, 'add');
    expect(ack).toMatchObject({ success: false, error: 'Comment not found' });
    expect(service.addReaction).not.toHaveBeenCalled();
  });

  it('comment:reaction-add : sans blocage, la réaction est écrite', async () => {
    const { service, ack } = await reagir('aucun', 'add');
    expect(ack).toMatchObject({ success: true });
    expect(service.addReaction).toHaveBeenCalled();
  });

  /**
   * NON-RÉGRESSION de la décision, pas du correctif : vert avant comme après
   * #20721. Il tombe si quelqu'un déplace la séparation dans
   * `canUserInteractWithThread`, que ce chemin appelle aussi.
   */
  it.each(SEPARATIONS.filter((b) => b !== 'panne'))('comment:reaction-remove : %s ⇒ reste permis', async (blocage) => {
    const { service, ack } = await reagir(blocage, 'remove');
    expect(ack).toMatchObject({ success: true });
    expect(service.removeReaction).toHaveBeenCalled();
  });
});

/**
 * **#21496 — L'EXEMPTION DU RETRAIT N'EST PAS UNE EXEMPTION D'ORACLE.**
 *
 * Le retrait est permis parce qu'il DÉFAIT quelque chose. Quand il n'y a RIEN à
 * défaire, il ne défait rien — et ses deux accusés distinguaient alors deux
 * mondes que #20205 et #20216 ont posés comme devant être indiscernables :
 *
 *     fil absent ou hors audience  → { success: false, error: 'Comment not found' }
 *     rien à retirer               → { success: true }
 *
 * Un lecteur séparé qui tient un `commentId` y lisait donc **1 bit par
 * requête** : « ce commentaire existe et vit sur un post qui m'est ouvert ».
 * Pas une énumération d'ObjectId — une CONFIRMATION et une SURVEILLANCE d'un
 * identifiant détenu : existe-t-il encore ? vient-il d'être supprimé ?
 *
 * > La décision du porteur dit « retirer SA réaction reste permis ». Elle ne dit
 * > pas « répondre à qui n'a rien posé reste permis ». La garde se pose donc sur
 * > la seule branche où il n'y a rien à enfermer, et la décision reste intacte :
 * > ces témoins le vérifient côte à côte, dans le même fichier, parce que c'est
 * > leur ÉCART qui porte la règle.
 */
describe('#21496 — « rien à retirer » et « introuvable » sont indiscernables pour un lecteur séparé', () => {
  beforeEach(() => {
    resetSeparationCacheForTests();
  });

  it.each(SEPARATIONS)('refuse comme un commentaire ABSENT quand il n’y a rien à retirer : %s', async (blocage) => {
    const { ack } = await reagir(blocage, 'remove', { rienARetirer: true });
    expect(ack).toEqual({ success: false, error: 'Comment not found' });
  });

  /**
   * Contrôle POSITIF, et il porte la décision du porteur : une réaction
   * RÉELLEMENT posée se retire, blocage ou non. Sans lui, une garde posée trop
   * haut passerait les témoins ci-dessus en enfermant la réaction.
   */
  it.each(SEPARATIONS.filter((b) => b !== 'panne'))('retire la réaction RÉELLEMENT posée : %s', async (blocage) => {
    const { service, ack } = await reagir(blocage, 'remove');
    expect(ack).toMatchObject({ success: true });
    expect(service.removeReaction).toHaveBeenCalled();
  });

  /** Sans blocage, « rien à retirer » garde son accusé idempotent — c'est son seul lecteur légitime. */
  it('sans blocage, « rien à retirer » reste un succès idempotent', async () => {
    const { ack } = await reagir('aucun', 'remove', { rienARetirer: true });
    expect(ack).toEqual({ success: true });
  });
});
