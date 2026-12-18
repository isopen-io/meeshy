/**
 * #20897, moitié MENTIONS — `mention:created` porte le texte ÉDITÉ vers une
 * room PERSONNELLE, et ne demandait à personne si ce nommé a le droit de le
 * lire.
 *
 * Deux dimensions manquaient, et elles manquaient différemment :
 *
 * - **la mort du lien d'entrée** (#20896) n'était interrogée par AUCUN des
 *   quatre transports d'édition : un inscrit entré par un lien ÉCHU recevait le
 *   texte intégral d'un message dès qu'une édition l'y nommait, pendant que
 *   `GET …/messages` et `/sync` le lui refusent ;
 * - **la demande de message en attente** (#14107, #17074) n'était appliquée
 *   qu'au transport SOCKET (`MessageHandler`), les trois routes REST d'édition
 *   passant les ids NUS — dont `PUT /messages/:messageId`, que le dépôt nomme
 *   lui-même « la route que le client iOS emploie réellement pour éditer ».
 *
 * **Ce qui garde les quatre transports est désormais le TYPE** : `prisma` est
 * REQUIS par `MentionCreatedParams`, donc un cinquième transport qui l'oublie
 * ne compile pas. C'est la distinction que `fileReaderAdmission` écrit pour ses
 * propres appelants — gardé par le type, ou gardé par un témoin — et ici elle
 * tombe du bon côté : aucune liste de sites à tenir à jour.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { emitMentionCreated } from '../emitMentionCreated';

const NOW = new Date('2026-11-29T10:00:00.000Z');
const PAST = new Date('2026-11-28T10:00:00.000Z');

type ParticipantRow = {
  id: string;
  userId: string | null;
  /** `false` ⇒ la ligne existe mais sort de l'audience VIVANTE. */
  isActive?: boolean;
  messageRequestAt?: Date | null;
  shareLinkId?: string | null;
  joinedAt?: Date | null;
  anonymousSession?: { shareLinkId?: string | null } | null;
};

type LinkRow = {
  id: string;
  expiresAt?: Date | null;
  isActive?: boolean | null;
  guestRevocationPendingAt?: Date | null;
};

/**
 * **Le double HONORE le `where`, et il distingue les DEUX lectures de
 * participations** — sans quoi ce fichier ne pourrait pas mesurer la garde que
 * l'audit a trouvée perdue (constat 1).
 *
 * L'éventail lit deux fois : l'audience VIVANTE (sous `PARTICIPATION_VIVANTE`,
 * donc `isActive: true`) et les porteurs d'une DEMANDE EN ATTENTE, **sans
 * aucune clause d'activité**. Un double qui rendrait la même liste aux deux
 * resterait vert quelle que soit la population lue, ce qui est exactement
 * l'angle mort des quatre harnais de `MessageHandler` : ils doublaient la garde
 * en IDENTITÉ, donc son retrait ne pouvait rien faire rougir.
 */
const prismaWith = (
  participants: readonly ParticipantRow[],
  links: readonly LinkRow[] = [],
  conversationType = 'group',
) => ({
  conversation: {
    findUnique: jest.fn(async (_args: { where: unknown; select: unknown }) => ({ type: conversationType })),
  },
  participant: {
    findMany: jest.fn(async (args: { where: Record<string, unknown>; select: unknown }) => {
      if ('messageRequestAt' in args.where) {
        // **Cette branche HONORE `isActive` quand le `where` le porte**, et ce
        // n'est pas un détail de fixture : sans cela, le double rend la même
        // liste que la lecture soit bornée à l'audience vivante ou non, donc les
        // témoins de ce `describe` restent VERTS sous la mutation même qui a
        // produit le défaut. Mesuré : la première version de ce double ne
        // faisait tomber qu'UN témoin sur trois.
        const wants = args.where as { isActive?: boolean };
        return participants
          .filter((participant) => participant.messageRequestAt instanceof Date)
          .filter((participant) => wants.isActive === undefined || participant.isActive !== false)
          .map((participant) => ({ userId: participant.userId }));
      }
      return participants.filter((participant) => participant.isActive !== false);
    }),
  },
  conversationShareLink: {
    findMany: jest.fn(async (_args: { where: unknown; select: unknown }) =>
      links.map((link) => ({ expiresAt: null, isActive: true, guestRevocationPendingAt: null, ...link })),
    ),
  },
});

type EmittedPayload = { mentionedUserId: string; content: string; senderId: string };

const collectingIo = () => {
  const sent: Array<{ room: string; payload: EmittedPayload }> = [];
  return {
    sent,
    io: {
      to: (room: string) => ({
        emit: (_event: string, payload: EmittedPayload) => {
          sent.push({ room, payload });
        },
      }),
    },
  };
};

const baseParams = {
  messageId: 'm-1',
  conversationId: 'c-1',
  editorUserId: 'u-alice',
  content: 'texte APRÈS édition',
  timestamp: NOW,
};

describe('emitMentionCreated — la porte des destinataires NOMMÉS', () => {
  it('ne porte rien vers un inscrit entré par un lien ÉCHU, et sert les autres', async () => {
    const { io, sent } = collectingIo();
    const prisma = prismaWith(
      [
        { id: 'p-bob', userId: 'u-bob', shareLinkId: 'l-expired' },
        { id: 'p-carol', userId: 'u-carol', shareLinkId: null },
      ],
      [{ id: 'l-expired', expiresAt: PAST }],
    );

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-bob', 'u-carol'],
      readership: { kind: 'room' },
    });

    expect(sent.map((entry) => entry.payload.mentionedUserId)).toEqual(['u-carol']);
  });

  it('ne porte rien vers le destinataire d’une DEMANDE de message en attente — la garde que trois transports sur quatre avaient perdue', async () => {
    const { io, sent } = collectingIo();
    const prisma = prismaWith([
      { id: 'p-bob', userId: 'u-bob', messageRequestAt: PAST },
      { id: 'p-carol', userId: 'u-carol' },
    ]);


    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-bob', 'u-carol'],
      readership: { kind: 'room' },
    });

    expect(sent.map((entry) => entry.payload.mentionedUserId)).toEqual(['u-carol']);
  });

  /**
   * Portée `directory` (`public`, `global`, `broadcast`) : la validation à
   * l'envoi accepte « tout compte existant », sans aucun filtre
   * d'appartenance (#7852). Un nommé sans participation n'est donc pas un
   * intrus — et l'exclure rendrait la mention entièrement inerte, la
   * notification l'excluant déjà (#20100 bis). C'est une question de produit,
   * laissée ouverte, et ce témoin gèle le régime d'avant le lot.
   */
  it('sert encore un nommé qui n’a AUCUNE participation vivante — conversation publique par son type, régime inchangé', async () => {
    const { io, sent } = collectingIo();
    const prisma = prismaWith([], [], 'public');

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-outsider'],
      readership: { kind: 'room' },
    });

    expect(sent.map((entry) => entry.payload.mentionedUserId)).toEqual(['u-outsider']);
  });

  /**
   * #24377, décision porteur du 2026-12-18 (« ni le texte ni l'alerte ») : un
   * salon de communauté OUVERTE accepte la mention d'un étranger, mais il n'est
   * lisible que par ses participants. Rien de ce salon ne part vers qui ne
   * peut pas le lire : la lisibilité se juge sur le TYPE, jamais sur la portée
   * de mention élargie par la communauté.
   */
  it.each(['group', 'direct'])('ne porte RIEN vers un nommé sans participation dans une conversation « %s »', async (type) => {
    const { io, sent } = collectingIo();
    const prisma = prismaWith([{ id: 'p-carol', userId: 'u-carol' }], [], type);

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-outsider', 'u-carol'],
      readership: { kind: 'room' },
    });

    expect(sent.map((entry) => entry.payload.mentionedUserId)).toEqual(['u-carol']);
  });

  it('se tait entièrement quand la lecture du type de la conversation tombe et qu’un nommé est étranger', async () => {
    const { io, sent } = collectingIo();
    const errors: unknown[] = [];
    const prisma = {
      ...prismaWith([{ id: 'p-carol', userId: 'u-carol' }]),
      conversation: {
        findUnique: jest.fn(async (_args: { where: unknown; select: unknown }): Promise<{ type: string } | null> => {
          throw new Error('conversation read down');
        }),
      },
    };

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-outsider', 'u-carol'],
      readership: { kind: 'room' },
      onError: (error) => errors.push(error),
    });

    expect(sent).toEqual([]);
    expect(errors).toHaveLength(1);
  });

  it('ne relit pas la conversation quand tous les nommés y participent', async () => {
    const { io } = collectingIo();
    const prisma = prismaWith([{ id: 'p-carol', userId: 'u-carol' }]);

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-carol'],
      readership: { kind: 'room' },
    });

    expect(prisma.conversation.findUnique).not.toHaveBeenCalled();
  });

  it('se tait entièrement quand la lecture des participations tombe', async () => {
    const { io, sent } = collectingIo();
    const errors: unknown[] = [];
    const prisma = {
      participant: {
        findMany: jest.fn(async (_args: { where: unknown; select: unknown }): Promise<readonly ParticipantRow[]> => {
          throw new Error('participant read down');
        }),
      },
      conversationShareLink: { findMany: jest.fn(async (_args: { where: unknown; select: unknown }) => []) },
    };

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-bob'],
      readership: { kind: 'room' },
      onError: (error) => errors.push(error),
    });

    expect(sent).toEqual([]);
    expect(errors).toHaveLength(1);
  });

  it('ne lit RIEN quand le seul nommé est l’éditeur lui-même', async () => {
    const { io, sent } = collectingIo();
    const prisma = prismaWith([]);

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-alice'],
      readership: { kind: 'room' },
    });

    expect(sent).toEqual([]);
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });

  it('se tait sur un verdict de lecture INCONNU, sans rien lire', async () => {
    const { io, sent } = collectingIo();
    const prisma = prismaWith([]);

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-bob'],
      readership: { kind: 'unknown' },
    });

    expect(sent).toEqual([]);
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });

  /**
   * La lecture est bornée par les NOMMÉS, pas par la conversation : c'est ce
   * qui rend la garde gratuite sur un fil de mille personnes. Elle passe par le
   * site UNIQUE de la borne (`scanLiveParticipants`), donc le rétrécissement
   * arrive sous un `AND` — jamais étalé à côté de la loi, ce qui écraserait
   * l'`OR` de `bannedAt` (#20020) — et le `take` est la sonde `cap + 1`.
   */
  it('borne sa lecture aux seuls nommés, sous un AND, avec une sonde', async () => {
    const { io } = collectingIo();
    const prisma = prismaWith([{ id: 'p-bob', userId: 'u-bob' }]);

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-bob'],
      readership: { kind: 'room' },
    });

    const args = prisma.participant.findMany.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
      select: Record<string, unknown>;
      take?: number;
    };
    expect(args.where).toMatchObject({ conversationId: 'c-1', isActive: true, AND: [{ userId: { in: ['u-bob'] } }] });
    expect(typeof args.take).toBe('number');
    /**
     * **Le témoin de PROJECTION, et il est ici parce que le TYPE ne peut pas le
     * tenir** : `scanLiveParticipants` prend un `select: Record<string, unknown>`
     * et rend `as Row[]`, donc retirer une colonne compile à zéro erreur. C'est
     * exactement la moitié des appelants que `fileReaderAdmission` déclare
     * « gardés par un TÉMOIN, pas par le type ». Sans `anonymousSession`, le
     * repli de l'id de lien ne se déclenche JAMAIS en production (#20906), et
     * tous les témoins de rendu restent verts.
     */
    expect(args.select).toMatchObject({
      id: true,
      userId: true,
      messageRequestAt: true,
      shareLinkId: true,
      joinedAt: true,
      anonymousSession: { select: { shareLinkId: true } },
    });
  });
});

/**
 * #20897, constat 1 de l'audit adversarial — **BLOQUANT**, et c'est la garde
 * que le premier jet de ce lot avait perdue en déplaçant la règle.
 *
 * `withoutPendingMessageRequests` n'a AUCUNE clause d'activité : elle juge toute
 * ligne `Participant` de la conversation. La faire lire par l'audience VIVANTE a
 * donc changé sa POPULATION, pas son prédicat — et la population perdue existe
 * par des chemins nominaux, `messageRequestAt` n'étant effacé que sur une ligne
 * `isActive: true` (`messageRequests.ts`) alors que `delete-for-me.ts`,
 * `leave.ts` et `participant-ban-core.ts` écrivent `isActive: false` sans y
 * toucher.
 *
 * Le compte, lui, reste parfaitement actif : sa room personnelle est peuplée, et
 * le texte édité entier y arrivait.
 *
 * @jest-environment node
 */
describe('emitMentionCreated — la demande en attente déborde l’audience vivante', () => {
  it('ne porte rien vers quelqu’un dont la ligne porteuse de la demande n’est plus VIVANTE', async () => {
    const { io, sent } = collectingIo();
    // La forme exacte que `DELETE /conversations/:id/for-me` laisse en base :
    // ligne inactive, marque de demande intacte.
    const prisma = prismaWith([
      { id: 'p-bob', userId: 'u-bob', isActive: false, messageRequestAt: PAST },
      { id: 'p-carol', userId: 'u-carol' },
    ]);

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-bob', 'u-carol'],
      readership: { kind: 'room' },
    });

    expect(sent.map((entry) => entry.payload.mentionedUserId)).toEqual(['u-carol']);
  });

  it('ne porte rien vers un banni-mais-actif porteur d’une demande', async () => {
    const { io, sent } = collectingIo();
    const prisma = prismaWith([
      { id: 'p-bob', userId: 'u-bob', isActive: false, messageRequestAt: PAST },
    ]);

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma,
      now: NOW,
      newlyMentionedUserIds: ['u-bob'],
      readership: { kind: 'room' },
    });

    expect(sent).toEqual([]);
  });
});

/**
 * ## `editorUserId` et `announcedSenderId` répondent à DEUX questions (#20970)
 *
 * Les six transports partagent désormais cette unité, et les deux derniers
 * arrivés — les `broadcastNewMessage` du chemin d'ENVOI — ont fait apparaître
 * une distinction que les quatre transports d'ÉDITION ne pouvaient pas
 * montrer : chez eux l'auteur est toujours un inscrit, donc « qui ne doit pas
 * recevoir » et « qui le client doit nommer » sont le même `User.id`.
 *
 * Sur le chemin d'ENVOI ils divergent. Un expéditeur ANONYME n'a aucun
 * `User.id` : la garde d'auto-mention n'a personne à comparer (`editorUserId`
 * vaut `null`, et aucun nommé ne peut l'égaler), pendant que
 * `MentionCreatedEventData.senderId` est REQUIS et que les deux sites y
 * annoncent depuis toujours le `Participant.id` de l'expéditeur.
 *
 * Les confondre coûterait dans les deux sens : poser le `Participant.id` en
 * `editorUserId` ferait comparer un identifiant de participation à des
 * `User.id` — la confusion d'espaces que `messageMentions.ts` documente comme
 * ayant déjà coûté une règle — et annoncer `null` changerait le FIL pour des
 * clients qui lisent ce champ, ce que la rétrocompatibilité interdit.
 */
describe('emitMentionCreated — ce que la charge ANNONCE n’est pas la garde d’auto-mention', () => {
  it('annonce `announcedSenderId` quand l’appelant le dit, sans toucher la garde d’auto-mention', async () => {
    const { io, sent } = collectingIo();

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma: prismaWith([{ id: 'p-bob', userId: 'u-bob' }]),
      now: NOW,
      // L'auteur est anonyme : aucun `User.id` à retenir…
      editorUserId: null,
      // …mais la charge annonce son `Participant.id`, comme les deux sites du
      // chemin d'envoi le faisaient avant de converger ici.
      announcedSenderId: 'p-anonyme',
      newlyMentionedUserIds: ['u-bob'],
      readership: { kind: 'room' },
    });

    expect(sent.map((entry) => entry.payload.senderId)).toEqual(['p-anonyme']);
  });

  /**
   * **Le témoin qui sépare vraiment les deux champs.** Un nommé ÉGAL à ce que
   * la charge annonce, mais DIFFÉRENT de l'auteur, doit être servi : si un
   * seul champ gouvernait les deux questions, il serait pris pour l'auteur et
   * perdrait sa mention. C'est la forme du défaut qu'une fusion des deux
   * champs produirait, et elle est invisible tant que les deux valeurs
   * coïncident — c'est-à-dire sur les quatre transports d'ÉDITION.
   */
  it('sert un nommé égal à l’identité ANNONCÉE mais distinct de l’auteur', async () => {
    const { io, sent } = collectingIo();

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma: prismaWith([{ id: 'p-relais', userId: 'u-relais' }]),
      now: NOW,
      editorUserId: 'u-alice',
      announcedSenderId: 'u-relais',
      newlyMentionedUserIds: ['u-relais'],
      readership: { kind: 'room' },
    });

    expect(sent.map((entry) => entry.payload.mentionedUserId)).toEqual(['u-relais']);
  });

  /**
   * Ni auteur ni identité annoncée ⇒ **rien ne part**, le même arbitrage FERMÉ
   * que `readership.kind === 'unknown'` prend sur la même charge. Fabriquer une
   * chaîne vide livrerait aux trois clients un expéditeur qui n'existe pas, sur
   * un champ que `MentionCreatedEventData` déclare présent.
   */
  it('n’émet RIEN quand l’appelant ne sait ni qui écrit ni qui annoncer', async () => {
    const { io, sent } = collectingIo();

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma: prismaWith([{ id: 'p-bob', userId: 'u-bob' }]),
      now: NOW,
      editorUserId: null,
      newlyMentionedUserIds: ['u-bob'],
      readership: { kind: 'room' },
    });

    expect(sent).toEqual([]);
  });

  /**
   * **Le trou que l'audit adversarial de #20970 a mesuré dans ce lot.** Le
   * repli était écrit `announcedSenderId === null` sous un commentaire qui
   * parlait de « fabriquer une chaîne vide » : la chaîne vide passait donc,
   * sous une prose qui affirmait le contraire.
   */
  it('traite une identité annoncée VIDE comme absente — rien ne part', async () => {
    const { io, sent } = collectingIo();

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma: prismaWith([{ id: 'p-bob', userId: 'u-bob' }]),
      now: NOW,
      editorUserId: null,
      announcedSenderId: '',
      newlyMentionedUserIds: ['u-bob'],
      readership: { kind: 'room' },
    });

    expect(sent).toEqual([]);
  });

  /**
   * La garde de VÉRACITÉ des deux blocs dépliés du chemin d'ENVOI
   * (`if (targetUserId && …)`), que la convergence avait laissée tomber. Aucun
   * résolveur ne rend d'id vide aujourd'hui : c'est un piège désarmé, pas une
   * panne — et le dépôt ne laisse pas un piège armé au motif que personne n'a
   * marché dessus (cycle 84).
   */
  it('n’adresse pas une room composée sur un nommé VIDE', async () => {
    const { io, sent } = collectingIo();

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma: prismaWith([{ id: 'p-bob', userId: 'u-bob' }]),
      now: NOW,
      newlyMentionedUserIds: ['', 'u-bob'],
      readership: { kind: 'room' },
    });

    expect(sent.map((entry) => entry.room)).toEqual(['user:u-bob']);
  });

  it('garde l’auto-mention sur `editorUserId`, jamais sur l’identité annoncée', async () => {
    const { io, sent } = collectingIo();

    await emitMentionCreated({
      ...baseParams,
      io,
      prisma: prismaWith([{ id: 'p-alice', userId: 'u-alice' }]),
      now: NOW,
      editorUserId: 'u-alice',
      announcedSenderId: 'p-autre-chose',
      newlyMentionedUserIds: ['u-alice'],
      readership: { kind: 'room' },
    });

    expect(sent).toEqual([]);
  });
});
