/**
 * Fabriques partagées des suites de `StatusHandler`.
 *
 * Extraites de `StatusHandler.test.ts`, déjà hors budget (#4531) : un fichier
 * hors budget ne gagne pas de lignes, on extrait d'abord, on ajoute ensuite.
 */
import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
import { jest } from '@jest/globals';
import type { Socket } from 'socket.io';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { StatusHandler } from '../StatusHandler';
import type { TypingDeviceIO } from '../../typingDeviceRegistry';

export const CONV_ID = '507f1f77bcf86cd799439011';
export const USER_ID = '507f1f77bcf86cd799439012';
export const SOCKET_ID = 'socket-abc';

export function makePrisma(overrides: Record<string, any> = {}): any {
  // Les clés INCONNUES passent (`userRelation`, `friendRequest`,
  // `communityMember`…) : sans cela, un double qui les déclare les voyait
  // SILENCIEUSEMENT jetées, et la loi des cercles tombait sur un `undefined`
  // que le `catch` du gestionnaire avalait — un témoin rouge sans cause lisible.
  const { conversation: _c, participant: _p, user: _u, ...rest } = overrides;
  return {
    ...rest,
    conversation: {
      findUnique: jest.fn<any>().mockResolvedValue({ id: CONV_ID, identifier: 'test-conv' }),
      ...(overrides.conversation ?? {}),
    },
    participant: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
      // Backs `_getBlockedSocketIdsInRoom`'s room-membership lookup — empty by
      // default (no other online participants → no blocking check needed).
      findMany: jest.fn<any>().mockResolvedValue([]),
      ...(overrides.participant ?? {}),
    },
    user: withBlockRawRead({
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
      ...(overrides.user ?? {}),
    }),
  };
}

export function makeSocket(overrides: Record<string, any> = {}): Socket {
  // `socket.to(room)` returns a chainable object exposing both a direct
  // `.emit` (no exclusions) and `.except(socketIds).emit` (blocked viewers
  // excluded) — mirrors the real Socket.IO BroadcastOperator API.
  return {
    id: SOCKET_ID,
    // #24541 — `connected` est REQUIS par la garde de `_startInOrder`, et un
    // défaut VRAI est le bon ici : ces suites exercent une socket vivante, donc
    // leur comportement est celui d'avant le lot. La garde étant fail-closed
    // sur la DÉCLARATION de la socket, une fabrique qui l'omettrait verrait
    // chaque démarrage refusé — c'est le harnais qu'on complète, jamais la
    // garde qu'on relâche (doctrine : `utils/socketStillAlive.ts`).
    connected: true,
    // `leave` : la room est une AUTORISATION MISE EN CACHE, et `typing:start`
    // est le seul site qui repaie la vérification d'appartenance à chaque
    // événement — donc le seul qui puisse la révoquer sans coût (#5947).
    leave: jest.fn<any>().mockResolvedValue(undefined),
    to: jest.fn<any>().mockReturnValue({
      emit: jest.fn(),
      except: jest.fn<any>().mockReturnValue({ emit: jest.fn() }),
    }),
    emit: jest.fn(),
    ...overrides,
  } as unknown as Socket;
}

/**
 * L'`io` que l'audience de frappe interroge (#21081) : une room de conversation
 * occupée par les clés passées.
 *
 * Chaque socket y porte sa room PERSONNELLE, parce que c'est là que l'audience
 * lit l'identité d'un occupant — `admitPersonalRooms` (#20817) refusant toute
 * socket qui n'a pas pu rejoindre la sienne. Un double qui l'omettrait
 * rendrait `'unproven'`, donc tairait la frappe.
 */
export function makeRoomIo(occupantKeys: readonly string[]): TypingDeviceIO {
  const sockets = occupantKeys.map((key) => ({
    id: `socket-of-${key}`,
    rooms: new Set([`socket-of-${key}`, ROOMS.user(key), ROOMS.conversation(CONV_ID)]),
    // #23598 — `data` est REQUIS par le port, et un sac VIDE est le bon défaut
    // de cette fabrique : aucun de ces occupants ne frappe, donc la
    // suppression multi-appareil ne retient rien, donc le comportement de ces
    // suites est celui d'avant le lot. Un double qui pourrait l'omettre
    // rendrait la MÊME réponse sans qu'on ait choisi de la rendre.
    data: {} as unknown,
  }));
  return { in: () => ({ fetchSockets: async () => sockets }) };
}

/**
 * L'`io` d'une GRAPPE, où `ROOMS.user(clé)` et `ROOMS.conversation(…)` ne
 * rendent pas la même chose (#23598).
 *
 * `makeRoomIo` répond la même liste à TOUTE room : il suffit à l'audience de
 * frappe, qui n'interroge que la conversation, mais il ne peut pas dire « cet
 * autre appareil du compte frappe ». Ici chaque appareil porte son registre.
 */
export function makeTypingClusterIo(input: {
  readonly occupantKeys: readonly string[];
  /** clé personnelle → (socket.id → conversations que CET appareil frappe) */
  readonly devices: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
}): TypingDeviceIO {
  const occupants = input.occupantKeys.map((key) => ({
    id: `socket-of-${key}`,
    rooms: new Set([`socket-of-${key}`, ROOMS.user(key), ROOMS.conversation(CONV_ID)]),
    data: {} as unknown,
  }));
  const personalPrefix = ROOMS.user('');
  return {
    in: (room: string) => ({
      fetchSockets: async () => {
        if (!room.startsWith(personalPrefix)) return occupants;
        const key = room.slice(personalPrefix.length);
        return Object.entries(input.devices[key] ?? {}).map(([socketId, conversationIds]) => ({
          id: socketId,
          rooms: new Set([socketId, ROOMS.user(key)]),
          data: { meeshyTyping: [...conversationIds] } as unknown,
        }));
      },
    }),
  };
}

/** Un `io` dont la lecture de room TOMBE — le chemin fail-closed du verdict. */
export function makeBrokenRoomIo(error = new Error('fetchSockets failed')): TypingDeviceIO {
  return { in: () => ({ fetchSockets: async () => { throw error; } }) };
}

/**
 * Un `io` dont la lecture de room ne SETTLE JAMAIS — Redis indisponible
 * (constat C1 de l'audit adversarial).
 *
 * C'est le troisième état d'une promesse, et le seul qu'aucun `catch` ne
 * nomme : `fetchSockets()` attend un `PUBSUB NUMSUB` que la file hors-ligne
 * d'ioredis garde indéfiniment (`maxRetriesPerRequest: null`). Mesuré encore
 * `pending` à 14 s sur un vrai `redis-server` tué en cours de route.
 */
export function makeHangingRoomIo(): TypingDeviceIO {
  // Jamais résolue — et c'est volontairement une promesse SANS `reject` : la
  // course l'abandonne, et une promesse abandonnée qui rejetterait plus tard
  // terminerait le process (Node 22, `--unhandled-rejections=throw`).
  return { in: () => ({ fetchSockets: () => new Promise(() => { /* pend */ }) }) };
}

export function makeStatusService() {
  return { updateLastSeen: jest.fn() };
}

export function makePrivacyService(shouldShow = true) {
  return {
    shouldShowTypingIndicator: jest.fn<any>().mockResolvedValue(shouldShow),
  };
}

export function makeConnectedUsers(userId = USER_ID, isAnonymous = false) {
  const users = new Map();
  users.set(userId, {
    id: userId,
    socketId: SOCKET_ID,
    isAnonymous,
    language: 'fr',
    resolvedLanguages: ['fr'],
  });
  return users;
}

export const BLOCKED_VIEWER_ID = 'blocked-viewer-id';
export const BLOCKED_SOCKET_ID = 'socket-blocked-viewer';

/** La ligne de participation du frappeur `USER_ID` — inscrit, et vivante. */
export const TYPER_PARTICIPANT_ID = '507f1f77bcf86cd799439041';

/**
 * A room where `BLOCKED_VIEWER_ID` is an online co-participant who has
 * blocked (or been blocked by) the typing user `USER_ID`.
 *
 * **#21083 — le frappeur a désormais SA ligne de participation ici, et la
 * scène traverse la loi des CERCLES, pas le blocage nu.** Elle ne les portait
 * ni l'une ni l'autre : `participant.findMany` ne rendait que la ligne du
 * LECTEUR, donc `_typingAudienceVerdict` lisait « frappeur non inscrit » et
 * retombait sur `getBlockedUserIdsAmong` — la loi des invités de lien. Les
 * trois témoins de cette scène attestaient donc une branche qu'un frappeur
 * inscrit ne doit JAMAIS prendre, et ils passaient au vert pour cette raison.
 *
 * Ce que la scène pose, et pourquoi chaque pièce est là :
 *
 * - `participant.findMany` rend les DEUX lignes (frappeur et lecteur) ⇒ le
 *   verdict est `'registered'`, donc les cercles ;
 * - une demande d'ami ACCEPTÉE porte la paire au niveau Ami, soit AU-DESSUS du
 *   plancher de `dm.typing` (`ACQUAINTANCE`) ⇒ **le niveau n'est pas ce qui
 *   refuse**, et le témoin reste donc falsifiable sur le BLOCAGE ;
 * - `user.findMany` répond à DEUX questions distinctes et doit les distinguer
 *   par leur `where` : l'état des comptes (`peopleOf`, sans quoi la loi rend
 *   son verdict « compte inutilisable » et le blocage cesse d'être le
 *   discriminant) et le sens « le candidat m'a bloqué »
 *   (`blockedUserIds: { has }`).
 */
export function makeBlockedScenario() {
  const connectedUsers = makeConnectedUsers();
  connectedUsers.set(BLOCKED_VIEWER_ID, {
    id: BLOCKED_VIEWER_ID,
    socketId: BLOCKED_SOCKET_ID,
    isAnonymous: false,
    language: 'en',
    resolvedLanguages: ['en'],
  });
  const userSockets = new Map([[BLOCKED_VIEWER_ID, new Set([BLOCKED_SOCKET_ID])]]);
  const dbUser = { id: USER_ID, username: 'alice', firstName: null, lastName: null, displayName: 'Alice' };
  const usable = { isActive: true, deletedAt: null, deactivatedAt: null, birthDate: null, role: 'USER' };
  const prisma = makePrisma({
    user: {
      findUnique: jest.fn<any>().mockResolvedValue(dbUser),
      findMany: jest.fn<any>().mockImplementation(async (args: any) =>
        args?.where?.blockedUserIds
          ? [{ id: BLOCKED_VIEWER_ID }]
          : [{ id: USER_ID, ...usable }, { id: BLOCKED_VIEWER_ID, ...usable }]),
    },
    participant: {
      findMany: jest.fn<any>().mockResolvedValue([
        { id: TYPER_PARTICIPANT_ID, userId: USER_ID },
        { id: 'participant-blocked-viewer', userId: BLOCKED_VIEWER_ID },
      ]),
    },
    userRelation: {
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    friendRequest: {
      findMany: jest.fn<any>().mockResolvedValue([
        { senderId: USER_ID, receiverId: BLOCKED_VIEWER_ID, respondedAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01') },
      ]),
    },
    communityMember: {
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
  });
  return { connectedUsers, userSockets, prisma };
}

/**
 * Les options de `makeHandler`, NOMMÉES — et non `Record<string, any>`
 * (constat C7 de l'audit adversarial).
 *
 * Sous un `any`, une option mal orthographiée (`prismaa`, `iO`) compile et
 * retombe en SILENCE sur le défaut `io: makeRoomIo([...connectedUsers.keys()])`
 * — c'est-à-dire sur la topologie que ce lot existe justement à distinguer de
 * la vraie. La règle du dépôt le dit : « un `any` au site d'appel annule les
 * lois de type qu'il traverse ».
 */
export type MakeHandlerOptions = {
  readonly prisma?: any;
  readonly statusService?: any;
  readonly privacyPreferencesService?: any;
  readonly connectedUsers?: Map<string, any>;
  readonly socketToUser?: Map<string, string>;
  readonly userSockets?: Map<string, Set<string>>;
  readonly io?: TypingDeviceIO;
  readonly deniedCache?: import('../typingDeniedCache').TypingDeniedCache;
};

export function makeHandler({
  prisma = makePrisma(),
  statusService = makeStatusService(),
  privacyPreferencesService = makePrivacyService(),
  connectedUsers = makeConnectedUsers(),
  socketToUser = new Map([[SOCKET_ID, USER_ID]]),
  userSockets = new Map<string, Set<string>>(),
  io,
  deniedCache,
}: MakeHandlerOptions = {}) {
  return new StatusHandler({
    // La TOPOLOGIE par défaut de ces fabriques : UN nœud, et tout connecté
    // occupe la room — ce qui garde aux suites d'avant #21081 le sens qu'elles
    // avaient, où « connecté » et « dans la room » se confondaient. Une suite
    // qui veut la distinction (un occupant d'un AUTRE nœud, absent des cartes
    // de processus) passe son propre `io`.
    io: io ?? makeRoomIo([...connectedUsers.keys()]),
    prisma,
    statusService: statusService as any,
    privacyPreferencesService: privacyPreferencesService as any,
    connectedUsers,
    socketToUser,
    userSockets,
    deniedCache,
  });
}
