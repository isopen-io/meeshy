/**
 * `POST /conversations/:id/messages` — l'origine déclarée (#21177) atteint
 * `handleMessage`, et une valeur inconnue n'est jamais un 400.
 *
 * La règle vit dans `messageOrigin.ts` ; ce fichier ne prouve que le
 * transport HTTP.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

import { registerSendMessageRoute } from '../../../../routes/conversations/messages-send';

const CONV_ID = '507f1f77bcf86cd799439022';
const PARTICIPANT_ID = '507f1f77bcf86cd799439099';

/** Identité anonyme minimale — la route ne lit rien d'autre pour ce chemin. */
async function fakeOptionalAuth(request: FastifyRequest): Promise<void> {
  (request as any).authContext = {
    isAuthenticated: true,
    isAnonymous: true,
    participantId: PARTICIPANT_ID,
  };
}

async function buildApp(handleMessage: jest.Mock): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const prisma = {
    participant: { findFirst: jest.fn() },
    conversation: { findUnique: jest.fn(), findFirst: jest.fn() },
    // #6870 — la route admet désormais chaque `attachmentId` (existe,
    // appartient à l'appelant) avant `handleMessage`. Ce fichier ne teste
    // pas cette admission (voir `messages-send-attachment-admission.test.ts`)
    // : la double reflète tout id demandé comme appartenant à l'appelant
    // anonyme de `fakeOptionalAuth`, pour isoler le seul comportement propre
    // à ce fichier — le statut HTTP d'un refus de `handleMessage`.
    messageAttachment: {
      findMany: jest.fn().mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(where.id.in.map((id) => ({ id, uploadedBy: PARTICIPANT_ID })))
      ),
    },
  } as never;
  registerSendMessageRoute(
    app as never,
    prisma,
    fakeOptionalAuth as never,
    () => ({ handleMessage }) as never,
    null as never
  );
  await app.ready();
  return app;
}

describe('POST /conversations/:id/messages — origine (#21177)', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const send = async (payload: Record<string, unknown>) => {
    const handleMessage = jest.fn().mockResolvedValue({ success: false, error: 'x', data: null });
    app = await buildApp(handleMessage);
    const res = await app.inject({ method: 'POST', url: `/conversations/${CONV_ID}/messages`, payload });
    return { res, handleMessage };
  };

  it('transmet l’origine déclarée à handleMessage', async () => {
    const { handleMessage } = await send({ content: 'Bonjour', origin: 'pasted' });
    expect(handleMessage).toHaveBeenCalledWith(expect.objectContaining({ origin: 'pasted' }), expect.anything());
  });

  it('ne refuse pas une valeur inconnue — la validation la laisse passer jusqu’à l’écriture', async () => {
    const { handleMessage } = await send({ content: 'Bonjour', origin: 'hologram' });
    expect(handleMessage).toHaveBeenCalledWith(expect.objectContaining({ origin: 'hologram' }), expect.anything());
  });
});
