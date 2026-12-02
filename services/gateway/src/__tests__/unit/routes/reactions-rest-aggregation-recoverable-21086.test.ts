/**
 * #21086 — sur REST aussi, la lecture d'agrégation est RÉCUPÉRABLE.
 *
 * #21061 (PR #21049) a posé la loi sur le transport SOCKET : une panne de la
 * lecture d'agrégation sert l'événement **sans** son champ `aggregation`, et
 * les deux sorties — diffusion de room et entrée de file hors ligne — partent
 * quand même. Elle n'avait été appliquée qu'à `ReactionHandler`.
 *
 * Les deux routes REST sont, et leur propre commentaire le dit, « le transport
 * PRIMAIRE des réactions sur iOS ». Leur `createUpdateEvent` non gardé vit dans
 * le grand `try` de la route : une panne de lecture y tombe dans le `catch` et
 * rend **500 pour une réaction DÉJÀ COMMISE en base**.
 *
 * Et le rejeu scelle la panne au lieu de la réparer :
 *
 * | rejeu | ce que la route trouve | ce qu'elle fait |
 * |---|---|---|
 * | ajout | `addResult.unchanged` | rend 200 **avant** toute diffusion |
 * | retrait | `removed === false` | rend « already absent », sans diffusion |
 *
 * La réaction est donc en base et ne sera JAMAIS annoncée — ni aux pairs en
 * ligne, ni aux absents, dont l'entrée de file est le seul canal et que rien
 * ne rejoue. L'idempotence, bonne propriété, est ici ce qui rend la perte
 * définitive.
 *
 * Ces témoins assertent les TROIS effets que la panne emportait : le STATUT
 * servi, la diffusion de room, et l'entrée de file. Un témoin qui n'en
 * regarderait qu'un passerait au vert sur la moitié du correctif.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockAddReaction = jest.fn<any>();
const mockRemoveReaction = jest.fn<any>();
const mockCreateUpdateEvent = jest.fn<any>();

const mockSendSuccess = jest.fn<any>((reply: any, data: any, opts?: any) => {
  reply.statusCode = opts?.statusCode ?? 200;
  reply._body = { success: true, data };
  return reply;
});
const mockSendInternalError = jest.fn<any>((reply: any, msg: any) => {
  reply.statusCode = 500;
  reply._body = { success: false, error: msg };
  return reply;
});
const passThrough = (code: number) => jest.fn<any>((reply: any, msg: any) => {
  reply.statusCode = code;
  reply._body = { success: false, error: msg };
  return reply;
});
const mockSendBadRequest = passThrough(400);
const mockSendForbidden = passThrough(403);
const mockSendNotFound = passThrough(404);
const mockSendConflict = jest.fn<any>((reply: any, msg: any, opts?: any) => {
  reply.statusCode = 409;
  reply._body = { success: false, error: msg, code: opts?.code };
  return reply;
});

const mockNotifyReactionAdded = jest.fn<any>(async () => undefined);
const mockNotifyReactionRemoved = jest.fn<any>(async () => undefined);

jest.mock('../../../services/ReactionService', () => ({
  ReactionService: jest.fn<any>().mockImplementation(() => ({
    addReaction: (...args: any[]) => mockAddReaction(...args),
    removeReaction: (...args: any[]) => mockRemoveReaction(...args),
    createUpdateEvent: (...args: any[]) => mockCreateUpdateEvent(...args),
  })),
}));

jest.mock('../../../services/notifications/reactionNotify', () => ({
  notifyReactionAdded: (...args: any[]) => mockNotifyReactionAdded(...args),
  notifyReactionRemoved: (...args: any[]) => mockNotifyReactionRemoved(...args),
}));

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: jest.fn<any>().mockReturnValue(jest.fn<any>()),
  UnifiedAuthRequest: {},
}));

jest.mock('../../../utils/response', () => ({
  sendSuccess: (...args: any[]) => mockSendSuccess(...args),
  sendBadRequest: (...args: any[]) => mockSendBadRequest(...args),
  sendForbidden: (...args: any[]) => mockSendForbidden(...args),
  sendNotFound: (...args: any[]) => mockSendNotFound(...args),
  sendInternalError: (...args: any[]) => mockSendInternalError(...args),
  sendConflict: (...args: any[]) => mockSendConflict(...args),
}));

import reactionRoutes from '../../../routes/reactions';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

const USER_ID = '507f1f77bcf86cd799439011';
const MESSAGE_ID = '507f1f77bcf86cd799439022';
const CONV_ID = '507f1f77bcf86cd799439033';
const PARTICIPANT_ID = '507f1f77bcf86cd799439044';

const mockEmit = jest.fn();
const mockTo = jest.fn().mockReturnValue({ emit: mockEmit });
const mockGetIO = jest.fn().mockReturnValue({ to: mockTo });
const mockEnqueueOfflineReaction = jest.fn<any>(async () => undefined);
const mockGetManager = jest.fn().mockReturnValue({
  getIO: mockGetIO,
  enqueueOfflineReactionMutation: mockEnqueueOfflineReaction,
});

type RouteHandler = (req: any, reply: any) => Promise<any>;

function setup() {
  const routes: Record<string, Record<string, RouteHandler>> = {};
  const fastify: any = {
    prisma: {
      message: { findUnique: jest.fn<any>(async () => ({ conversationId: CONV_ID })), findFirst: jest.fn<any>() },
      participant: { findFirst: jest.fn<any>(async () => ({ id: PARTICIPANT_ID })) },
    },
    notificationService: {},
    log: { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() },
    post: jest.fn<any>((p: string, _o: any, h: RouteHandler) => { (routes['POST'] = routes['POST'] ?? {})[p] = h; }),
    get: jest.fn<any>((p: string, _o: any, h: RouteHandler) => { (routes['GET'] = routes['GET'] ?? {})[p] = h; }),
    delete: jest.fn<any>((p: string, _o: any, h: RouteHandler) => { (routes['DELETE'] = routes['DELETE'] ?? {})[p] = h; }),
    socketIOHandler: { getManager: mockGetManager },
    _routes: routes,
  };
  reactionRoutes(fastify);
  const reply: any = { _body: undefined, statusCode: 200, status: jest.fn<any>(), send: jest.fn<any>((b: any) => { reply._body = b; return reply; }) };
  reply.status.mockReturnValue(reply);
  return { fastify, reply };
}

function handlerOf(fastify: any, method: string, fragment: string): RouteHandler {
  const methodRoutes = fastify._routes[method] ?? {};
  const key = methodRoutes[fragment] ? fragment : Object.keys(methodRoutes).find(k => k.includes(fragment));
  if (!key) throw new Error(`No ${method} route matching '${fragment}'`);
  return methodRoutes[key];
}

function request(overrides: Record<string, any> = {}): any {
  return {
    params: {},
    body: {},
    query: {},
    authContext: { type: 'registered', isAnonymous: false, userId: USER_ID, hasFullAccess: true, participantId: PARTICIPANT_ID },
    ...overrides,
  };
}

/** La charge que la room a reçue pour cet événement, ou `undefined`. */
function emittedPayload(event: string): any {
  const call = mockEmit.mock.calls.find((c: any[]) => c[0] === event);
  return call?.[1];
}

describe('#21086 — une agrégation illisible n’emporte plus la diffusion REST, ni l’entrée de file, ni le statut', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTo.mockReturnValue({ emit: mockEmit });
    mockGetIO.mockReturnValue({ to: mockTo });
    mockEnqueueOfflineReaction.mockResolvedValue(undefined);
    mockGetManager.mockReturnValue({ getIO: mockGetIO, enqueueOfflineReactionMutation: mockEnqueueOfflineReaction });
    mockNotifyReactionAdded.mockResolvedValue(undefined);
    mockNotifyReactionRemoved.mockResolvedValue(undefined);
  });

  it('POST /reactions — la réaction est écrite, donc la réponse reste 201 et les DEUX sorties partent', async () => {
    const { fastify, reply } = setup();
    mockAddReaction.mockResolvedValue({ reaction: { id: 'r-1', messageId: MESSAGE_ID, emoji: '👍', participantId: PARTICIPANT_ID } });
    mockCreateUpdateEvent.mockRejectedValue(new Error('aggregation read down'));

    await handlerOf(fastify, 'POST', '/reactions')(request({ body: { messageId: MESSAGE_ID, emoji: '👍' } }), reply);

    expect(reply.statusCode).toBe(201);
    expect(mockSendInternalError).not.toHaveBeenCalled();
    expect(emittedPayload(SERVER_EVENTS.REACTION_ADDED)).toBeDefined();
    expect(mockEnqueueOfflineReaction).toHaveBeenCalled();
  });

  it('POST /reactions — la charge servie OMET `aggregation` : aucune agrégation de substitution n’est fabriquée', async () => {
    const { fastify, reply } = setup();
    mockAddReaction.mockResolvedValue({ reaction: { id: 'r-1', messageId: MESSAGE_ID, emoji: '👍', participantId: PARTICIPANT_ID } });
    mockCreateUpdateEvent.mockRejectedValue(new Error('aggregation read down'));

    await handlerOf(fastify, 'POST', '/reactions')(request({ body: { messageId: MESSAGE_ID, emoji: '👍' } }), reply);

    const payload = emittedPayload(SERVER_EVENTS.REACTION_ADDED);
    expect(payload).toMatchObject({ messageId: MESSAGE_ID, conversationId: CONV_ID, emoji: '👍', action: 'add' });
    expect('aggregation' in payload).toBe(false);
    const queued = mockEnqueueOfflineReaction.mock.calls[0]?.[0] as any;
    expect('aggregation' in (queued?.payload ?? {})).toBe(false);
  });

  it('DELETE /reactions/:messageId/:emoji — le retrait est écrit, donc 200 et les DEUX sorties partent', async () => {
    const { fastify, reply } = setup();
    mockRemoveReaction.mockResolvedValue(true);
    mockCreateUpdateEvent.mockRejectedValue(new Error('aggregation read down'));

    await handlerOf(fastify, 'DELETE', '/reactions/')(
      request({ params: { messageId: MESSAGE_ID, emoji: encodeURIComponent('👍') } }),
      reply,
    );

    expect(reply.statusCode).toBe(200);
    expect(mockSendInternalError).not.toHaveBeenCalled();
    const payload = emittedPayload(SERVER_EVENTS.REACTION_REMOVED);
    expect(payload).toMatchObject({ messageId: MESSAGE_ID, conversationId: CONV_ID, action: 'remove' });
    expect('aggregation' in payload).toBe(false);
    expect(mockEnqueueOfflineReaction).toHaveBeenCalled();
  });

  it('une agrégation LISIBLE voyage toujours — le repli ne remplace pas le cas nominal', async () => {
    const { fastify, reply } = setup();
    const aggregation = { emoji: '👍', count: 3, participantIds: ['p1', 'p2', 'p3'] };
    mockAddReaction.mockResolvedValue({ reaction: { id: 'r-1', messageId: MESSAGE_ID, emoji: '👍', participantId: PARTICIPANT_ID } });
    mockCreateUpdateEvent.mockResolvedValue({ messageId: MESSAGE_ID, conversationId: CONV_ID, participantId: PARTICIPANT_ID, userId: USER_ID, emoji: '👍', action: 'add', aggregation, timestamp: new Date() });

    await handlerOf(fastify, 'POST', '/reactions')(request({ body: { messageId: MESSAGE_ID, emoji: '👍' } }), reply);

    expect(reply.statusCode).toBe(201);
    expect(emittedPayload(SERVER_EVENTS.REACTION_ADDED)).toMatchObject({ aggregation });
  });
});
