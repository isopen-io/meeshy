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
 * jonction, et la liaison y est RÉCLAMÉE synchroniquement (`socket.data`) —
 * sans quoi la loi serait un `check-then-act` sur une carte que seule
 * l'inscription écrit, et deux portes concurrentes la passeraient toutes les
 * deux. Le témoin « porte CONCURRENTE » tient cette propriété.
 *
 * **Il n'y a PAS de second verrou dans `_registerUser`, et c'est une
 * décision.** Le premier jet de ce bloc en annonçait un ; l'audit adversarial
 * du lot a mesuré qu'il n'existait pas — une phrase qui annonce une défense
 * absente est pire que le silence. Il n'a pas été ajouté : la réclamation
 * étant synchrone, un tel verrou est inatteignable par l'API publique, donc
 * intestable sans élargir l'API de production pour un témoin — ce que le dépôt
 * a déjà tranché en sens inverse (#20440). La défense d'un chemin FUTUR est
 * portée par `socket-identity-binding-guard.test.ts`, qui dérive ses sites des
 * appelants de `_registerUser` : mesuré, il rougit sur une porte neuve qui
 * sauterait la loi **même si** un verrou existait dans `_registerUser`.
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
  data: {},
  connected: true,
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

  /**
   * **Les doubles DISPATCHENT par appel, et c'est ce qui rend l'entrelacement
   * mesurable.**
   *
   * Un `mockReturnValue` posé juste avant chaque appel semble plus simple, et
   * il introduit une dépendance à l'ORDRE que le témoin de concurrence ne peut
   * pas voir : `handleManualAuthentication` attend le limiteur de débit AVANT
   * d'atteindre `jwt.verify`, donc une porte suspendue là décode avec la
   * valeur que la porte SUIVANTE vient de poser — et s'authentifie sous
   * l'identité de l'autre. Mesuré : le premier jet de ce fichier rendait deux
   * `authenticated` pour UNE seule identité, et le témoin de course passait au
   * VERT sans rien exercer.
   *
   * Ici chaque double lit son ARGUMENT : le jeton porte son identité, la
   * lecture de compte sert la ligne qu'on lui demande. L'ordre d'exécution
   * n'entre plus dans le verdict.
   */
  const armDoubles = (suspendFindUniqueOf?: { readonly id: string; readonly until: Promise<void> }) => {
    jest.spyOn(jwt, 'verify').mockImplementation((token: unknown) => {
      const id = String(token).replace(/^jwt-/, '');
      return { sid: LIVE_SID, userId: id } as any;
    });
    jest.spyOn(mockPrisma.user, 'findUnique').mockImplementation(async (args: any) => {
      const id = args?.where?.id as string;
      if (suspendFindUniqueOf !== undefined && id === suspendFindUniqueOf.id) await suspendFindUniqueOf.until;
      return accountRow(id) as any;
    });
  };

  /** Authentifie `socket` au JWT du compte `id`, par le chemin MANUEL. */
  const authenticateAs = async (socket: Socket, id: string) => {
    armDoubles();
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
   * **LA COURSE, et c'est la faille que l'audit adversarial du lot a trouvée.**
   *
   * La loi lisait `socketToUser`, une carte que seule la FIN de la porte écrit
   * (`_registerUser`, après quatre à sept `await`). C'était donc un
   * `check-then-act` : deux authentifications CONCURRENTES sur la même socket
   * passaient toutes les deux la garde — `bound === undefined` pour les deux —
   * joignaient toutes les deux leurs rooms, et inscrivaient toutes les deux.
   *
   * **La fenêtre n'a pas à être cherchée** : `MeeshySocketIOManager` appelle
   * `handleTokenAuthentication(socket)` **sans `await`** puis enregistre
   * l'écouteur `authenticate` synchroniquement juste après. Un client fabriqué
   * se connecte avec son jeton et émet `authenticate` immédiatement.
   *
   * La liaison se pose désormais **à la DÉCISION**, synchroniquement, sur
   * `socket.data` — entre la lecture et l'écriture de la loi il n'y a aucun
   * `await`, donc la seconde porte voit la première. Et `socket.data` meurt
   * avec la socket : aucune carte à nettoyer, donc aucune liaison fantôme.
   */
  it('REFUSE une seconde porte CONCURRENTE, suspendue avant son inscription', async () => {
    const socket = createMockSocket();
    let releaseBob = () => {};
    const bobSuspended = new Promise<void>((resolve) => { releaseBob = resolve; });

    // Les deux portes partent ; celle de BOB se suspend sur sa lecture de
    // compte, donc APRÈS la loi et AVANT son inscription.
    armDoubles({ id: BOB, until: bobSuspended });
    const bobGate = authHandler.handleManualAuthentication(socket, { token: `jwt-${BOB}` });
    const aliceGate = authHandler.handleManualAuthentication(socket, { token: `jwt-${ALICE}` });

    await aliceGate;
    releaseBob();
    await bobGate;

    // UNE identité, et c'est la première à avoir DÉCIDÉ.
    expect([...connectedUsers.keys()]).toEqual([BOB]);
    expect(socketToUser.get(socket.id)).toBe(BOB);
    expect(userSockets.has(ALICE)).toBe(false);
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
