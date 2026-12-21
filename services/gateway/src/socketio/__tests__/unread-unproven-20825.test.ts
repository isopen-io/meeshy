/**
 * #20825 — un compteur de non-lus FAIL-OPEN n'est pas une vérité.
 *
 * Les deux lois de comptage retombent sur des zéros plausibles quand la base
 * ne répond pas, et c'est le bon réflexe d'AFFICHAGE. Mais quatre émetteurs de
 * `conversation:unread-updated` servaient ce repli comme une mesure, sur un
 * événement que les deux clients recopient AUTORITAIREMENT : pastille éteinte,
 * pastille d'icône d'app décrémentée côté iOS, surcharge optimiste effacée
 * côté web — et rien ne le répare, la liste web tournant en
 * `staleTime: Infinity`.
 *
 * Ce fichier tient la moitié que les témoins existants ne pouvaient pas voir :
 * la forme RÉELLE de l'échec est une promesse RÉSOLUE à des zéros, jamais un
 * rejet.
 *
 * @jest-environment node
 */

import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, it, expect, jest } from '@jest/globals';

import { broadcastReadStatus } from '../broadcastReadStatus';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import { makeChainableIO } from '../../__tests__/helpers/chainable-io';
import { measureUnreadCounts } from '../../services/unreadCountsCore';
import { measureUnreadCount } from '../../services/unreadCountOfParticipant';
import { blankOutNonCode, walk } from '../../__tests__/detached-promise-catch-sweep';

const CONVERSATION_ID = '507f1f77bcf86cd799439012';
const ACTOR_USER_ID = '507f1f77bcf86cd799439077';
const ACTOR_PARTICIPANT_ID = '507f1f77bcf86cd799439066';

describe('la loi de comptage DIT quand elle n\'a rien prouvé (#20825)', () => {
  it('measureUnreadCounts rend le repli de zéros ET `complete: false` quand la lecture tombe', async () => {
    const prisma = {
      message: { findMany: jest.fn<any>().mockRejectedValue(new Error('replica set election')) },
    } as any;

    const measured = await measureUnreadCounts(prisma, CONVERSATION_ID, [
      { id: 'p-1', floorMs: 1, hiddenMessageIds: null },
      { id: 'p-2', floorMs: 2, hiddenMessageIds: null },
    ]);

    // Le repli d'affichage est INCHANGÉ — mêmes clés, à zéro. C'est ce que les
    // lectures REST veulent, et le retirer aurait cassé quatre appelants.
    expect([...measured.counts]).toEqual([['p-1', 0], ['p-2', 0]]);
    // Ce qui est neuf : le repli ne se fait plus passer pour une mesure.
    expect(measured.complete).toBe(false);
  });

  it('measureUnreadCount ne prouve rien quand la ligne de participation est introuvable', async () => {
    const prisma = {
      conversationReadCursor: { findUnique: jest.fn<any>().mockResolvedValue(null) },
      participant: { findFirst: jest.fn<any>().mockResolvedValue(null) },
    } as any;

    const measured = await measureUnreadCount(prisma, ACTOR_PARTICIPANT_ID, CONVERSATION_ID);

    // Un participant introuvable n'est pas la PREUVE que le lecteur a tout lu :
    // c'est une anomalie, et le seul émetteur de ce chemin vient précisément
    // d'écrire le curseur de ce participant-là.
    expect(measured).toEqual({ count: 0, complete: false });
  });

  it('measureUnreadCount PROUVE un vrai zéro — le silence est réservé à l\'ignorance', async () => {
    const prisma = {
      conversationReadCursor: { findUnique: jest.fn<any>().mockResolvedValue(null) },
      participant: {
        findFirst: jest.fn<any>().mockResolvedValue({ id: ACTOR_PARTICIPANT_ID, userId: ACTOR_USER_ID, joinedAt: null }),
      },
      // Les DEUX tables du masquage personnel, nommées (#20873). Ce harnais
      // portait `personalHistoryHiding` — un modèle qui n'existe NULLE PART
      // dans le dépôt : la lecture du masquage levait donc un `TypeError` à
      // chaque appel, la porte de COURTOISIE l'avalait, et ce témoin
      // certifiait `complete: true` sur un compte dont une des deux lectures
      // n'avait jamais conclu. C'est le défaut de #20873, gelé par le témoin
      // même qui s'intitule « le silence est réservé à l'ignorance ».
      userConversationPreferences: { findFirst: jest.fn<any>().mockResolvedValue(null) },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      message: { findMany: jest.fn<any>().mockResolvedValue([]), count: jest.fn<any>().mockResolvedValue(0) },
    } as any;

    const measured = await measureUnreadCount(prisma, ACTOR_PARTICIPANT_ID, CONVERSATION_ID);

    expect(measured).toEqual({ count: 0, complete: true });
  });
});

function readStatusDeps(measured: { count: number; complete: boolean }) {
  const io = makeChainableIO();
  return {
    io,
    deps: {
      io,
      prisma: {
        conversationReadCursor: { findUnique: jest.fn<any>().mockResolvedValue(null) },
        participant: { findMany: jest.fn<any>().mockResolvedValue([]) },
      },
      readStatusService: {
        getLatestMessageSummary: jest.fn<any>().mockResolvedValue({ lastMessageId: 'm1' }),
        measureUnreadCount: jest.fn<any>().mockResolvedValue(measured),
      },
      privacyPreferencesService: { readersWithholdingTrace: async () => new Set<string>(), shouldShowReadReceipts: jest.fn<any>().mockResolvedValue(false) },
    } as any,
    args: {
      conversationId: CONVERSATION_ID,
      participantId: ACTOR_PARTICIPANT_ID,
      userId: ACTOR_USER_ID,
      isAnonymous: false,
      type: 'read' as const,
    },
  };
}

/**
 * LE GRAIN DU VERDICT, et les zéros que personne n'a comptés.
 *
 * Deux constats de l'audit adversarial, tenus par le même harnais parce
 * qu'ils vivent dans la même boucle :
 *
 * - le verdict doit être PAR CONVERSATION (l'instantané porte toutes celles du
 *   lecteur, sans borne — 118 mesurées en production) ;
 * - une conversation DEMANDÉE dont aucune participation ne résout ne contribue
 *   AUCUN verdict, donc l'ancien `every(Boolean)` CERTIFIAIT le zéro que le
 *   pré-remplissage y avait mis — et dans l'instantané, un zéro certifié vaut
 *   `bridge: null`, c'est-à-dire l'effacement du pont d'une conversation jamais
 *   comptée. La classe de mensonge exacte que ce lot ferme, blanchie par lui.
 */
describe('measureUnreadCountsForUser — le verdict est par CONVERSATION (#20825)', () => {
  const service = async (prisma: unknown) => {
    const { MessageReadStatusService } = await import('../../services/MessageReadStatusService');
    return new MessageReadStatusService(prisma as never);
  };

  /** Une base où `conv-b` fait tomber le comptage et `conv-a` répond. */
  function prismaWhereOneConversationFalls() {
    return {
      participant: {
        findMany: jest.fn<any>().mockResolvedValue([
          { id: 'p-a', userId: 'u-1', conversationId: 'conv-a', joinedAt: null },
          { id: 'p-b', userId: 'u-1', conversationId: 'conv-b', joinedAt: null },
        ]),
      },
      conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]) },
      userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      message: {
        findMany: jest.fn<any>(async (args: any) =>
          args?.where?.conversationId === 'conv-b' ? Promise.reject(new Error('election')) : []
        ),
      },
    };
  }

  it('ne tait QUE la conversation tombée', async () => {
    const measured = await (await service(prismaWhereOneConversationFalls()))
      .measureUnreadCountsForUser('u-1', ['conv-a', 'conv-b']);

    expect(measured.complete).toBe(false);
    expect([...measured.unproven]).toEqual(['conv-b']);
  });

  it('ne CERTIFIE pas le zéro d\'une conversation dont aucune participation ne résout', async () => {
    const prisma = {
      participant: {
        findMany: jest.fn<any>().mockResolvedValue([
          { id: 'p-a', userId: 'u-1', conversationId: 'conv-a', joinedAt: null },
        ]),
      },
      conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]) },
      userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      message: { findMany: jest.fn<any>().mockResolvedValue([]) },
    };

    const measured = await (await service(prisma)).measureUnreadCountsForUser('u-1', ['conv-a', 'conv-b']);

    // `conv-b` porte bien un zéro dans la carte — c'est le repli d'affichage,
    // et les lectures REST en ont besoin. Ce qui change est qu'il n'est plus
    // PROUVÉ.
    expect(measured.counts.get('conv-b')).toBe(0);
    expect([...measured.unproven]).toEqual(['conv-b']);
  });

  it('CERTIFIE tout quand tout a répondu — le silence est réservé à l\'ignorance', async () => {
    const prisma = {
      participant: {
        findMany: jest.fn<any>().mockResolvedValue([
          { id: 'p-a', userId: 'u-1', conversationId: 'conv-a', joinedAt: null },
        ]),
      },
      conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]) },
      userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      message: { findMany: jest.fn<any>().mockResolvedValue([]) },
    };

    const measured = await (await service(prisma)).measureUnreadCountsForUser('u-1', ['conv-a']);

    expect(measured).toMatchObject({ complete: true });
    expect([...measured.unproven]).toEqual([]);
  });
});

function readStatusDepsWithReceipts(measured: { count: number; complete: boolean }) {
  const io = makeChainableIO();
  return {
    io,
    deps: {
      io,
      prisma: {
        conversationReadCursor: {
          findUnique: jest.fn<any>().mockResolvedValue({
            lastReadAt: new Date('2026-11-28T10:00:00.000Z'),
            lastReadMessageCreatedAt: new Date('2026-11-28T09:59:00.000Z'),
          }),
        },
        participant: { findMany: jest.fn<any>().mockResolvedValue([]) },
      },
      readStatusService: {
        getLatestMessageSummary: jest.fn<any>().mockResolvedValue({
          messageId: 'm1', totalMembers: 2, deliveredCount: 2, readCount: 1, readByAllAt: null,
        }),
        measureUnreadCount: jest.fn<any>().mockResolvedValue(measured),
      },
      // Le DISCRIMINANT : avec les accusés visibles, l'éventail de pairs et la
      // copie de l'ACTEUR partent. Sans eux, la fonction sort par son chemin
      // anticipé et ce médium n'existe pas — c'est la seule différence entre
      // ce harnais et celui d'au-dessus, et c'est elle qui rendait le défaut
      // invisible au premier jet du lot.
      privacyPreferencesService: { readersWithholdingTrace: async () => new Set<string>(), shouldShowReadReceipts: jest.fn<any>().mockResolvedValue(true) },
    } as any,
    args: {
      conversationId: CONVERSATION_ID,
      participantId: ACTOR_PARTICIPANT_ID,
      userId: ACTOR_USER_ID,
      isAnonymous: false,
      type: 'read' as const,
    },
  };
}

/**
 * Le MÉDIUM VOISIN (constat bloquant de l'audit adversarial de #20825).
 *
 * `conversation:unread-updated` était tu, et le même `unreadCount` partait
 * quinze lignes plus bas vers la MÊME room, dans la copie de l'ACTEUR de
 * `read-status:updated` : `{ ...peerPayload, ...actorReadSync }`. iOS l'y
 * applique par deux puits, dont celui qui recalcule la pastille d'icône d'app,
 * et sa garde — `lastReadAt` ET `unreadCount` présents — est REMPLIE dans le
 * cas non prouvé, les deux lectures étant indépendantes : le curseur est lu,
 * seul le comptage tombe.
 *
 * > Une protection de VALEUR se mesure sur tout ce que la charge TRANSPORTE
 * > (leçon 275). Le lot avait rangé son verdict À CÔTÉ de `sync` pour ne rien
 * > ajouter sur le fil, sans demander si ce qui était DÉJÀ dans `sync` était
 * > encore vrai.
 */
describe('broadcastReadStatus — le médium voisin porte le même zéro (#20825)', () => {
  it('ne met AUCUN arriéré dans la copie de l\'acteur de `read-status:updated` quand il n\'est pas prouvé', async () => {
    const { io, deps, args } = readStatusDepsWithReceipts({ count: 0, complete: false });

    await broadcastReadStatus(deps, args);

    const towardActor = io
      ._sendsFor('read-status:updated')
      .filter((send) => send.rooms.includes(`user:${ACTOR_USER_ID}`));
    expect(towardActor.some((send) => (send.payload as any).unreadCount !== undefined)).toBe(false);
  });

  it('l\'acteur reçoit quand même le reçu — il cesse d\'être EXCLU de l\'éventail des pairs', async () => {
    const { io, deps, args } = readStatusDepsWithReceipts({ count: 0, complete: false });

    await broadcastReadStatus(deps, args);

    // `exceptRooms` suivait la même valeur : retirer la copie personnelle sans
    // cela aurait fait perdre à l'acteur l'événement ENTIER.
    expect(io._exceptsFor('read-status:updated')).not.toContain(`user:${ACTOR_USER_ID}`);
  });

  it('porte l\'arriéré dans la copie de l\'acteur quand il est MESURÉ', async () => {
    const { io, deps, args } = readStatusDepsWithReceipts({ count: 4, complete: true });

    await broadcastReadStatus(deps, args);

    const towardActor = io
      ._sendsFor('read-status:updated')
      .filter((send) => send.rooms.includes(`user:${ACTOR_USER_ID}`));
    expect(towardActor.some((send) => (send.payload as any).unreadCount === 4)).toBe(true);
  });
});

describe('broadcastReadStatus — un arriéré non prouvé ne vide pas la pastille de l\'acteur (#20825)', () => {
  it('n\'émet AUCUN `conversation:unread-updated` quand la mesure de l\'arriéré n\'a rien prouvé', async () => {
    const { io, deps, args } = readStatusDeps({ count: 0, complete: false });

    await broadcastReadStatus(deps, args);

    expect(io._sendsFor('conversation:unread-updated')).toHaveLength(0);
  });

  it('émet l\'arriéré quand il est MESURÉ, y compris nul', async () => {
    const { io, deps, args } = readStatusDeps({ count: 0, complete: true });

    await broadcastReadStatus(deps, args);

    // Pas de clé `bridge` : sans constructeur de pont, ce site DÉCLARE qu'il
    // n'a pas calculé (`bridgeNotComputed`, cycle 63) — et c'est le seul
    // silence légitime du champ. Ce que ce témoin prouve est que le COMPTEUR,
    // lui, part quand il est mesuré.
    expect(io._payloadFor('conversation:unread-updated')).toEqual({
      conversationId: CONVERSATION_ID,
      unreadCount: 0,
    });
  });
});

/**
 * L'INSTANTANÉ DE RECONNEXION — numériquement le pire des quatre.
 *
 * Il porte TOUTES les conversations du lecteur, donc servir ses zéros de repli
 * efface le pont de chacune d'un coup, à chaque bascule réseau, retour
 * d'arrière-plan ou déploiement : l'incident exact que les cycles 62-63 ont été
 * écrits pour fermer, rentré par la couche du compteur.
 *
 * ─── Pourquoi la méthode est appelée sur un `this` FABRIQUÉ ─────────────────
 *
 * `_emitUnreadCountsSnapshot` ne lit que trois collaborateurs de son hôte
 * (`prisma`, `readStatusService`, `bridgeService`) : la PRODUCTION est exercée
 * telle quelle, sans construire un manager entier. Et c'est ce qui permet au
 * témoin de vivre ici plutôt que dans `MeeshySocketIOManager.test.ts`, un
 * fichier de 8 151 lignes que le budget de taille interdit d'agrandir — « on
 * extrait d'abord, on ajoute ensuite ». Ce n'est PAS une copie de la méthode :
 * c'est la méthode, avec ses dépendances injectées.
 */
describe('_emitUnreadCountsSnapshot — un instantané non prouvé n\'efface rien (#20825)', () => {
  function snapshotHost(measured: {
    counts: Map<string, number>;
    complete: boolean;
    unproven?: ReadonlySet<string>;
  }) {
    const withVerdict = {
      ...measured,
      unproven: measured.unproven ?? (measured.complete ? new Set<string>() : new Set(measured.counts.keys())),
    };
    const socket = { emit: jest.fn<any>() };
    const host = {
      prisma: {
        participant: {
          findMany: jest.fn<any>().mockResolvedValue([{ conversationId: 'conv-a' }, { conversationId: 'conv-b' }]),
        },
        conversation: {
          findMany: jest.fn<any>().mockResolvedValue([
            { id: 'conv-a', lastMessageAt: null },
            { id: 'conv-b', lastMessageAt: null },
          ]),
        },
      },
      readStatusService: { measureUnreadCountsForUser: jest.fn<any>().mockResolvedValue(withVerdict) },
      bridgeService: { buildBridgeData: jest.fn<any>().mockResolvedValue(new Map()) },
    };
    return { socket, host };
  }

  const run = async (host: unknown, socket: unknown) =>
    (MeeshySocketIOManager.prototype as any)._emitUnreadCountsSnapshot.call(host, socket, 'reader-1', false);

  it('n\'émet AUCUN compteur quand la mesure n\'a rien prouvé', async () => {
    const { socket, host } = snapshotHost({ counts: new Map([['conv-a', 0], ['conv-b', 0]]), complete: false });

    await run(host, socket);

    expect(socket.emit).not.toHaveBeenCalled();
  });

  it('sert les conversations PROUVÉES et tait les autres — le grain est la conversation', async () => {
    // Le verdict global aurait tu les 117 prouvées pour une tombée, à l'instant
    // exact (déploiement, élection de réplica) où le taux d'échec monte ET où
    // tout le monde se reconnecte. Constat de l'audit adversarial.
    const { socket, host } = snapshotHost({
      counts: new Map([['conv-a', 3], ['conv-b', 0]]),
      complete: false,
      unproven: new Set(['conv-b']),
    });

    await run(host, socket);

    expect(socket.emit).toHaveBeenCalledTimes(1);
    expect(socket.emit).toHaveBeenCalledWith(
      'conversation:unread-updated',
      expect.objectContaining({ conversationId: 'conv-a', unreadCount: 3 })
    );
  });

  /**
   * #20983 — la CHAÎNE, de la ligne bannie au silence, en un seul témoin.
   *
   * Les deux maillons sont gardés séparément : `measureUnreadCountsForUser`
   * ne PROUVE pas une conversation dont la participation est bannie
   * (`unread-banned-participation-20983.test.ts`), et l'instantané ne sert que
   * les prouvées (le témoin juste au-dessus). Rien ne gardait leur COMPOSITION,
   * et c'est elle que le défaut exerçait : un membre banni-mais-actif recevait
   * sa pastille ET son pont ✦ — jusqu'à deux NOMS d'auteurs, un compte de
   * messages et des comptes de médias — à chaque reconnexion.
   *
   * Ici le `readStatusService` est le VRAI : seule la base est doublée. C'est
   * ce qui distingue ce témoin des autres de ce fichier, qui injectent un
   * verdict déjà fabriqué — et c'est la seule forme qui puisse tomber si l'un
   * des deux maillons cède.
   */
  it('#20983 — une participation BANNIE ne produit ni pastille ni pont, de bout en bout', async () => {
    const banni = new Date('2026-11-01T00:00:00.000Z');
    const participantFindMany = jest.fn<any>(async ({ where }: any) =>
      // Les DEUX lectures passent par cette table : celle de l'instantané
      // (toutes les conversations du lecteur) et celle de la mesure (bornée
      // par `conversationId: { in: … }`). Le double les distingue par leur
      // `where`, comme la base le ferait.
      where?.conversationId
        ? [
            { id: 'p-live', userId: 'reader-1', conversationId: 'conv-live', joinedAt: null },
            { id: 'p-banned', userId: 'reader-1', conversationId: 'conv-banned', joinedAt: null, bannedAt: banni },
          ]
        : [{ conversationId: 'conv-live' }, { conversationId: 'conv-banned' }]
    );
    const socket = { emit: jest.fn<any>() };
    const prisma = {
      participant: { findMany: participantFindMany, findFirst: jest.fn<any>().mockResolvedValue(null) },
      conversation: {
        findMany: jest.fn<any>().mockResolvedValue([
          { id: 'conv-live', lastMessageAt: null },
          { id: 'conv-banned', lastMessageAt: null },
        ]),
      },
      conversationReadCursor: {
        findMany: jest.fn<any>().mockResolvedValue([]),
        findUnique: jest.fn<any>().mockResolvedValue(null),
      },
      userConversationPreferences: {
        findFirst: jest.fn<any>().mockResolvedValue(null),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      message: {
        // Des messages d'un TIERS dans les deux fils : sans eux, « rien n'est
        // émis pour la bannie » serait vrai parce qu'il n'y a rien à compter.
        findMany: jest.fn<any>().mockResolvedValue([
          { id: 'm-1', createdAt: new Date('2026-11-02T10:00:00.000Z'), senderId: 'p-someone-else' },
        ]),
        count: jest.fn<any>().mockResolvedValue(4),
      },
    };
    const { MessageReadStatusService } = await import('../../services/MessageReadStatusService');
    const host = {
      prisma,
      readStatusService: new MessageReadStatusService(prisma as never),
      bridgeService: { buildBridgeData: jest.fn<any>().mockResolvedValue(new Map()) },
    };

    await run(host, socket);

    // La vivante est servie — sans cette moitié le témoin passerait pour un
    // instantané devenu muet pour tout le monde.
    expect(socket.emit).toHaveBeenCalledWith(
      'conversation:unread-updated',
      expect.objectContaining({ conversationId: 'conv-live' })
    );
    // La bannie ne reçoit RIEN : ni compteur, ni pont.
    expect(socket.emit).not.toHaveBeenCalledWith(
      'conversation:unread-updated',
      expect.objectContaining({ conversationId: 'conv-banned' })
    );
    expect(socket.emit).toHaveBeenCalledTimes(1);
  });

  it('émet un compteur par conversation quand la mesure est COMPLÈTE', async () => {
    const { socket, host } = snapshotHost({ counts: new Map([['conv-a', 2], ['conv-b', 0]]), complete: true });

    await run(host, socket);

    // Le témoin exerce bien le chemin nominal — sans quoi « rien n'est émis »
    // au-dessus serait vrai pour n'importe quelle raison.
    expect(socket.emit).toHaveBeenCalledTimes(2);
  });
});

/**
 * Le CLIQUET — parce qu'un cinquième émetteur arrivera.
 *
 * Son discriminant est DÉRIVÉ, pas choisi : « qui émet
 * `CONVERSATION_UNREAD_UPDATED` ? » est une propriété du dépôt, là où
 * « qui appelle telle fonction ? » ne mesurerait que la popularité d'un idiome
 * (leçon du cycle 107, dont le balayage fut JETÉ plutôt que gelé).
 *
 * La source est DÉPOUILLÉE de ses commentaires avant d'être jugée : trois
 * fichiers du dépôt ne NOMMENT cet événement que dans une prose — un
 * doc-comment d'`AuthHandler` qui explique quelle room l'émetteur adresse, et
 * deux qui DÉLÈGUENT au fan-out. Les compter aurait fabriqué trois faux
 * émetteurs, et la leçon de #20808 est exactement celle-là : une loi écrite en
 * commentaire passe une recherche par sous-chaîne.
 */
/**
 * ─── Ce que ce cliquet ne prouve PAS, et il faut l'écrire ───────────────────
 *
 * Il voit la LECTURE du verdict, jamais son OBÉISSANCE. Mesuré : retirer la
 * garde `if (!measured.complete) return;` du fan-out laisse ce balayage VERT,
 * parce que le nom du lecteur reste dans le fichier. Ce sont les quatre témoins
 * de comportement de ce lot qui tiennent l'obéissance, un par émetteur ; le
 * cliquet, lui, garde la seule propriété qu'un texte peut garder — qu'un
 * cinquième émetteur ne puisse pas naître SANS avoir vu la question. Un témoin
 * dont la limite n'est pas écrite se lit comme une garde complète.
 *
 * Deux limites de plus, relevées par l'audit adversarial du lot :
 *
 * - **une DÉCLARATION suffit**, pas même une lecture : `broadcastReadStatus`
 *   déclare `measureUnreadCount(` comme MEMBRE de son interface de
 *   collaborateur, donc ramener son APPEL à la projection laisserait ce
 *   balayage vert. C'est un cran sous la limite ci-dessus ;
 * - **le grain est le FICHIER.** Un cinquième émetteur ajouté dans un fichier
 *   déjà conforme n'est jamais interrogé — et `MeeshySocketIOManager.ts` fait
 *   119 Ko pour un seul émetteur. Le discriminant juste serait le SITE
 *   d'émission ; l'écrire ici coûte moins que de le découvrir au prochain lot.
 */
const VERDICT_READERS = [
  'measureUnreadCount',
  'measureUnreadCountsForParticipants',
  'measureUnreadCountsForUser',
];

/**
 * Les émetteurs qui ne LISENT aucun compteur, avec leur raison ÉCRITE.
 *
 * `mark-unread` rembobine le curseur et sert `unreadCount: 1` — une valeur
 * qu'il POSE, pas qu'il mesure. Il n'y a pas de verdict à consulter, et lui
 * demander d'en consulter un serait du théâtre.
 */
const NO_COUNT_READ: Record<string, string> = {
  'routes/conversations/messages-read-status.ts':
    'mark-unread POSE `unreadCount: 1` (rembobinage), il ne lit aucun compteur',
};

describe('tout émetteur de `conversation:unread-updated` consulte un verdict (#20825)', () => {
  const root = join(__dirname, '..', '..');

  const emitters = walk(root)
    .filter((file) => file.endsWith('.ts'))
    .map((file) => ({ file, code: blankOutNonCode(readFileSync(file, 'utf8')) }))
    .filter(({ code }) => /CONVERSATION_UNREAD_UPDATED/.test(code))
    .map(({ file, code }) => ({ path: file.slice(root.length + 1).split('\\').join('/'), code }));

  it('voit bien des émetteurs — un balayage vide passerait au vert', () => {
    expect(emitters.length).toBeGreaterThanOrEqual(4);
  });

  it('écarte les fichiers qui ne NOMMENT l\'événement que dans un commentaire', () => {
    const paths = emitters.map((e) => e.path);
    // `AuthHandler` l'explique dans un doc-comment de room ; `postMessageSyncFanOut`
    // délègue au fan-out et le raconte dans le sien. Aucun des deux n'émet.
    expect(paths).not.toContain('socketio/handlers/AuthHandler.ts');
    expect(paths).not.toContain('socketio/postMessageSyncFanOut.ts');
  });

  it('chaque émetteur consulte un verdict, ou déclare pourquoi il n\'a rien à mesurer', () => {
    const sansVerdict = emitters
      .filter(({ path, code }) => !VERDICT_READERS.some((reader) => code.includes(reader)) && !(path in NO_COUNT_READ))
      .map(({ path }) => path);

    expect(sansVerdict).toEqual([]);
  });
});
