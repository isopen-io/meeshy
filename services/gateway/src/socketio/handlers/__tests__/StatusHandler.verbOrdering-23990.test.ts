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
 * Tout ce que la socket a émis, QUEL QUE SOIT le rang de l'appel à `to()`, et
 * chaque émission UNE seule fois.
 *
 * Lire `socket.to.mock.results[1]` — l'idiome des suites voisines — ne peut pas
 * servir ici : sous le défaut, l'arrêt sort AVANT d'appeler `to()`, donc le
 * second résultat n'existe pas et l'assertion tombe sur `undefined` au lieu de
 * nommer ce qui manque.
 */
function emittedEvents(socket: { to: unknown }): readonly string[] {
  // `makeSocket` rend le MÊME objet à chaque `socket.to(...)` (un
  // `mockReturnValue`, pas un `mockImplementation`). Compter par RÉSULTAT
  // d'appel comptait donc chaque émission autant de fois qu'il y a eu d'appels
  // à `to()` — deux verbes, deux fois la même paire. On dédoublonne par
  // IDENTITÉ de l'émetteur, et c'est le témoin ORDONNÉ qui l'a vu : celui qui
  // demandait seulement « un `typing:stop` est-il parti ? » y était insensible.
  const seen = new Set<object>();
  const emitters = ((socket.to as jest.Mock).mock.results as Array<{ value?: object }>)
    .map((result) => result.value)
    .filter((value): value is object => value !== undefined && !seen.has(value) && seen.add(value) !== undefined);

  return emitters.flatMap((emitter) => {
    const value = emitter as { emit?: jest.Mock; except?: jest.Mock };
    const direct = value.emit?.mock.calls ?? [];
    const exceptSeen = new Set<object>();
    const excepted = ((value.except?.mock.results ?? []) as Array<{ value?: object }>)
      .map((result) => result.value)
      .filter((v): v is object => v !== undefined && !exceptSeen.has(v) && exceptSeen.add(v) !== undefined)
      .flatMap((v) => (v as { emit?: jest.Mock }).emit?.mock.calls ?? []);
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

  it('deux sockets ne s’attendent pas — la clé est la SOCKET, pas le compte', async () => {
    const CONV_ID_2 = '507f1f77bcf86cd799439099';
    const dbUser = { id: USER_ID, username: 'alice', firstName: 'Alice', lastName: null, displayName: 'Alice' };
    const prisma = makePrisma({ user: { findUnique: jest.fn<any>().mockResolvedValue(dbUser) } });
    const first = makeSocket({ id: 'socket-first' });
    const second = makeSocket({ id: 'socket-second' });
    const handler = makeHandler({
      prisma,
      socketToUser: new Map([['socket-first', USER_ID], ['socket-second', USER_ID]]),
      userSockets: new Map([[USER_ID, new Set(['socket-first', 'socket-second'])]]),
    });

    // La PREMIÈRE socket est parquée sur sa normalisation ; la seconde doit
    // passer quand même. Ici la chorégraphie du harnais est légitime — elle
    // crée la CONTENTION, elle ne rétablit pas l'ordre que le code doit
    // garantir (c'est la distinction du cycle 303).
    let release: (id: string) => void = () => undefined;
    mockNormalizeConversationId
      .mockImplementationOnce(() => new Promise<string>((resolve) => { release = resolve; }))
      .mockResolvedValue(CONV_ID_2);

    const blocked = handler.handleTypingStart(first, { conversationId: CONV_ID });
    await handler.handleTypingStart(second, { conversationId: CONV_ID_2 });

    // Les deux fils sont DISTINCTS : l'étranglement, keyé `(compte, fil)`, ne
    // coalesce donc pas la seconde annonce — sans quoi ce témoin ne pourrait
    // pas tomber (mesuré : sur un MÊME fil, une seule des deux émet, et
    // laquelle dépend de l'ordre des microtasks).
    expect(emittedEvents(second)).toContain(SERVER_EVENTS.TYPING_START);

    release(CONV_ID);
    await blocked;
  });

  it('la room visée reste celle de la conversation', async () => {
    const { socket, handler } = scene();

    const started = handler.handleTypingStart(socket, { conversationId: CONV_ID });
    const stopped = handler.handleTypingStop(socket, { conversationId: CONV_ID });
    await Promise.all([started, stopped]);

    expect(socket.to).toHaveBeenCalledWith(ROOMS.conversation(CONV_ID));
  });
});
