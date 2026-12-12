/**
 * `POST /conversations/:id/messages` — un refus d'admission d'un sticker par
 * référence rend 400 AVEC son code (#23422). Sans lui, le client ne distingue pas
 * un refus définitif de la référence d'une erreur passagère, qui rend le même 400
 * générique : il retirerait la bulle sur une panne, ou rejouerait un refus sans fin.
 *
 * La règle vit dans `stickerRefAdmission.ts` / `messageStickerRefSend.ts` ; ce
 * fichier ne prouve que le transport HTTP.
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

import { STICKER_REF_REFUSALS } from '../../../../services/stickers/stickerRefAdmission';
import { STICKER_TYPE_WITHOUT_REFERENCE } from '../../../../services/messaging/messageStickerRefSend';

const STICKER = { ref: { kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'carte', alt: 'Carte' } };

describe('POST /conversations/:id/messages — le refus d\'un sticker par référence dit son code (#23422)', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const codes = [...Object.values(STICKER_REF_REFUSALS), STICKER_TYPE_WITHOUT_REFERENCE];

  it.each(codes)('rend 400 avec le code %s', async (code) => {
    const handleMessage = jest.fn().mockResolvedValue({ success: false, error: 'Sticker refusé', code, data: null });
    app = await buildApp(handleMessage);

    const res = await app.inject({
      method: 'POST',
      url: `/conversations/${CONV_ID}/messages`,
      payload: { messageType: 'sticker', sticker: STICKER },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ success: false, code, error: 'Sticker refusé' });
  });

  it('une erreur interne garde son 400 générique, sans code', async () => {
    const handleMessage = jest.fn().mockResolvedValue({
      success: false, error: 'Erreur interne lors de l\'envoi du message', code: 'INTERNAL_ERROR', data: null,
    });
    app = await buildApp(handleMessage);

    const res = await app.inject({
      method: 'POST',
      url: `/conversations/${CONV_ID}/messages`,
      payload: { messageType: 'sticker', sticker: STICKER },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBeUndefined();
  });
});
