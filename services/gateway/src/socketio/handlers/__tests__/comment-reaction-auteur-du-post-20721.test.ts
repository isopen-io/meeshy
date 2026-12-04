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

function fauxPrisma(blocage: Blocage): PrismaClient {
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
     * permis » veut dire (#21495, #21496). Séparé, le régime `interact-undo`
     * ne passe que s'il y a réellement quelque chose à défaire : sans cette
     * ligne, les scénarios `remove` de ce fichier seraient « retirer une
     * réaction JAMAIS POSÉE », que la porte refuse — et le témoin attesterait
     * le contraire de son nom.
     */
    commentReaction: { findFirst: jest.fn(async () => ({ id: 'reaction-de-l-acteur' })) },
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

async function reagir(blocage: Blocage, geste: Geste) {
  const service = {
    addReaction: jest.fn(async () => ({ id: 'r-1', emoji: '👍' })),
    removeReaction: jest.fn(async () => true),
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
    prisma: fauxPrisma(blocage),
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
