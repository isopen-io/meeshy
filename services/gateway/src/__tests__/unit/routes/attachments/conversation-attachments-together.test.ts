/**
 * LA GALERIE NE PROPOSE À « REGARDER ENSEMBLE » QUE CE QUI SE LIT ENSEMBLE (#18817).
 *
 * La fiche d'un Proche liste les vidéos et audios de la conversation directe par
 * `GET /conversations/:id/attachments`. La porte de l'invitation (`togetherGate`)
 * refuse une pièce à vue unique, une pièce d'un message à vue unique et une pièce
 * d'un message ÉPHÉMÈRE ; la galerie ne sert pas les drapeaux du MESSAGE, donc le
 * client ne pouvait pas les écarter : il proposait un média que l'invitation
 * refusait ensuite d'une phrase neutre. `?together=true` applique en base la
 * même loi que la porte, sous une seule définition (`togetherPlayableAttachmentWhere`).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

const mockGetConversationAttachments = jest.fn<any>().mockResolvedValue([]);

jest.mock('../../../../services/attachments', () => {
  const actual = jest.requireActual<typeof import('../../../../services/attachments')>('../../../../services/attachments');
  return {
    ...actual,
    AttachmentService: jest.fn().mockImplementation(() => ({
      getAttachmentWithMetadata: jest.fn<any>().mockResolvedValue(null),
      getAttachment: jest.fn<any>().mockResolvedValue(null),
      deleteAttachment: jest.fn<any>().mockResolvedValue(undefined),
      getConversationAttachments: (...args: any[]) => mockGetConversationAttachments(...args),
    })),
  };
});

jest.mock('../../../../services/historyFloor', () => ({
  HISTORY_FLOOR_PARTICIPANT_SELECT: { id: true },
  loadHistoryFloor: jest.fn<any>().mockResolvedValue(null),
}));

jest.mock('../../../../services/personalHistoryFilter', () => ({
  loadPersonalHistoryHiding: jest.fn<any>().mockResolvedValue({ clearHistoryBefore: null, hiddenMessageIds: [] }),
  applyPersonalHistoryHiding: (where: unknown) => where,
}));

import { registerMetadataRoutes } from '../../../../routes/attachments/metadata';
import { designatedPieces } from '../../../helpers/designated-pieces';
import { togetherPlayableAttachmentWhere } from '../../../../services/together/togetherGate';
import { carrierMessageStillServesWhere } from '../../../../services/attachments/carrierMessageLifecycle';

const USER_ID = '507f1f77bcf86cd799439011';
const CONVERSATION_ID = '507f1f77bcf86cd799439022';
const NOW = new Date('2026-12-11T12:00:00.000Z');

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const prisma: any = {
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({ id: 'part-1', conversationId: CONVERSATION_ID }),
      findUnique: jest.fn<any>().mockResolvedValue(null),
    },
  };
  app.decorate('prisma', prisma);
  const authContext = { isAuthenticated: true, isAnonymous: false, userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER' } };
  const setAuth = async (req: FastifyRequest) => {
    (req as any).authContext = authContext;
  };
  await registerMetadataRoutes(app, setAuth, prisma);
  await app.ready();
  return app;
}

async function optionsFor(query: string): Promise<Record<string, unknown>> {
  const app = await buildApp();
  try {
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONVERSATION_ID}/attachments?${query}` });
    expect(res.statusCode).toBe(200);
    return mockGetConversationAttachments.mock.calls[0]?.[1] as Record<string, unknown>;
  } finally {
    await app.close();
  }
}

describe('GET /conversations/:id/attachments?together=true (#18817)', () => {
  beforeEach(() => mockGetConversationAttachments.mockClear());

  it('applique en base la loi de la porte « ensemble »', async () => {
    const options = await optionsFor('type=video&limit=6&together=true');
    expect(options.attachmentFilter).toEqual(togetherPlayableAttachmentWhere());
    expect(options.type).toBe('video');
    expect(options.limit).toBe(6);
  });

  it('sans le paramètre, la galerie sert comme avant : aucun filtre de plus', async () => {
    const options = await optionsFor('type=video&limit=6');
    expect(options.attachmentFilter).toBeUndefined();
  });

  it('`together=false` ne filtre rien', async () => {
    const options = await optionsFor('type=audio&together=false');
    expect(options.attachmentFilter).toBeUndefined();
  });
});

describe('togetherPlayableAttachmentWhere — la loi de la porte, écrite pour la base', () => {
  it('écarte la pièce à vue unique, le message à vue unique et le message éphémère', () => {
    expect(togetherPlayableAttachmentWhere()).toEqual({
      NOT: [
        { isViewOnce: true },
        { message: { isViewOnce: true } },
        { message: { expiresAt: { gt: new Date(0) } } },
      ],
    });
  });
});

describe('AttachmentService.getConversationAttachments — le filtre de pièce n’ouvre rien', () => {
  const { AttachmentService } = jest.requireActual<typeof import('../../../../services/attachments')>('../../../../services/attachments');

  const run = async (attachmentFilter: Record<string, unknown>) => {
    const findMany = jest.fn(async () => []) as jest.Mock<any>;
    const service = new AttachmentService({ message: { aggregateRaw: designatedPieces(['p-1']) }, messageAttachment: { findMany } } as unknown as PrismaClient);
    await service.getConversationAttachments(CONVERSATION_ID, { type: 'video', attachmentFilter, now: NOW });
    return (findMany.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
  };

  it('pose le filtre au niveau de la pièce, à côté des invariants du porteur', async () => {
    const where = await run(togetherPlayableAttachmentWhere());
    expect(where.NOT).toEqual(togetherPlayableAttachmentWhere().NOT);
    expect(where.message).toEqual({ conversationId: CONVERSATION_ID, ...carrierMessageStillServesWhere(NOW) });
    expect(where.mimeType).toBeDefined();
  });

  it('un filtre qui nommerait `message` ou `mimeType` ne desserre ni la conversation ni le genre', async () => {
    const where = await run({ message: { conversationId: 'autre' }, mimeType: { in: ['image/png'] } });
    expect(where.message).toEqual({ conversationId: CONVERSATION_ID, ...carrierMessageStillServesWhere(NOW) });
    expect(where.mimeType).not.toEqual({ in: ['image/png'] });
  });
});
