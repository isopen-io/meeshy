/**
 * #21033 — un message n'est JAMAIS refusé pour avoir nommé trop de monde.
 *
 * La loi du plafond de mentions est écrite une fois, dans
 * `validation/mention-list.ts`, et elle TRONQUE : « les deux sources décrivent
 * la même intention, et un message ne doit pas échouer pour avoir nommé trop
 * de monde là où l'autre chemin se contente d'en retenir cinquante ». Elle
 * s'applique au point où les deux sources convergent
 * (`computeValidatedMentions`), donc sur les DEUX transports.
 *
 * `messageValidationHook` posait, en amont de trois routes REST, un REFUS en
 * 400 sur un COMPTE TEXTUEL de `@mot` — ni la même règle, ni la même unité,
 * ni le même comportement :
 *
 * | | la loi (`computeValidatedMentions`) | le refus REST |
 * |---|---|---|
 * | unité | PERSONNES distinctes, dédoublonnées (#17073) | occurrences de `/@([\w-]+)/` |
 * | qui compte | un membre de la conversation nommable | n'importe quel `@mot`, une adresse e-mail comprise |
 * | verdict | tronque à cinquante | **refuse l'envoi entier** |
 * | transports | REST **et** socket | REST seulement |
 *
 * Les deux témoins ci-dessous nomment ZÉRO personne et étaient refusés en 400,
 * avec « Trop de mentions (51/50). Veuillez réduire le nombre de mentions. »
 * Le même contenu passait par le transport socket, où aucun équivalent n'existe.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { MessageTranslationService } from '../../../services/message-translation/MessageTranslationService';

const SENDER_ID = '507f1f77bcf86cd799439001';
const OTHER_ID = '507f1f77bcf86cd799439002';
const CONV_ID = '507f1f77bcf86cd7994390aa';
const PARTICIPANT_ID = '507f1f77bcf86cd7994390bb';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })),
  },
  performanceLogger: { withTiming: jest.fn(async (_n: unknown, fn: () => unknown) => fn()) },
}));

const handleMessageHolder: { fn: (...args: unknown[]) => Promise<unknown> } = {
  fn: async () => ({ success: true, data: { id: 'm1', conversationId: CONV_ID } }),
};

jest.mock('../../../services/messaging/MessagingService', () => ({
  MessagingService: jest.fn().mockImplementation(() => ({
    handleMessage: (...args: unknown[]) => handleMessageHolder.fn(...args),
  })),
}));

function createMockPrisma(): PrismaClient {
  return {
    conversation: {
      findUnique: jest.fn(async () => ({ type: 'group', participants: [{ userId: SENDER_ID }, { userId: OTHER_ID }] })),
      findFirst: jest.fn(async () => ({ id: CONV_ID })),
    },
    participant: { findFirst: jest.fn(async () => ({ id: PARTICIPANT_ID })) },
    user: { findFirst: jest.fn(async () => null) },
  } as unknown as PrismaClient;
}

async function buildApp(prisma: PrismaClient): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('notificationService', {} as never);
  app.decorate('socketIOHandler', undefined as never);

  const optionalAuth = async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    (request as unknown as Record<string, unknown>).authContext = {
      type: 'registered',
      isAuthenticated: true,
      isAnonymous: false,
      userId: SENDER_ID,
      registeredUser: { id: SENDER_ID },
      hasFullAccess: true,
    };
  };

  const translationService = {} as MessageTranslationService;
  const { registerMessagesRoutes } = await import('../../../routes/conversations/messages');
  registerMessagesRoutes(app, prisma, translationService, optionalAuth, optionalAuth);
  await app.ready();
  return app;
}

async function send(content: string): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const app = await buildApp(createMockPrisma());
  try {
    const res = await app.inject({
      method: 'POST',
      url: `/conversations/${CONV_ID}/messages`,
      headers: { authorization: 'Bearer x' },
      payload: { content, clientMessageId: 'cid_11111111-1111-4111-8111-111111111111' },
    });
    return { statusCode: res.statusCode, body: res.json() as Record<string, unknown> };
  } finally {
    await app.close();
  }
}

describe('#21033 — le compte TEXTUEL de `@mot` ne refuse plus un envoi REST', () => {
  it("n'oppose pas « trop de mentions » à cinquante-et-une ADRESSES E-MAIL, qui ne nomment personne", async () => {
    const content = Array.from({ length: 51 }, (_, i) => `facture${i}@exemple.com`).join(' ');

    const handleMessage = jest.fn(async () => ({ success: true, data: { id: 'm1', conversationId: CONV_ID } }));
    handleMessageHolder.fn = handleMessage as never;

    const { statusCode, body } = await send(content);

    expect(statusCode).not.toBe(400);
    expect(JSON.stringify(body)).not.toContain('Trop de mentions');
    expect(handleMessage).toHaveBeenCalled();
  });

  it("n'oppose pas « trop de mentions » à UNE personne nommée cinquante-et-une fois", async () => {
    const content = Array.from({ length: 51 }, () => '@alice').join(' ');

    const handleMessage = jest.fn(async () => ({ success: true, data: { id: 'm1', conversationId: CONV_ID } }));
    handleMessageHolder.fn = handleMessage as never;

    const { statusCode, body } = await send(content);

    expect(statusCode).not.toBe(400);
    expect(JSON.stringify(body)).not.toContain('Trop de mentions');
    expect(handleMessage).toHaveBeenCalled();
  });
});
