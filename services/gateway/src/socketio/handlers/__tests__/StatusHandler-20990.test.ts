/**
 * #20990 — la frappe ne charge plus la table de participation ENTIÈRE, et une
 * lecture qui n'a rien prouvé ne DIFFUSE plus.
 *
 * Deux défauts sur le même site, et le second n'était pas dans l'issue.
 *
 * **Le COÛT.** `_getBlockedSocketIdsInRoom` lisait tous les participants actifs
 * de la conversation, sans borne, puis intersectait en mémoire avec
 * `connectedUsers` — et il est appelé sur TROIS chemins, dont `typing:stop`,
 * que rien n'étrangle. Dans le salon GLOBAL, une seule personne qui tape
 * chargeait la table entière. La borne n'est pas une troncature : c'est la
 * MÊME question, posée directement à la base.
 *
 * **Le VERDICT.** La liste rendue est un REFUS — les sockets à TAIRE. Une
 * lecture tombée s'écrasait en `[]`, indiscernable de « personne n'est
 * refusé », donc une diffusion de frappe vers des lecteurs que la loi des
 * cercles (#14107, MSG-05) et le blocage bidirectionnel refusent. Un `string[]`
 * ne pouvait pas dire les deux phrases ; un type somme les sépare, et le
 * compilateur oblige les trois appelants à répondre.
 *
 * **Et les deux moitiés ne tombent PAS sous la même mutation — il faut le dire.**
 * Les témoins de BORNE rougissent en révertant le lot. Ceux du VERDICT ne
 * peuvent pas : la lecture d'avant n'avait AUCUNE borne, donc elle ne pouvait
 * pas être incomplète, et une lecture tombée y LEVAIT — ce qui abortait le
 * gestionnaire entier, donc ne diffusait rien non plus. Le verdict ne répare
 * donc pas un défaut ancien : **il garde le danger que la borne vient de
 * créer**, et sa mutation discriminante est le retrait du `if (!scan.complete)`,
 * pas un revert. Un témoin qui passe des deux côtés en se présentant comme la
 * preuve d'un correctif est pire qu'absent (leçon du jour, #20991).
 *
 * **Pourquoi fail-CLOSED aux deux polarités, mesuré et non supposé.** Taire un
 * `typing:stop` laisse une pastille fantôme — mais les TROIS clients la
 * périment seuls au bout de 15 s (web `TYPING_SAFETY_TIMEOUT_MS`, iOS
 * `typingSafetyTimeout`, Android `ChatViewModel.TYPING_TIMEOUT_MS` = 5 s sur
 * l'écran de conversation — la constante `TYPING_SAFETY_TIMEOUT_MS` d'Android
 * gouverne la LISTE, et la citer pour la pastille du fil était faux, une
 * constante citée étant une affirmation, constat C8), et le
 * doc-comment de `retractTypingIn` nomme déjà ce filet. Le pire cas d'un refus
 * est donc BORNÉ à quinze secondes ; celui d'une fuite de frappe vers un
 * lecteur que le cercle refuse ne l'est pas.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

const mockNormalizeConversationId = jest.fn() as jest.Mock<any>;
const mockGetConnectedUser = jest.fn() as jest.Mock<any>;
const mockValidateSocketEvent = jest.fn() as jest.Mock<any>;
const mockResolveParticipant = jest.fn() as jest.Mock<any>;

jest.mock('../../utils/socket-helpers', () => ({
  normalizeConversationId: (...args: unknown[]) => mockNormalizeConversationId(...args),
  getConnectedUser: (...args: unknown[]) => mockGetConnectedUser(...args),
}));

jest.mock('../../utils/participant-resolver', () => ({
  resolveParticipant: (...args: unknown[]) => mockResolveParticipant(...args),
}));

jest.mock('../../../middleware/validation.js', () => ({
  validateSocketEvent: (...args: unknown[]) => mockValidateSocketEvent(...args),
}));

jest.mock('../../../validation/socket-event-schemas.js', () => ({
  SocketTypingSchema: {},
}));

jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: {
    child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
  },
}));

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { LIVE_AUDIENCE_SCAN_CAP } from '../../conversationAudienceRooms';
import {
  CONV_ID,
  SOCKET_ID,
  USER_ID,
  makeConnectedUsers,
  makeHandler,
  makePrisma,
  makeRoomIo,
  makeSocket,
} from './status-handler-fixtures';

const DB_USER = { id: USER_ID, username: 'alice', firstName: null, lastName: null, displayName: 'Alice' };

/**
 * Les identifiants que la requête NOMME — la borne, lue là où elle vit.
 *
 * Depuis #21083 la clause de borne est une DISJONCTION : elle nomme les
 * connexions par `userId` et la ligne du frappeur par son `id`, sans quoi la
 * ligne d'un invité de lien ne peut pas revenir. Le témoin de CARDINALITÉ n'en
 * dépend pas — il compte les identifiants demandés, pas la forme qui les
 * porte — donc il lit la borne par ce dépouillement plutôt que par un chemin
 * d'accès littéral.
 */
const boundedKeysOf = (query: any): string[] | undefined => {
  const clause = query?.where?.AND?.[0];
  const branches: any[] = Array.isArray(clause?.OR) ? clause.OR : [clause];
  return branches.map((branch) => branch?.userId?.in).find(Array.isArray);
};

/** Les ids rendus par une conversation de `members` membres, dont `online` connectés. */
const roomOf = (members: number, online: number) => {
  const ids = Array.from({ length: members }, (_, i) => `member-${i}`);
  const connectedUsers = makeConnectedUsers();
  ids.slice(0, online).forEach((id) =>
    connectedUsers.set(id, { id, socketId: `socket-${id}`, isAnonymous: false, language: 'fr', resolvedLanguages: [] }));
  return { ids, connectedUsers };
};

describe('#20990 — la lecture de l’audience de frappe est bornée par les CONNEXIONS', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNormalizeConversationId.mockResolvedValue(CONV_ID);
    mockValidateSocketEvent.mockReturnValue({ success: true, data: { conversationId: CONV_ID } });
    mockGetConnectedUser.mockReturnValue({
      user: { id: USER_ID, isAnonymous: false, socketId: SOCKET_ID, language: 'fr', resolvedLanguages: [] },
      realUserId: USER_ID,
    });
    mockResolveParticipant.mockResolvedValue({
      participantId: 'participant-1', userId: USER_ID, isAnonymous: false, displayName: 'Alice',
    });
  });

  it('ne demande PAS les N membres quand seuls M OCCUPENT la room (M ≪ N)', async () => {
    // Le témoin de cardinalité que l'issue demande. 500 membres, 3 occupants :
    // la requête nomme 4 identifiants (les 3 occupants plus le frappeur), pas 500.
    //
    // **#21081 a déplacé la BORNE sans toucher à la propriété que ce témoin
    // garde.** Elle portait sur `connectedUsers` — les connexions de CE nœud —
    // et porte sur les occupants de la ROOM, qui est la même quantité à
    // l'échelle de la grappe. `connectedUsers` est donc laissée VOLONTAIREMENT
    // peuplée de 50 comptes qui n'occupent PAS la room : la borne doit suivre
    // la room, et un code qui lirait encore la carte de processus nommerait 51
    // identifiants ici.
    const occupants = ['member-0', 'member-1', 'member-2'];
    const { connectedUsers } = roomOf(500, 50);
    const participantFindMany = jest.fn<any>().mockResolvedValue([]);
    const prisma = makePrisma({
      user: { findUnique: jest.fn<any>().mockResolvedValue(DB_USER) },
      participant: { findMany: participantFindMany },
    });
    const handler = makeHandler({ prisma, connectedUsers, io: makeRoomIo(occupants) });

    await handler.handleTypingStart(makeSocket(), { conversationId: CONV_ID });

    const asked = boundedKeysOf(participantFindMany.mock.calls[0]?.[0]);
    expect(asked).toBeDefined();
    expect([...asked!].sort()).toEqual([...occupants, USER_ID].sort());
    expect(asked!.length).toBeLessThan(10);
  });

  it('garde la clause SUR-ENSEMBLE : une liste de REFUS ne se resserre pas', async () => {
    // `isActive` NU, bannis COMPRIS — resserrer ici retirerait un membre banni
    // de l'exclusion, donc lui servirait la frappe. La borne porte sur les
    // CONNEXIONS, jamais sur la loi.
    const participantFindMany = jest.fn<any>().mockResolvedValue([]);
    const prisma = makePrisma({
      user: { findUnique: jest.fn<any>().mockResolvedValue(DB_USER) },
      participant: { findMany: participantFindMany },
    });
    const handler = makeHandler({ prisma });

    await handler.handleTypingStart(makeSocket(), { conversationId: CONV_ID });

    const query = participantFindMany.mock.calls[0]?.[0];
    expect(query?.where).toEqual(expect.objectContaining({ conversationId: CONV_ID, isActive: true }));
    expect(query?.where?.bannedAt).toBeUndefined();
    // Le frappeur reste dans la borne — sa PROPRE ligne décide de la loi — même
    // quand il n'occupe pas la room (#21081 : la socket qui part). Depuis
    // #21083 elle y est nommée sous les DEUX colonnes, d'où le dépouillement.
    expect(boundedKeysOf(query)).toEqual(expect.arrayContaining([USER_ID]));
  });

  it('demande la borne au site UNIQUE, donc avec sa sonde', async () => {
    // Routé par `scanActiveParticipants` : la borne, la sonde `cap + 1`, le
    // journal de troncature et le verdict de complétude viennent avec. Un
    // `take` absent voudrait dire que le site a réécrit la requête chez lui.
    const participantFindMany = jest.fn<any>().mockResolvedValue([]);
    const prisma = makePrisma({
      user: { findUnique: jest.fn<any>().mockResolvedValue(DB_USER) },
      participant: { findMany: participantFindMany },
    });
    const handler = makeHandler({ prisma });

    await handler.handleTypingStart(makeSocket(), { conversationId: CONV_ID });

    expect(participantFindMany.mock.calls[0]?.[0]?.take).toBeGreaterThan(0);
  });
});

describe("#20990 — une lecture qui n'a rien prouvé TAIT la frappe", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNormalizeConversationId.mockResolvedValue(CONV_ID);
    mockValidateSocketEvent.mockReturnValue({ success: true, data: { conversationId: CONV_ID } });
    mockGetConnectedUser.mockReturnValue({
      user: { id: USER_ID, isAnonymous: false, socketId: SOCKET_ID, language: 'fr', resolvedLanguages: [] },
      realUserId: USER_ID,
    });
    mockResolveParticipant.mockResolvedValue({
      participantId: 'participant-1', userId: USER_ID, isAnonymous: false, displayName: 'Alice',
    });
  });

  /**
   * Une lecture TRONQUÉE — le danger que la borne vient de créer.
   *
   * La sonde demande `cap + 1` lignes pour savoir s'il en reste ; en rendre
   * autant veut dire « il y en a d'autres », donc `complete: false`. C'est le
   * SEUL état que la lecture d'avant ne pouvait pas atteindre, et c'est donc
   * sur lui que le verdict se mesure.
   */
  const truncatedReadPrisma = () => makePrisma({
    user: { findUnique: jest.fn<any>().mockResolvedValue(DB_USER) },
    participant: {
      findMany: jest.fn<any>().mockResolvedValue(
        Array.from({ length: LIVE_AUDIENCE_SCAN_CAP + 1 }, (_, i) => ({ id: `p-${i}`, userId: `member-${i}` })),
      ),
    },
  });

  /** Une lecture qui TOMBE : elle ne lève plus, elle rend `complete: false`. */
  const brokenReadPrisma = () => makePrisma({
    user: { findUnique: jest.fn<any>().mockResolvedValue(DB_USER) },
    participant: { findMany: jest.fn<any>().mockRejectedValue(new Error('read failed')) },
  });

  it('ne diffuse AUCUN typing:start sur une lecture TRONQUÉE', async () => {
    // Le témoin qui compte, et le seul qui discrimine : sans le
    // `if (!scan.complete)`, le site servirait une liste de refus AMPUTÉE —
    // « voici les sockets à taire » calculé sur une fraction de la room, donc
    // une frappe diffusée aux lecteurs que le cercle refuse mais que la
    // troncature a laissés dehors.
    const handler = makeHandler({ prisma: truncatedReadPrisma() });
    const socket = makeSocket();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(socket.to).not.toHaveBeenCalled();
  });

  it('ne diffuse AUCUN typing:stop sur une lecture TRONQUÉE', async () => {
    // Même arbitrage sur l'autre polarité : la pastille fantôme est bornée à
    // 15 s par le filet local des trois clients, la fuite ne l'est pas.
    //
    // Le `handleTypingStart` n'est pas décoratif : sans entrée de suivi,
    // `retractTypingIn` sort AVANT toute I/O et le témoin passerait pour une
    // raison qui n'a rien à voir avec le verdict — vacuité mesurée en écrivant
    // ce fichier. `_trackTyping` précède la lecture d'audience, donc l'entrée
    // existe même quand le start se tait.
    const handler = makeHandler({ prisma: truncatedReadPrisma() });
    const socket = makeSocket();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });
    (socket.to as unknown as jest.Mock).mockClear();

    await handler.retractTypingIn(socket, CONV_ID);

    expect((socket.to as unknown as jest.Mock).mock.calls.length).toBe(0);
  });

  it('ne diffuse rien non plus quand la lecture TOMBE — la sûreté d’avant, préservée', async () => {
    // Ce témoin ne prouve PAS le lot : la lecture d'avant levait, ce qui
    // abortait le gestionnaire, donc ne diffusait rien non plus. Il garde ce
    // que le lot aurait pu PERDRE — `scanActiveParticipants` avalant la levée,
    // rien n'arrête plus le gestionnaire, et seul le verdict le retient.
    const handler = makeHandler({ prisma: brokenReadPrisma() });
    const socket = makeSocket();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(socket.to).not.toHaveBeenCalled();
  });

  it('diffuse normalement quand l’audience EST prouvée — le témoin qui rend le refus falsifiable', async () => {
    // Sans celui-ci, « ne diffuse jamais » passerait les deux témoins
    // ci-dessus : un site muet les satisfait tous les deux.
    const prisma = makePrisma({
      user: { findUnique: jest.fn<any>().mockResolvedValue(DB_USER) },
      participant: { findMany: jest.fn<any>().mockResolvedValue([]) },
    });
    const handler = makeHandler({ prisma });
    const socket = makeSocket();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(socket.to).toHaveBeenCalled();
    const room = (socket.to as unknown as jest.Mock).mock.results[0]?.value;
    expect(room.emit).toHaveBeenCalledWith(SERVER_EVENTS.TYPING_START, expect.objectContaining({ userId: USER_ID }));
  });

  it('retire son entrée de suivi AVANT l’I/O, levée ou non', async () => {
    // Déménagé de `StatusHandler.test.ts` (#20990), et son INSTRUMENT changé :
    // il exigeait que la retraction REJETTE, or `scanActiveParticipants` ne
    // lève pas par contrat. Un témoin d'ORDRE adossé à une levée mesure la
    // propriété de son COLLABORATEUR, pas l'ordre qu'il prétend garder.
    // On observe donc l'ordre LÀ OÙ IL A LIEU : au moment de la requête.
    let handler: ReturnType<typeof makeHandler>;
    let shedWhenQueried: boolean | undefined;
    const prisma = makePrisma({
      user: { findUnique: jest.fn<any>().mockResolvedValue(DB_USER) },
      participant: {
        findMany: jest.fn<any>().mockImplementation(async () => {
          shedWhenQueried = !((handler as any).activeTypers as Map<string, unknown[]>).has(SOCKET_ID);
          throw new Error('DB unreachable');
        }),
      },
    });
    const socket = makeSocket();
    handler = makeHandler({ prisma });

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });
    await expect(handler.retractTypingIn(socket, CONV_ID)).resolves.toBeUndefined();

    expect(shedWhenQueried).toBe(true);
    expect(((handler as any).activeTypers as Map<string, unknown[]>).has(SOCKET_ID)).toBe(false);
  });
});
