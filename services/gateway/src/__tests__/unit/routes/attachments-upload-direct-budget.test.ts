/**
 * @jest-environment node
 *
 * L'envoi direct lit ses pièces en mémoire : la requête entière tient donc dans un budget. Au-delà, le corps est lu
 * jusqu'au bout sans être gardé (#13820), puis le refus nomme l'envoi en continu.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import { Readable } from 'node:stream';
import multipart from '@fastify/multipart';

const mockUploadMultiple = jest.fn<any>();
jest.mock('../../../services/attachments', () => ({
  ...(jest.requireActual('../../../services/attachments') as Record<string, unknown>),
  AttachmentService: jest.fn().mockImplementation(() => ({
    uploadMultiple: (...args: any[]) => mockUploadMultiple(...args),
    validateFile: () => ({ valid: true }),
  })),
}));

import { registerUploadRoutes } from '../../../routes/attachments/upload';
import { readPartWithin } from '../../../routes/attachments/uploadDestination';
import { DIRECT_UPLOAD_MAX_BYTES, directUploadBudget } from '../../../services/attachments/upload-admission';

const USER_ID = '507f1f77bcf86cd799439011';
const BOUNDARY = 'budget';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const body = (sizes: readonly number[]) =>
  Buffer.concat([
    ...sizes.flatMap((size, index) => [
      Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="files"; filename="p${index}.png"\r\nContent-Type: image/png\r\n\r\n`),
      PNG,
      Buffer.alloc(size - PNG.length, 1),
      Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${BOUNDARY}--\r\n`),
  ]);

const prisma = { conversationShareLink: { findUnique: jest.fn<any>() } };

describe('POST /attachments/upload — budget d’une requête directe', () => {
  let app: FastifyInstance;
  const post = (sizes: readonly number[]) =>
    app.inject({ method: 'POST', url: '/attachments/upload', headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }, payload: body(sizes) });

  beforeEach(async () => {
    process.env.UPLOAD_DIRECT_MAX_BYTES = '4096';
    mockUploadMultiple.mockReset().mockImplementation(async (files: unknown[]) => ({ uploaded: files.map((_, index) => ({ id: `att-${index}` })), failed: [] }));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    await app.register(multipart, { limits: { fileSize: 1024 * 1024 } });
    registerUploadRoutes(app, async (req: any) => {
      req.authContext = { isAuthenticated: true, isAnonymous: false, userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER' }, participantId: null };
    }, prisma as any);
    await app.ready();
  });

  afterEach(async () => {
    delete process.env.UPLOAD_DIRECT_MAX_BYTES;
    await app.close();
  });

  it('une requête sous le budget passe avec toutes ses pièces', async () => {
    const response = await post([2000, 2000]);

    expect(response.statusCode).toBe(200);
    expect((mockUploadMultiple.mock.calls[0][0] as { size: number }[]).map((file) => file.size)).toEqual([2000, 2000]);
  });

  it('le budget est celui de la requête : la pièce qui le dépasse refuse l’ensemble, sans rien stocker', async () => {
    const response = await post([2000, 2000, 2000]);

    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ success: false, code: 'USE_RESUMABLE_UPLOAD' });
    expect(mockUploadMultiple).not.toHaveBeenCalled();
  });

  it('une pièce au-delà du budget est lue jusqu’au bout sans être gardée', async () => {
    let served = 0;
    const flux = Readable.from((function* () { for (; served < 50; served++) yield Buffer.alloc(1024, 1); })());

    expect(await readPartWithin(flux, 4096)).toBeNull();
    expect(served).toBe(50);
    expect(await readPartWithin(Readable.from([Buffer.from('ab'), Buffer.from('cd')]), 4)).toEqual(Buffer.from('abcd'));
  });

  it('une pièce coupée par la limite de taille du serveur n’est jamais gardée tronquée', async () => {
    const app2 = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    await app2.register(multipart, { limits: { fileSize: 1024 } });
    registerUploadRoutes(app2, async (req: any) => {
      req.authContext = { isAuthenticated: true, isAnonymous: false, userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER' }, participantId: null };
    }, prisma as any);
    const response = await app2.inject({ method: 'POST', url: '/attachments/upload', headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }, payload: body([2000]) });
    await app2.close();

    expect(response.statusCode).toBe(413);
    expect(mockUploadMultiple).not.toHaveBeenCalled();
  });

  it('sans réglage, le budget laisse passer deux fois le plus gros envoi direct des clients', () => {
    expect(DIRECT_UPLOAD_MAX_BYTES).toBe(100 * 1024 * 1024);
    expect(directUploadBudget({})).toBe(DIRECT_UPLOAD_MAX_BYTES);
    expect(directUploadBudget({ UPLOAD_DIRECT_MAX_BYTES: 'pas un nombre' })).toBe(DIRECT_UPLOAD_MAX_BYTES);
  });
});
