/**
 * #21083 — la ligne de participation du FRAPPEUR prouve TROIS choses, pas deux,
 * et l'absence prenait le verdict du plus permissif.
 *
 * `_getBlockedSocketIdsInRoom` choisit LAQUELLE des deux lois gouverne la
 * frappe en cherchant la ligne du frappeur dans la lecture d'audience :
 *
 * ```ts
 * const typerIsRegistered = participants.some((p) => p.userId === userId);
 * ```
 *
 * La lecture ne rend que les participations `isActive`. Trois états s'écrasaient
 * donc sur deux :
 *
 * | ligne du frappeur | ce que ça VEUT DIRE | la loi juste |
 * |---|---|---|
 * | présente, `userId` posé | frappeur inscrit et vivant | **cercles** (`dm.typing`, #14107 MSG-05) |
 * | présente, `userId` nul | invité de lien — il n'a pas de cercle | blocage seul |
 * | **ABSENTE** | **on ne sait pas** | **fail-closed ⇒ cercles** |
 *
 * Les deux derniers rendaient le même `false`, et c'est l'ABSENCE qui héritait
 * du régime de l'invité : un frappeur inscrit dont la ligne cesse d'être active
 * **en cours de rafale** — retiré, parti — voyait son `typing:stop` calculé sous
 * le **blocage seul**, strictement plus faible que la loi des cercles. Partaient
 * alors vers des lecteurs que `dm.typing` refuse : son `userId`, son `username`
 * et son `displayName`.
 *
 * La fenêtre est bornée à un `stop` — `handleTypingStart` résout l'appartenance
 * en amont et court-circuite — mais les TROIS entrées de la retraction la
 * portent (`typing:stop`, départ de conversation, déconnexion du socket).
 *
 * **Le discriminant est la ligne, pas `SocketUser.isAnonymous`** : #20990 l'a
 * instruit et refusé, les deux divergeant dès que le frappeur manque à
 * `connectedUsers`. Ce qui était mal interprété, c'est l'ABSENCE de la ligne —
 * pas la source du fait. La réparation est donc de DEMANDER cette ligne sous
 * les deux colonnes (`userId` pour un inscrit, `id` pour un invité de lien) et
 * de ne concéder la loi faible qu'à un invité PROUVÉ.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

const mockNormalizeConversationId = jest.fn() as jest.Mock<any>;
const mockGetConnectedUser = jest.fn() as jest.Mock<any>;
const mockValidateSocketEvent = jest.fn() as jest.Mock<any>;
const mockResolveParticipant = jest.fn() as jest.Mock<any>;
const mockPairAccessAmong = jest.fn() as jest.Mock<any>;
const mockGetBlockedUserIdsAmong = jest.fn() as jest.Mock<any>;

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

// Les DEUX lois, doublées pour qu'on puisse dire LAQUELLE a été interrogée —
// c'est le choix de loi qui est en cause, pas son verdict.
// `requireActual` + surcharge CIBLÉE, jamais un double partiel : les deux
// modules sont importés ailleurs dans le graphe, et un double qui n'énumère que
// ce dont ce fichier a besoin perd en silence tout ce que le module gagne.
jest.mock('../../../services/relations/pairAccess', () => ({
  ...(jest.requireActual('../../../services/relations/pairAccess') as Record<string, unknown>),
  pairAccessAmong: (...args: unknown[]) => mockPairAccessAmong(...args),
}));

jest.mock('../../../utils/blocking', () => ({
  ...(jest.requireActual('../../../utils/blocking') as Record<string, unknown>),
  getBlockedUserIdsAmong: (...args: unknown[]) => mockGetBlockedUserIdsAmong(...args),
}));

import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { TypingDeniedCache } from '../typingDeniedCache';
import {
  CONV_ID,
  SOCKET_ID,
  USER_ID,
  makeConnectedUsers,
  makeHandler,
  makePrisma,
  makeSocket,
} from './status-handler-fixtures';

const DB_USER = { id: USER_ID, username: 'alice', firstName: null, lastName: null, displayName: 'Alice' };

const VIEWER_ID = '507f1f77bcf86cd799439021';
const TYPER_PARTICIPANT_ID = '507f1f77bcf86cd799439031';
const VIEWER_PARTICIPANT_ID = '507f1f77bcf86cd799439032';

/** La ligne du frappeur INSCRIT, telle que la lecture la rend quand elle est active. */
const TYPER_ROW = { id: TYPER_PARTICIPANT_ID, userId: USER_ID };
/** La ligne du frappeur INVITÉ DE LIEN : présente, et sans compte. */
const GUEST_TYPER_ROW = { id: TYPER_PARTICIPANT_ID, userId: null };
/** Le lecteur en ligne, toujours présent : sans lui, aucune loi n'est interrogée. */
const VIEWER_ROW = { id: VIEWER_PARTICIPANT_ID, userId: VIEWER_ID };

/**
 * Un lecteur qui OCCUPE la room en plus du frappeur — l'audience à garder.
 *
 * `makeHandler` dérive l'`io` par défaut des clés de `connectedUsers` (#21081),
 * donc inscrire le lecteur ici suffit à le faire occuper la room ; l'exclusion,
 * elle, nomme sa ROOM PERSONNELLE et non ses `socket.id`.
 */
function roomWithOnlineViewer(typerKey = USER_ID) {
  const connectedUsers = makeConnectedUsers(typerKey);
  connectedUsers.set(VIEWER_ID, {
    id: VIEWER_ID, socketId: 'socket-viewer', isAnonymous: false, language: 'en', resolvedLanguages: ['en'],
  });
  return { connectedUsers };
}

function prismaReturning(rows: ReadonlyArray<Record<string, unknown>>) {
  return makePrisma({
    user: { findUnique: jest.fn<any>().mockResolvedValue(DB_USER) },
    participant: { findMany: jest.fn<any>().mockResolvedValue([...rows]) },
  });
}

/** Le cercle REFUSE `dm.typing` à `VIEWER_ID`. */
const circleRefusesViewer = () =>
  mockPairAccessAmong.mockResolvedValue(new Map([[VIEWER_ID, { allowed: false, reason: 'level' }]]));

beforeEach(() => {
  jest.clearAllMocks();
  mockNormalizeConversationId.mockResolvedValue(CONV_ID);
  mockValidateSocketEvent.mockReturnValue({ success: true, data: { conversationId: CONV_ID } });
  mockGetConnectedUser.mockReturnValue({
    user: { id: USER_ID, isAnonymous: false, socketId: SOCKET_ID, language: 'fr', resolvedLanguages: [] },
    realUserId: USER_ID,
  });
  mockResolveParticipant.mockResolvedValue({
    participantId: TYPER_PARTICIPANT_ID, userId: USER_ID, isAnonymous: false, displayName: 'Alice',
  });
  // Le blocage ne refuse personne : si une fuite se voit, c'est que la loi
  // FAIBLE a été appliquée, pas que son verdict était clément.
  mockGetBlockedUserIdsAmong.mockResolvedValue(new Set<string>());
  mockPairAccessAmong.mockResolvedValue(new Map([[VIEWER_ID, { allowed: true }]]));
});

describe('#21083 — une ligne de participation ABSENTE ne vaut pas « invité de lien »', () => {
  it("applique la loi des CERCLES quand la ligne du frappeur n'est pas prouvée", async () => {
    // Le cas fautif à l'état pur : la lecture rend le lecteur, pas le frappeur.
    const { connectedUsers } = roomWithOnlineViewer();
    const handler = makeHandler({ prisma: prismaReturning([VIEWER_ROW]), connectedUsers });

    await handler.handleTypingStart(makeSocket(), { conversationId: CONV_ID });

    expect(mockPairAccessAmong).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ feature: 'dm.typing', subjectId: USER_ID, subjectIs: 'target' }),
    );
    expect(mockGetBlockedUserIdsAmong).not.toHaveBeenCalled();
  });

  it('ne sert pas le `typing:stop` d’un frappeur retiré EN COURS DE RAFALE à un lecteur que le cercle refuse', async () => {
    // Le scénario de l'issue, de bout en bout et sur le chemin où il est
    // ATTEIGNABLE : `retractTypingIn` ne rejoue PAS l'appartenance, par
    // décision écrite (on ne refuse pas de reprendre ce que les pairs ont déjà
    // vu). La frappe part donc sous la loi que la ligne désigne — et la ligne
    // a disparu entre le `start` et le `stop`.
    const { connectedUsers } = roomWithOnlineViewer();
    const findMany = jest.fn<any>().mockResolvedValue([TYPER_ROW, VIEWER_ROW]);
    const prisma = makePrisma({
      user: { findUnique: jest.fn<any>().mockResolvedValue(DB_USER) },
      participant: { findMany },
    });
    // #14478 — le verdict par paire est mis en cache (TTL 30 s) : la relecture
    // après le début de rafale n'a lieu qu'après expiration. L'horloge
    // injectée fait passer le TTL entre le `start` et le `stop`, sans exiger
    // la fraîcheur immédiate que le cache retire délibérément.
    let now = 1_000_000;
    const handler = makeHandler({
      prisma,
      connectedUsers,
      deniedCache: new TypingDeniedCache(prisma as never, { now: () => now }),
    });
    const socket = makeSocket();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    // `socket.to()` rend TOUJOURS le même diffuseur dans la fabrique : vider le
    // seul `to` laisserait le `typing:start` de la ligne précédente dans le
    // journal du diffuseur, et l'assertion « rien n'est parti sans exclusion »
    // tomberait sur l'émission d'AVANT. On vide donc ce qu'on interroge.
    const broadcast = (socket.to as unknown as jest.Mock).mock.results[0]?.value;
    const excepted = broadcast.except.mock.results[0]?.value;
    broadcast.emit.mockClear();
    broadcast.except.mockClear();
    excepted?.emit.mockClear();

    // La participation cesse d'être active : la lecture ne rend plus sa ligne.
    findMany.mockResolvedValue([VIEWER_ROW]);
    now += 30_001;
    circleRefusesViewer();

    await handler.retractTypingIn(socket, CONV_ID);

    expect(broadcast.except).toHaveBeenCalledWith([ROOMS.user(VIEWER_ID)]);
    expect(broadcast.emit).not.toHaveBeenCalled();
    expect(broadcast.except.mock.results[0].value.emit)
      .toHaveBeenCalledWith(SERVER_EVENTS.TYPING_STOP, expect.objectContaining({ userId: USER_ID }));
  });

  it('DEMANDE la ligne du frappeur sous les DEUX colonnes, et la PROJETTE', async () => {
    // Sans la clause `id`, la ligne d'un invité de lien ne peut PAS revenir —
    // `Participant.userId` est nul pour lui, donc aucune valeur de la borne ne
    // la nomme — et sans `id` au `select`, elle revient sans ce qui permet de
    // la reconnaître. Les deux moitiés sont invisibles à tout témoin de valeur
    // (un double Prisma rend ce qu'on lui dit) : elles s'assertent sur la
    // REQUÊTE.
    const { connectedUsers } = roomWithOnlineViewer();
    const findMany = jest.fn<any>().mockResolvedValue([VIEWER_ROW]);
    const prisma = makePrisma({
      user: { findUnique: jest.fn<any>().mockResolvedValue(DB_USER) },
      participant: { findMany },
    });
    const handler = makeHandler({ prisma, connectedUsers });

    await handler.handleTypingStart(makeSocket(), { conversationId: CONV_ID });

    const query = findMany.mock.calls[0]?.[0];
    expect(query?.select).toEqual(expect.objectContaining({ id: true, userId: true }));
    const or = query?.where?.AND?.[0]?.OR as ReadonlyArray<Record<string, any>> | undefined;
    expect(or).toBeDefined();
    expect(or).toEqual(expect.arrayContaining([{ id: USER_ID }]));
    expect(or!.some((clause) => Array.isArray(clause.userId?.in))).toBe(true);
    // La borne reste une borne : la loi du site unique n'est pas touchée.
    expect(query?.where).toEqual(expect.objectContaining({ conversationId: CONV_ID, isActive: true }));
    expect(query?.where?.bannedAt).toBeUndefined();
  });

  it('garde le blocage SEUL pour un invité de lien PROUVÉ — la concession ne se devine plus', async () => {
    // Le témoin de falsifiabilité : sans lui, « toujours les cercles »
    // passerait les trois précédents. Un invité de lien n'a pas de cercle, et
    // `pairAccessAmong` sur un `Participant.id` ne nommerait personne.
    const { connectedUsers } = roomWithOnlineViewer(TYPER_PARTICIPANT_ID);
    mockGetConnectedUser.mockReturnValue({
      user: { id: TYPER_PARTICIPANT_ID, isAnonymous: true, socketId: SOCKET_ID, language: 'fr', resolvedLanguages: [] },
      realUserId: TYPER_PARTICIPANT_ID,
    });
    const prisma = makePrisma({
      participant: {
        findUnique: jest.fn<any>().mockResolvedValue({ id: TYPER_PARTICIPANT_ID, displayName: 'Invité', nickname: null }),
        findMany: jest.fn<any>().mockResolvedValue([GUEST_TYPER_ROW, VIEWER_ROW]),
      },
    });
    const handler = makeHandler({
      prisma,
      connectedUsers,
      socketToUser: new Map([[SOCKET_ID, TYPER_PARTICIPANT_ID]]),
    });

    await handler.handleTypingStart(makeSocket(), { conversationId: CONV_ID });

    expect(mockGetBlockedUserIdsAmong).toHaveBeenCalledWith(expect.anything(), TYPER_PARTICIPANT_ID, [VIEWER_ID]);
    expect(mockPairAccessAmong).not.toHaveBeenCalled();
  });

  it('garde la loi des CERCLES pour un frappeur inscrit et vivant — le cas nominal', async () => {
    const { connectedUsers } = roomWithOnlineViewer();
    const handler = makeHandler({
      prisma: prismaReturning([TYPER_ROW, VIEWER_ROW]), connectedUsers,
    });

    await handler.handleTypingStart(makeSocket(), { conversationId: CONV_ID });

    expect(mockPairAccessAmong).toHaveBeenCalledTimes(1);
    expect(mockGetBlockedUserIdsAmong).not.toHaveBeenCalled();
  });
});
