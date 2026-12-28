/**
 * translation-non-blocking-participant.test.ts
 *
 * POST /translate (CAS 2 — new message) used to call `messagingService.handleMessage`
 * with the raw `authContext.userId` as the second argument.
 * `MessagingService.handleMessage` expects a `Participant.id` there — passing
 * a `User.id` only works by accident, via a DEPRECATED fallback path that logs
 * an error and burns an extra query on every single non-blocking translation
 * request. This route should resolve the `Participant.id` up front instead,
 * exactly like `POST /conversations/:id/messages` already does.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { MessageTranslationService } from '../../../services/message-translation/MessageTranslationService';
import type { MessagingService } from '../../../services/messaging/MessagingService';
import { resetCacheStore } from '../../../services/CacheStore';

const USER_ID = '507f1f77bcf86cd799439001';
const CONV_ID = '507f1f77bcf86cd7994390aa';
const PARTICIPANT_ID = '507f1f77bcf86cd7994390bb';
const ANON_PARTICIPANT_ID = '507f1f77bcf86cd7994390cc';
const PEER_ID = '507f1f77bcf86cd799439002';

const GROUP = { type: 'group', participants: [{ userId: USER_ID }] };
const DIRECT = { type: 'direct', participants: [{ userId: USER_ID }, { userId: PEER_ID }] };

function buildAuthenticate(authContext: Record<string, unknown>) {
  return async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    (request as unknown as Record<string, unknown>).authContext = authContext;
  };
}

async function buildApp(opts: {
  prisma: PrismaClient;
  handleMessage: (...args: unknown[]) => Promise<unknown>;
  authContext: Record<string, unknown>;
  broadcastMessage?: (...args: unknown[]) => Promise<void>;
}): Promise<FastifyInstance> {
  // strict: false because the real translateRequestSchema uses the `example` keyword
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', opts.prisma);
  app.decorate('translationService', {} as MessageTranslationService);
  app.decorate('messagingService', {
    handleMessage: opts.handleMessage,
  } as unknown as MessagingService);
  app.decorate('authenticate', buildAuthenticate(opts.authContext));
  app.decorate('socketIOHandler', { broadcastMessage: opts.broadcastMessage ?? (async () => undefined) } as unknown as FastifyInstance['socketIOHandler']);

  const { translationRoutes } = await import('../../../routes/translation-non-blocking');
  await app.register(translationRoutes);
  await app.ready();
  return app;
}

describe('POST /translate (new message) — Participant.id resolution', () => {
  it('resolves Participant.id via participant.findFirst and passes it to handleMessage', async () => {
    const handleMessage = jest.fn(async (..._args: unknown[]) => ({ success: true, data: {} }));
    const participantFindFirst = jest.fn(async (..._args: unknown[]) => ({ id: PARTICIPANT_ID }));
    const prisma = {
      conversation: { findFirst: jest.fn(async (..._args: unknown[]) => ({ id: CONV_ID })), findUnique: async () => GROUP },
      participant: { findFirst: participantFindFirst },
    } as unknown as PrismaClient;

    const app = await buildApp({
      prisma,
      handleMessage,
      authContext: { userId: USER_ID, isAnonymous: false },
    });

    const res = await app.inject({
      method: 'POST',
      url: '/translate',
      payload: { text: 'hello', target_language: 'fr', conversation_id: CONV_ID },
    });

    expect(res.statusCode).toBe(200);
    expect(participantFindFirst).toHaveBeenCalledWith({
      where: { userId: USER_ID, conversationId: CONV_ID, isActive: true },
      select: { id: true },
    });
    expect(handleMessage).toHaveBeenCalledTimes(1);
    const [, participantIdArg] = handleMessage.mock.calls[0] as unknown as [unknown, string];
    expect(participantIdArg).toBe(PARTICIPANT_ID);
    expect(participantIdArg).not.toBe(USER_ID);

    await app.close();
  });

  it('never invokes the legacy userId-as-participantId fallback (no participant lookup miss forwarded)', async () => {
    const handleMessage = jest.fn(async (..._args: unknown[]) => ({ success: true, data: {} }));
    const participantFindFirst = jest.fn(async (..._args: unknown[]) => null);
    const prisma = {
      conversation: { findFirst: jest.fn(async (..._args: unknown[]) => ({ id: CONV_ID })) },
      participant: { findFirst: participantFindFirst },
    } as unknown as PrismaClient;

    const app = await buildApp({
      prisma,
      handleMessage,
      authContext: { userId: USER_ID, isAnonymous: false },
    });

    const res = await app.inject({
      method: 'POST',
      url: '/translate',
      payload: { text: 'hello', target_language: 'fr', conversation_id: CONV_ID },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ success: false, code: 'WRITE_NOT_PERMITTED' });
    // No active Participant found for this user/conversation — handleMessage
    // must NOT be called with the raw userId as a stand-in participantId.
    expect(handleMessage).not.toHaveBeenCalled();

    await app.close();
  });

  it('uses authContext.participantId directly for anonymous senders, skipping the DB lookup', async () => {
    const handleMessage = jest.fn(async (..._args: unknown[]) => ({ success: true, data: {} }));
    const participantFindFirst = jest.fn(async (..._args: unknown[]) => ({ id: PARTICIPANT_ID }));
    const prisma = {
      conversation: { findFirst: jest.fn(async (..._args: unknown[]) => ({ id: CONV_ID })) },
      participant: { findFirst: participantFindFirst },
    } as unknown as PrismaClient;

    const app = await buildApp({
      prisma,
      handleMessage,
      authContext: {
        userId: USER_ID,
        isAnonymous: true,
        participantId: ANON_PARTICIPANT_ID,
        displayName: 'Guest',
      },
    });

    const res = await app.inject({
      method: 'POST',
      url: '/translate',
      payload: { text: 'hello', target_language: 'fr', conversation_id: CONV_ID },
    });

    expect(res.statusCode).toBe(200);
    expect(participantFindFirst).not.toHaveBeenCalled();
    expect(handleMessage).toHaveBeenCalledTimes(1);
    const [, participantIdArg] = handleMessage.mock.calls[0] as unknown as [unknown, string];
    expect(participantIdArg).toBe(ANON_PARTICIPANT_ID);

    await app.close();
  });
});

/** Cet envoi hérité répondait « envoyé » avant d'écrire : un refus ou une panne se lisait comme un succès. */
describe('POST /translate (new message) — la réponse dit ce qui est arrivé au message', () => {
  const send = async (
    handleMessage: (...args: unknown[]) => Promise<unknown>,
    { conversation = GROUP, blockBetween = null }: { readonly conversation?: typeof GROUP; readonly blockBetween?: { readonly id: string } | null } = {}
  ) => {
    resetCacheStore();
    const broadcastMessage = jest.fn(async (..._args: unknown[]) => undefined);
    const app = await buildApp({
      prisma: {
        conversation: { findFirst: async () => ({ id: CONV_ID }), findUnique: async () => conversation },
        participant: { findFirst: async () => ({ id: PARTICIPANT_ID }), findMany: async () => conversation.participants },
        user: { findFirst: async () => blockBetween },
      } as unknown as PrismaClient,
      handleMessage,
      broadcastMessage,
      authContext: { userId: USER_ID, isAnonymous: false },
    });
    const response = await app.inject({ method: 'POST', url: '/translate', payload: { text: 'hello', target_language: 'fr', conversation_id: CONV_ID } });
    await app.close();
    return { response, broadcastMessage };
  };

  it('écrit : 200 après l’écriture, et les membres reçoivent le message', async () => {
    const steps: string[] = [];
    const message = { id: 'm1', conversationId: CONV_ID, content: 'hello' };
    const { response, broadcastMessage } = await send(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      steps.push('écrit');
      return { success: true, data: message };
    });

    expect(steps).toEqual(['écrit']);
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({ message: 'New message submitted for processing', conversationId: CONV_ID, targetLanguage: 'fr', status: 'processing' });
    expect(broadcastMessage).toHaveBeenCalledWith(message, CONV_ID);
  });

  it('un renvoi reconnu ne se diffuse pas deux fois', async () => {
    const { response, broadcastMessage } = await send(async () => ({ success: true, data: { id: 'm1', isDuplicate: true } }));

    expect(response.statusCode).toBe(200);
    expect(broadcastMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['WRITE_NOT_PERMITTED', 403],
    ['USER_BLOCKED', 403],
    ['GLOBAL_ADULTS_ONLY', 403],
    ['E2EE_PLAINTEXT_REFUSED', 400],
    ['SERVER_AT_REST_UNAVAILABLE', 503],
    ['MESSAGE_SEND_RETRYABLE', 503],
    [undefined, 400],
  ])('refusé (%s) : %s, avec son motif, et rien ne se diffuse', async (code, status) => {
    const { response, broadcastMessage } = await send(async () => ({ success: false, error: 'refus lisible', code }));

    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ success: false, error: 'refus lisible', ...(code ? { code } : {}) });
    expect(broadcastMessage).not.toHaveBeenCalled();
  });

  it('un tête-à-tête fermé par un blocage : 403 comme à l’envoi ordinaire, rien n’est écrit', async () => {
    const handleMessage = jest.fn(async (..._args: unknown[]) => ({ success: true, data: { id: 'm1' } }));

    const { response, broadcastMessage } = await send(handleMessage, { conversation: DIRECT, blockBetween: { id: PEER_ID } });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ success: false, code: 'USER_BLOCKED' });
    expect(handleMessage).not.toHaveBeenCalled();
    expect(broadcastMessage).not.toHaveBeenCalled();
    expect((await send(handleMessage, { conversation: DIRECT })).response.statusCode).toBe(200);
  });

  it('trop vite pour un nouveau venu : 429, et quand revenir', async () => {
    const { response } = await send(async () => ({ success: false, error: 'doucement', code: 'NEWCOMER_SLOW_MODE', retryAfter: 7 }));

    expect(response.statusCode).toBe(429);
    expect(response.headers['retry-after']).toBe('7');
  });

  it('une panne à l’écriture se dit : 500, jamais « envoyé »', async () => {
    expect((await send(async () => { throw new Error('base injoignable'); })).response.statusCode).toBe(500);
  });
});
