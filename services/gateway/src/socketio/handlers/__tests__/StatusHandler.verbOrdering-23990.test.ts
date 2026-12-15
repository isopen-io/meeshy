/**
 * #23990 — UN `typing:stop` ÉMIS DERRIÈRE UN `typing:start` NE RETRACTE RIEN.
 *
 * Même classe que #23880 (cycle 303), avec une asymétrie PIRE : là six lectures
 * contre trois, ici **six contre ZÉRO**.
 *
 * `handleTypingStart` franchit `checkLimit`, `normalizeConversationId`,
 * `resolveParticipant`, `isEndToEnd`, `shouldShowTypingIndicator` et
 * `_resolveTypingIdentity` avant que `_trackTyping` écrive l'entrée.
 * `handleTypingStop` n'en franchit AUCUNE : sa première instruction utile est la
 * garde SYNCHRONE de #20987, qui lit cette même carte. Un arrêt émis derrière un
 * démarrage lit donc une carte où rien n'est encore écrit, **retourne sans rien
 * retracter**, et le démarrage émet sa pastille ensuite.
 *
 * ─── POURQUOI LES DEUX VERBES SONT ÉMIS DOS À DOS ───────────────────────────
 *
 * C'est la leçon du cycle 303, et elle est la raison pour laquelle ce témoin n'a
 * AUCUNE chorégraphie : parquer le démarrage sur une de ses lectures puis céder
 * la main avant d'émettre l'arrêt prouverait la chorégraphie, pas l'ordre — sous
 * une telle ficelle, un correctif qui enfile le verbe APRÈS un `await` reste
 * vert. L'asymétrie du dépôt suffit, et elle EST le défaut : on émet comme
 * Socket.IO livre, l'un derrière l'autre, sans rien attendre entre les deux.
 *
 * ─── CE QUE LE DÉFAUT COÛTE ─────────────────────────────────────────────────
 *
 * La pastille « écrit… » reste allumée chez les pairs jusqu'au minuteur de
 * sécurité RÉCEPTEUR des clients, 15 s plus tard — et c'est exactement le
 * symptôme que l'émetteur web a été écrit pour éviter, dans ces mots
 * (`apps/web/src/lib/view/use-typing-emitter.ts`) : « jamais un frappeur
 * fantôme qui ne s'éteint qu'au minuteur de sécurité RÉCEPTEUR de l'autre bout,
 * 15 s plus tard ». Le client fait ce qu'il faut ; c'est le serveur qui perd
 * l'arrêt.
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

import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import {
  CONV_ID,
  USER_ID,
  SOCKET_ID,
  makeHandler,
  makePrisma,
  makeSocket,
} from './status-handler-fixtures';

/**
 * Tout ce que la socket a émis, QUEL QUE SOIT le rang de l'appel à `to()`.
 *
 * Lire `socket.to.mock.results[1]` — l'idiome des suites voisines — ne peut pas
 * servir ici : sous le défaut, l'arrêt sort AVANT d'appeler `to()`, donc le
 * second résultat n'existe pas et l'assertion tombe sur `undefined` au lieu de
 * nommer ce qui manque.
 */
function emittedEvents(socket: { to: unknown }): readonly string[] {
  const calls = (socket.to as jest.Mock).mock.results;
  return calls.flatMap((result) => {
    const value = (result as { value?: { emit?: jest.Mock; except?: jest.Mock } }).value;
    const direct = (value?.emit as jest.Mock | undefined)?.mock.calls ?? [];
    const excepted = ((value?.except as jest.Mock | undefined)?.mock.results ?? []).flatMap(
      (r) => ((r as { value?: { emit?: jest.Mock } }).value?.emit as jest.Mock | undefined)?.mock.calls ?? [],
    );
    return [...direct, ...excepted].map((args) => String((args as unknown[])[0]));
  });
}

function scene() {
  const dbUser = { id: USER_ID, username: 'alice', firstName: 'Alice', lastName: null, displayName: 'Alice' };
  const prisma = makePrisma({ user: { findUnique: jest.fn<any>().mockResolvedValue(dbUser) } });
  return { socket: makeSocket(), handler: makeHandler({ prisma }) };
}

describe('#23990 — l’ordre d’APPLICATION des verbes de frappe d’une socket', () => {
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

  it('un arrêt émis DERRIÈRE un démarrage retracte la pastille', async () => {
    const { socket, handler } = scene();

    // Dos à dos, comme Socket.IO les livre. Aucune ficelle de harnais.
    const started = handler.handleTypingStart(socket, { conversationId: CONV_ID });
    const stopped = handler.handleTypingStop(socket, { conversationId: CONV_ID });
    await Promise.all([started, stopped]);

    expect(emittedEvents(socket)).toContain(SERVER_EVENTS.TYPING_STOP);
  });

  it("l'arrêt s'applique APRÈS le démarrage, jamais avant", async () => {
    const { socket, handler } = scene();

    const started = handler.handleTypingStart(socket, { conversationId: CONV_ID });
    const stopped = handler.handleTypingStop(socket, { conversationId: CONV_ID });
    await Promise.all([started, stopped]);

    // L'ordre d'ANNONCE suit l'ordre d'émission : la pastille s'allume puis
    // s'éteint. Un arrêt appliqué avant le démarrage rendrait l'inverse — ou,
    // sous le défaut du dépôt, ne rendrait que l'allumage.
    const typingEvents = emittedEvents(socket).filter(
      (event) => event === SERVER_EVENTS.TYPING_START || event === SERVER_EVENTS.TYPING_STOP,
    );
    expect(typingEvents).toEqual([SERVER_EVENTS.TYPING_START, SERVER_EVENTS.TYPING_STOP]);
  });

  /**
   * CE QUE CETTE SUITE NE PROUVE PAS, et pourquoi — « deux sockets ne
   * s'attendent pas », le quatrième témoin du cycle 303.
   *
   * Il n'est pas écrit ici parce qu'il n'est pas OBSERVABLE sur ce handler, et
   * c'est mesuré, pas supposé : l'étranglement de `typing:start` est keyé
   * `userId:conversationId` et vaut 2 s (`TYPING_THROTTLE_MS`), si bien que de
   * deux sockets du MÊME compte dans la MÊME conversation, une seule émet — et
   * laquelle dépend de l'ordre des microtasks. Un témoin posé là rend `[]` pour
   * l'une des deux, sans que la file y soit pour rien (mesuré en l'écrivant).
   *
   * Le porter sur deux conversations distinctes exigerait une seconde scène
   * d'audience (les occupants de `makeRoomIo` ne portent que la room de
   * `CONV_ID`, donc une autre conversation rendrait un verdict qui TAIT la
   * frappe). La propriété est donc portée par la clé elle-même — la SOCKET, et
   * la doctrine de `serial-queue.ts` qui dit pourquoi — et par le témoin de la
   * file partagée, qui l'exerce directement.
   */

  it('la room visée reste celle de la conversation', async () => {
    const { socket, handler } = scene();

    const started = handler.handleTypingStart(socket, { conversationId: CONV_ID });
    const stopped = handler.handleTypingStop(socket, { conversationId: CONV_ID });
    await Promise.all([started, stopped]);

    expect(socket.to).toHaveBeenCalledWith(ROOMS.conversation(CONV_ID));
  });
});
