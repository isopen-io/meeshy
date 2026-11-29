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

/** Trois messages d'un TIERS : ils comptent pour tout plancher de ce fichier. */
const WINDOW_ROWS = [
  { id: 'm-1', createdAt: new Date('2026-11-01T10:00:00.000Z'), senderId: 'p-someone-else' },
  { id: 'm-2', createdAt: new Date('2026-11-01T11:00:00.000Z'), senderId: 'p-someone-else' },
  { id: 'm-3', createdAt: new Date('2026-11-01T12:00:00.000Z'), senderId: 'p-someone-else' },
];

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
      // TROIS messages d'un tiers, au-dessus de tout plancher. Sans eux, « le
      // compte est servi » serait un zéro qui se trouve être zéro : un témoin
      // de repli d'affichage doit porter sur un compte NON NUL, sinon il ne
      // peut pas tomber.
      findMany: jest.fn<any>().mockResolvedValue(WINDOW_ROWS),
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

        // Le compte est SERVI, et c'est le contrat de repli d'AFFICHAGE que
        // `unreadVerdict.ts` promet de ne pas changer : `readUnreadCount` (la
        // projection) alimente des lectures REST qui jettent le verdict et
        // n'ont AUCUN moyen de se taire. Un zéro y serait la direction
        // collante que #20825 existe pour fermer — pastilles de la liste
        // éteintes, pastille d'icône effacée, rien pour les remettre
        // (`staleTime: Infinity`). Un compte un peu trop haut, lui, s'éteint
        // au premier défilement.
        //
        // Ce qui change est le VERDICT, et lui seul.
        expect(measured).toEqual({ count: 7, complete: false });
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

        // La lecture est BATCHÉE sur les porteurs de compte de l'audience : si
        // elle tombe, aucun de LEURS badges n'est prouvé — et les comptes sont
        // servis quand même (repli d'affichage).
        expect(measured.complete).toBe(false);
        expect([...measured.unproven].sort()).toEqual([PARTICIPANT, 'p-two'].sort());
        expect(measured.counts.get(PARTICIPANT)).toBe(3);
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
        // Et les comptes sont SERVIS : `GET /conversations` appelle la
        // projection `getUnreadCountsForUser`, qui jette le verdict et lit
        // `map.get(id) || 0`. Un zéro ici éteindrait toute la liste et la
        // pastille d'icône d'app, sans recours.
        expect(measured.counts.get(CONV)).toBe(3);
        expect(measured.counts.get(OTHER_CONV)).toBe(3);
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

/**
 * L'INVITÉ DE LIEN DE PARTAGE, et pourquoi le verdict ne peut pas être global.
 *
 * `readPersonalHistoryHidingByUser` filtre les `userId` nuls AVANT de requêter :
 * un participant sans compte n'a aucune ligne à lire, et `NO_PERSONAL_HIDING`
 * est son masquage VRAI que la requête réponde ou non. Un verdict global
 * retirerait donc sa pastille à toute la population des invités — celle dont
 * `services/gateway/CLAUDE.md` dit qu'elle n'a « aucun recours sur iOS/Android,
 * qui n'ont aucun lecteur pour `message:pending-delivered` » — pour une lecture
 * qui ne la concernait pas.
 */
describe('#20873 — une lecture qui ne concerne pas un lecteur ne retire pas SA pastille', () => {
  beforeEach(() => jest.resetModules());

  it('ne marque pas non prouvé un participant SANS COMPTE quand la table de masquage lève', async () => {
    const prisma = prismaWhereOnlyHidingFalls('prefs');

    const measured = await (await service(prisma)).measureUnreadCountsForParticipants(
      [
        { id: PARTICIPANT, userId: USER, joinedAt: null },
        { id: 'p-guest', userId: null, joinedAt: null },
      ],
      CONV
    );

    expect([...measured.unproven]).toEqual([PARTICIPANT]);
    // Son compte est PROUVÉ : rien de ce qui est tombé ne le concernait.
    expect(measured.counts.get('p-guest')).toBe(3);
  });

  it('ne prouve rien de personne quand AUCUN participant ne porte de compte — car rien n\'est lu', async () => {
    const prisma = prismaWhereOnlyHidingFalls('prefs');

    const measured = await (await service(prisma)).measureUnreadCountsForParticipants(
      [
        { id: 'p-guest-a', userId: null, joinedAt: null },
        { id: 'p-guest-b', userId: null, joinedAt: null },
      ],
      CONV
    );

    // Aucune requête de masquage n'est émise, donc rien ne peut tomber : le
    // verdict est COMPLET. C'est la forme nominale derrière un lien de partage.
    expect(measured.complete).toBe(true);
    expect([...measured.unproven]).toEqual([]);
    expect(prisma.userConversationPreferences.findMany).not.toHaveBeenCalled();
  });
});
