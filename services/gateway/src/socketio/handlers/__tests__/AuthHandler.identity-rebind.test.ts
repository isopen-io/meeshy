/**
 * #20826 — une socket porte UNE identité, et un second `authenticate` sous une
 * autre créance ne la rebinde pas.
 *
 * ─── CE QUE LE REBIND CASSAIT ──────────────────────────────────────────────
 *
 * `_registerUser` est clé de TROIS façons, et aucune n'est « une identité par
 * socket » : `connectedUsers` est clé par COMPTE (une seconde identité AJOUTE
 * une entrée), `socketToUser` par SOCKET (donc ÉCRASÉE), `userSockets` par
 * COMPTE (la première garde le socket id). Aucune étape ne désinscrit la
 * précédente, et `handleDisconnection` résout la socket vers UNE clé
 * (`socketToUser.get`) — il ne peut donc nettoyer que la DERNIÈRE.
 *
 * La première identité restait donc dans `connectedUsers` et `userSockets`
 * avec un identifiant de socket MORT, pour toute la vie du process :
 *
 * - `PresenceForeground.isPresent` parcourt `socketsOf(alice)`, n'y trouve
 *   rien de caché, et rend `true` INDÉFINIMENT — Alice est « en ligne » pour
 *   chacun de ses amis ;
 * - tout ce qui lui est adressé est DÉTRUIT en silence : `io.to(ROOMS.user)`
 *   n'atteint aucune socket vivante, et `reachableHere`
 *   (`connectedUsers.has(queueKey)`) la croit joignable, donc la file hors
 *   ligne n'enfile RIEN. Ni émission, ni entrée de file, rien à rejouer —
 *   la « perte sèche » que `socketReachability` existe pour empêcher ;
 * - ça ne se répare jamais : à la déconnexion d'une socket ULTÉRIEURE,
 *   `remainingSockets` contient encore le socket mort, donc
 *   `hasRemainingSockets` est vrai et le nettoyage retourne tôt.
 *
 * ─── POURQUOI LA GARDE N'EST PAS DANS `_registerUser` ──────────────────────
 *
 * Elle y serait TROP TARD. Les deux portes joignent les rooms — personnelles,
 * conversations, appareil E2EE — AVANT d'inscrire : une garde posée sur
 * l'inscription laisserait la socket d'Alice DANS les rooms de Bob, à recevoir
 * ses messages. C'est un défaut pire que celui qu'on corrige.
 *
 * La garde est donc posée là où l'identité est CONNUE et avant la première
 * jonction. `_registerUser` en porte une SECONDE, comme second verrou — le
 * patron de `notificationLocKey` : la porte d'admission décide, le site
 * terminal refuse ce qui n'aurait pas dû arriver.
 *
 * ─── LE REFUS NE DÉCONNECTE PAS ────────────────────────────────────────────
 *
 * Couper la socket punirait la PREMIÈRE identité pour un message que seul un
 * client fabriqué envoie (mesuré : aucun client livré n'émet `authenticate`).
 * Le refus laisse donc la session d'Alice intacte et nie la bascule : c'est le
 * choix le moins destructeur, et il est fail-closed sur ce qui compte — la
 * seconde identité n'obtient ni room, ni inscription, ni présence.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { AuthHandler } from '../AuthHandler';
import { LIVE_SID, liveSession } from '../../../services/auth/__tests__/live-session-double';
import type { Socket } from 'socket.io';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { StatusService } from '../../../services/StatusService';
import jwt from 'jsonwebtoken';

const ALICE = 'aaaaaaaaaaaaaaaaaaaa0123';
const BOB = 'bbbbbbbbbbbbbbbbbbbb0456';

/**
 * **Chaque socket a un id UNIQUE, et ce n'est pas cosmétique.**
 *
 * `handleManualAuthentication` limite les tentatives par ADRESSE ATTESTÉE, et
 * retombe sur `socket.id` quand le handshake n'en porte pas — ce qui est le cas
 * de tout double. Le limiteur étant un singleton de MODULE, réutiliser
 * `'socket-123'` d'un témoin à l'autre fait partager UN seau de 10/min : au
 * cinquième témoin, l'authentification est refusée en `RATE_LIMIT_EXCEEDED` et
 * la suite devient dépendante de l'ORDRE. Mesuré : le dernier témoin de ce
 * fichier échouait seul en suite complète et passait sous `-t`.
 *
 * En production un `socket.id` est unique ; le double l'est donc aussi.
 */
let nextSocketId = 0;

const createMockSocket = (overrides: Record<string, unknown> = {}): Socket => ({
  id: `socket-${++nextSocketId}`,
  handshake: { auth: {}, headers: {} },
  emit: jest.fn(),
  join: jest.fn<any>().mockResolvedValue(undefined),
  leave: jest.fn(),
  on: jest.fn(),
  disconnect: jest.fn(),
  ...overrides,
} as unknown as Socket);

const createMockPrisma = (): PrismaClient => ({
  user: { findUnique: jest.fn(), update: jest.fn<any>().mockResolvedValue(undefined) },
  participant: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn<any>().mockResolvedValue([]),
  },
  userSession: { findFirst: jest.fn(async () => liveSession()) },
  callParticipant: { findMany: jest.fn<any>().mockResolvedValue([]) },
} as unknown as PrismaClient);

describe('AuthHandler — une socket porte UNE identité (#20826)', () => {
  let authHandler: AuthHandler;
  let mockPrisma: PrismaClient;
  let connectedUsers: Map<string, any>;
  let socketToUser: Map<string, string>;
  let userSockets: Map<string, Set<string>>;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret-key-for-unit-tests';
    mockPrisma = createMockPrisma();
    connectedUsers = new Map();
    socketToUser = new Map();
    userSockets = new Map();
    authHandler = new AuthHandler({
      prisma: mockPrisma,
      statusService: {
        updateLastSeen: jest.fn(), noteHeartbeat: jest.fn(),
        markConnected: jest.fn(), markDisconnected: jest.fn(),
      } as unknown as StatusService,
      maintenanceService: {
        updateUserOnlineStatus: jest.fn<any>().mockResolvedValue(undefined),
        updateAnonymousOnlineStatus: jest.fn<any>().mockResolvedValue(undefined),
      },
      callService: { leaveCall: jest.fn<any>().mockResolvedValue(undefined) },
      connectedUsers,
      socketToUser,
      userSockets,
    } as any);
  });

  afterEach(() => { jest.restoreAllMocks(); });

  const accountRow = (id: string) => ({
    id, systemLanguage: 'en',
    regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
  });

  /** Authentifie `socket` au JWT du compte `id`, par le chemin MANUEL. */
  const authenticateAs = async (socket: Socket, id: string) => {
    jest.spyOn(jwt, 'verify').mockReturnValue({ sid: LIVE_SID, userId: id } as any);
    jest.spyOn(mockPrisma.user, 'findUnique').mockResolvedValue(accountRow(id) as any);
    await authHandler.handleManualAuthentication(socket, { token: `jwt-${id}` });
  };

  it('REFUSE un second `authenticate` sous une AUTRE identité', async () => {
    const socket = createMockSocket();
    await authenticateAs(socket, ALICE);
    expect(connectedUsers.has(ALICE)).toBe(true);

    await authenticateAs(socket, BOB);

    expect(connectedUsers.has(BOB)).toBe(false);
    expect(socketToUser.get(socket.id)).toBe(ALICE);
    expect(userSockets.has(BOB)).toBe(false);
  });

  /**
   * La PREMIÈRE identité survit intacte : c'est tout l'objet de ne pas couper
   * la socket. Sans ce témoin, « refuse » ne se distingue pas de « casse les
   * deux ».
   */
  it('laisse la PREMIÈRE identité intacte et joignable', async () => {
    const socket = createMockSocket();
    await authenticateAs(socket, ALICE);

    await authenticateAs(socket, BOB);

    expect(connectedUsers.has(ALICE)).toBe(true);
    expect(userSockets.get(ALICE)).toEqual(new Set([socket.id]));
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  /**
   * **La garde est AVANT la première jonction**, et c'est le point que
   * `_registerUser` seul ne pouvait pas tenir : une socket admise dans les
   * rooms de Bob recevrait ses messages, inscrite ou non.
   */
  it('ne joint AUCUNE room de la seconde identité', async () => {
    const socket = createMockSocket();
    await authenticateAs(socket, ALICE);
    (socket.join as jest.Mock).mockClear();

    await authenticateAs(socket, BOB);

    expect((socket.join as jest.Mock).mock.calls).toEqual([]);
  });

  /** Le refus se DIT, sinon un client fabriqué ne distingue pas un silence d'un succès. */
  it('dit son refus avec un code', async () => {
    const socket = createMockSocket();
    await authenticateAs(socket, ALICE);
    (socket.emit as jest.Mock).mockClear();

    await authenticateAs(socket, BOB);

    expect(socket.emit).toHaveBeenCalledWith('error', expect.objectContaining({
      code: 'SOCKET_IDENTITY_BOUND',
    }));
  });

  /**
   * Le cas NOMINAL que le doc-comment de `_registerUser` nomme explicitement —
   * « une ré-auth du même socket (handshake puis `authenticate` manuel) » :
   * elle reste permise, sans quoi la garde casserait un chemin vivant.
   */
  it('admet une ré-auth du MÊME compte sur le même socket', async () => {
    const socket = createMockSocket();
    await authenticateAs(socket, ALICE);
    (socket.emit as jest.Mock).mockClear();

    await authenticateAs(socket, ALICE);

    expect(connectedUsers.has(ALICE)).toBe(true);
    expect(socketToUser.get(socket.id)).toBe(ALICE);
    expect(socket.emit).not.toHaveBeenCalledWith('error', expect.anything());
  });

  /**
   * Un AUTRE socket du même compte n'est pas concerné : la liaison est par
   * SOCKET, et le multi-appareil est le cas nominal du produit.
   */
  it('n empêche pas un SECOND socket du même compte', async () => {
    const first = createMockSocket();
    const second = createMockSocket();

    await authenticateAs(first, ALICE);
    await authenticateAs(second, ALICE);

    expect(userSockets.get(ALICE)).toEqual(new Set([first.id, second.id]));
  });

  /**
   * Et la bascule vers une session INVITÉE est refusée par la même garde —
   * c'est le vecteur le moins cher, un `sessionToken` de lien partagé
   * s'obtenant sans compte.
   */
  it('REFUSE la bascule d un compte vers une session invitée', async () => {
    const socket = createMockSocket();
    await authenticateAs(socket, ALICE);
    jest.spyOn((mockPrisma as any).participant, 'findFirst').mockResolvedValue({
      id: 'anon-123', isActive: true, displayName: 'Anonymous',
      language: 'en', conversationId: 'conv-guest',
    } as any);
    (socket.join as jest.Mock).mockClear();

    await authHandler.handleManualAuthentication(socket, { sessionToken: 'anon-session-123' });

    expect(connectedUsers.has('anon-123')).toBe(false);
    expect(socketToUser.get(socket.id)).toBe(ALICE);
    expect((socket.join as jest.Mock).mock.calls).toEqual([]);
  });
});
