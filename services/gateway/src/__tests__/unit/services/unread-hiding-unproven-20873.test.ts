/**
 * #20873 — le verdict du non-lu dit « j'ai compté » alors qu'une des DEUX
 * lectures qui le composent n'a pas conclu.
 *
 * #20825 a donné une voix à l'ignorance du site qui COMPTE. Il n'en a donné
 * aucune à celle des sites dont le compte DÉPEND : les trois axes de comptage
 * chargent le masquage personnel par la porte de COURTOISIE
 * (`loadPersonalHistoryHiding*`), qui avale sa panne et rend une carte VIDE —
 * indistinguable d'un lecteur qui ne masque réellement rien. La panne est donc
 * avalée AVANT d'atteindre le `catch` qui sait dire `complete: false`, et le
 * compteur rend un entier réel, sur-compté de tout ce que le lecteur a retiré
 * de sa propre vue.
 *
 * **La forme RÉELLE de l'échec est ici celle d'une REQUÊTE qui lève pendant
 * que tout le reste répond.** Les témoins de #20825 faisaient tomber la lecture
 * des MESSAGES ; aucun ne faisait tomber celle du MASQUAGE, et c'est l'espace
 * exact où ce défaut vivait.
 *
 * Un badge qui compte des messages que la liste refuse de montrer est un badge
 * que le défilement ne peut pas éteindre : il n'y a plus rien à défiler
 * (`unreadCountOfParticipant.ts`).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

import { measureUnreadCount } from '../../../services/unreadCountOfParticipant';

const CONV = '507f1f77bcf86cd799439012';
const OTHER_CONV = '507f1f77bcf86cd799439013';
const USER = '507f1f77bcf86cd799439077';
const PARTICIPANT = '507f1f77bcf86cd799439066';

const MONGO_DOWN = () => Promise.reject(new Error('replica set election'));

/**
 * Une base où TOUT répond, sauf la lecture du masquage personnel.
 *
 * Les deux tables du masquage sont `userConversationPreferences` et
 * `userMessageDeletion` ; `hidingFalls` choisit laquelle lève, parce que les
 * deux voyagent dans le même `Promise.all` et qu'un lot qui n'en garderait
 * qu'une laisserait l'autre moitié du défaut en place.
 */
function prismaWhereOnlyHidingFalls(hidingFalls: 'prefs' | 'deletions') {
  return {
    conversationReadCursor: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({ id: PARTICIPANT, userId: USER, joinedAt: null }),
      findMany: jest.fn<any>().mockResolvedValue([
        { id: PARTICIPANT, userId: USER, conversationId: CONV, joinedAt: null },
        { id: 'p-other', userId: USER, conversationId: OTHER_CONV, joinedAt: null },
      ]),
    },
    userConversationPreferences: {
      findFirst: jest.fn<any>(hidingFalls === 'prefs' ? MONGO_DOWN : async () => null),
      findMany: jest.fn<any>(hidingFalls === 'prefs' ? MONGO_DOWN : async () => []),
    },
    userMessageDeletion: {
      findMany: jest.fn<any>(hidingFalls === 'deletions' ? MONGO_DOWN : async () => []),
    },
    message: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      // Le compte RÉPOND, et c'est le cœur du défaut : il rend un entier
      // plausible sur une fenêtre que le masquage n'a pas pu rétrécir.
      count: jest.fn<any>().mockResolvedValue(7),
    },
  };
}

const service = async (prisma: unknown) => {
  const { MessageReadStatusService } = await import('../../../services/MessageReadStatusService');
  return new MessageReadStatusService(prisma as never);
};

describe('#20873 — une lecture de masquage qui ne conclut pas fait TAIRE le compteur', () => {
  beforeEach(() => jest.resetModules());

  describe('axe 1 — un participant (le badge rendu au retour d\'un marquage de lecture)', () => {
    it.each(['prefs', 'deletions'] as const)(
      'ne PROUVE rien quand la lecture du masquage lève (%s)',
      async (which) => {
        const prisma = prismaWhereOnlyHidingFalls(which);

        const measured = await measureUnreadCount(prisma as never, PARTICIPANT, CONV);

        // Le repli d'affichage reste zéro ; ce qui change est qu'il ne se fait
        // plus passer pour une mesure. Surtout : le `7` que `message.count` a
        // rendu ne sort PAS — il est sur-compté de tout ce que le lecteur a
        // retiré de sa propre vue, et personne ne peut l'éteindre.
        expect(measured).toEqual({ count: 0, complete: false });
      }
    );

    it('PROUVE son compte quand les deux lectures concluent', async () => {
      const prisma = {
        ...prismaWhereOnlyHidingFalls('prefs'),
        userConversationPreferences: {
          findFirst: jest.fn<any>().mockResolvedValue(null),
          findMany: jest.fn<any>().mockResolvedValue([]),
        },
      };

      const measured = await measureUnreadCount(prisma as never, PARTICIPANT, CONV);

      expect(measured).toEqual({ count: 7, complete: true });
    });
  });

  describe('axe 2 — une conversation, plusieurs participants (`conversation:unread-updated`)', () => {
    it.each(['prefs', 'deletions'] as const)(
      'ne PROUVE aucun participant quand la lecture du masquage lève (%s)',
      async (which) => {
        const prisma = prismaWhereOnlyHidingFalls(which);

        const measured = await (await service(prisma)).measureUnreadCountsForParticipants(
          [
            { id: PARTICIPANT, userId: USER, joinedAt: null },
            { id: 'p-two', userId: 'u-two', joinedAt: null },
          ],
          CONV
        );

        // La lecture est BATCHÉE sur toute l'audience : si elle tombe, aucun
        // badge de la conversation n'est prouvé.
        expect(measured.complete).toBe(false);
        expect([...measured.unproven].sort()).toEqual([PARTICIPANT, 'p-two'].sort());
      }
    );
  });

  describe('axe 3 — un lecteur, plusieurs conversations (l\'instantané de reconnexion)', () => {
    it.each(['prefs', 'deletions'] as const)(
      'ne PROUVE aucune conversation DEMANDÉE quand la lecture du masquage lève (%s)',
      async (which) => {
        const prisma = prismaWhereOnlyHidingFalls(which);

        const measured = await (await service(prisma)).measureUnreadCountsForUser(USER, [
          CONV,
          OTHER_CONV,
        ]);

        expect(measured.complete).toBe(false);
        // Et le verdict nomme CHAQUE conversation demandée : c'est `unproven`,
        // et lui seul, que l'instantané de reconnexion filtre
        // (`MeeshySocketIOManager`). Un `complete: false` dont l'ensemble est
        // VIDE ne tait rien.
        expect([...measured.unproven].sort()).toEqual([CONV, OTHER_CONV].sort());
        // Le repli d'affichage voyage quand même, aux bonnes clés.
        expect(measured.counts.get(CONV)).toBe(0);
        expect(measured.counts.get(OTHER_CONV)).toBe(0);
      }
    );
  });
});

/**
 * L'INVARIANT que le défaut d'axe 3 violait, et qui n'avait aucun témoin.
 *
 * `MeeshySocketIOManager` ne filtre pas sur `complete` : il filtre sur
 * `unproven`. Un verdict `{ complete: false, unproven: ∅ }` — ce que rendait
 * le `catch` général de `measureUnreadCountsForUser`, avec sa carte VIDE —
 * servait donc l'instantané ENTIER comme s'il était prouvé, et ne se taisait
 * que par l'accident d'une carte sans clés.
 */
describe('#20873 — le verdict ne peut pas dire « quelque chose est faux » sans dire QUOI', () => {
  beforeEach(() => jest.resetModules());

  it('un échec général de `measureUnreadCountsForUser` nomme les conversations demandées', async () => {
    const prisma = {
      participant: { findMany: jest.fn<any>(MONGO_DOWN) },
      conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]) },
      userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      message: { findMany: jest.fn<any>().mockResolvedValue([]) },
    };

    const measured = await (await service(prisma)).measureUnreadCountsForUser(USER, [CONV, OTHER_CONV]);

    expect(measured.complete).toBe(false);
    expect([...measured.unproven].sort()).toEqual([CONV, OTHER_CONV].sort());
  });
});
