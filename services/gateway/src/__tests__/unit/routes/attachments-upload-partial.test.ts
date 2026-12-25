/**
 * `POST /attachments/upload` — un envoi dit ce qui n'a pas été gardé (#26467).
 *
 * Le vrai service et le vrai traitement par lot : seul le stockage d'une pièce est joué, réussi ou en panne.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { MAX_DIRECT_UPLOAD_FILES } from '@meeshy/shared/types/attachment';
import { UnsupportedMediaTypeError } from '../../../errors/custom-errors';
import { UploadProcessor, type UploadResult } from '../../../services/attachments/UploadProcessor';
import type { UploadQuota } from '../../../services/attachments/upload-quota';
import { registerUploadRoutes } from '../../../routes/attachments/upload';

const USER_ID = '507f1f77bcf86cd799439011';
const BOUNDARY = 'partiel26467';

const body = (contents: readonly string[]): string =>
  contents.map((content, index) =>
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="files"; filename="piece-${index}.bin"\r\n` +
    `Content-Type: application/octet-stream\r\n\r\n${content}\r\n`).join('') + `--${BOUNDARY}--\r\n`;

const stored = (id: string): UploadResult => ({
  id,
  messageId: null,
  fileName: `${id}.bin`,
  originalName: `${id}.bin`,
  mimeType: 'application/octet-stream',
  fileSize: 1,
  fileUrl: `/api/v1/attachments/file/${id}.bin`,
  uploadedBy: USER_ID,
  isAnonymous: false,
  createdAt: new Date(0),
} as UploadResult);

describe('POST /attachments/upload — les pièces qui échouent (#26467)', () => {
  const counted: number[] = [];
  const quota: UploadQuota = {
    check: async () => ({ allowed: true }),
    record: async ({ bytes }) => { counted.push(bytes); },
  };
  const store = jest.spyOn(UploadProcessor.prototype, 'uploadFile');
  let app: FastifyInstance;

  beforeEach(async () => {
    counted.length = 0;
    store.mockReset();
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    await app.register(multipart, { limits: { files: MAX_DIRECT_UPLOAD_FILES, fileSize: 100 } });
    await registerUploadRoutes(app, async (request: { authContext?: unknown }) => {
      request.authContext = { isAuthenticated: true, isAnonymous: false, userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER' }, participantId: null };
    }, {} as never, { uploadQuota: quota });
    await app.ready();
  });

  afterEach(async () => { await app.close(); });

  const send = (contents: readonly string[]) => app.inject({
    method: 'POST',
    url: '/attachments/upload',
    headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
    payload: body(contents),
  });

  it('aucune pièce gardée : c’est un échec, et le quota du jour ne bouge pas', async () => {
    store.mockRejectedValue(new Error('ENOSPC: no space left on device, /app/uploads'));

    const response = await send(['aaaa']);

    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({ success: false, error: 'Error uploading files' });
    expect(response.body).not.toContain('ENOSPC');
    expect(counted).toEqual([]);
  });

  it('aucune pièce gardée, pour un refus typé : le client reçoit ce refus', async () => {
    store.mockRejectedValue(new UnsupportedMediaTypeError('Photo illisible'));

    const response = await send(['aaaa']);

    expect(response.statusCode).toBe(415);
    expect(response.json()).toMatchObject({ success: false, message: 'Photo illisible' });
    expect(counted).toEqual([]);
  });

  it('une pièce sur trois échoue : la réponse dit laquelle, et le quota ne compte que les deux autres', async () => {
    store
      .mockResolvedValueOnce(stored('a'))
      .mockRejectedValueOnce(new UnsupportedMediaTypeError('Photo illisible'))
      .mockResolvedValueOnce(stored('c'));

    const response = await send(['aaaa', 'bbbbbbbb', 'cc']);

    expect(response.statusCode).toBe(200);
    expect(response.json().data.attachments.map(({ id }: { id: string }) => id)).toEqual(['a', 'c']);
    expect(response.json().data.failed).toEqual([{ index: 1, code: 'UNSUPPORTED_MEDIA_TYPE' }]);
    expect(counted).toEqual([6]);
  });

  it('un échec sans code annoncé ne montre rien de la panne', async () => {
    store
      .mockResolvedValueOnce(stored('a'))
      .mockRejectedValueOnce(Object.assign(new Error('no space'), { code: 'ENOSPC' }));

    expect((await send(['aaaa', 'bb'])).json().data.failed).toEqual([{ index: 1, code: 'PROCESSING_FAILED' }]);
  });

  it('tout est gardé : la réponse est celle d’avant', async () => {
    store.mockResolvedValueOnce(stored('a'));

    const response = await send(['aaaa']);

    expect(response.json().data).toEqual({ attachments: [expect.objectContaining({ id: 'a' })] });
    expect(counted).toEqual([4]);
  });

  it('trop de pièces, ou une pièce trop lourde : 413, jamais une panne', async () => {
    store.mockImplementation(async () => stored('a'));

    expect((await send(Array.from({ length: MAX_DIRECT_UPLOAD_FILES + 1 }, () => 'a'))).statusCode).toBe(413);
    expect((await send(['a'.repeat(101)])).statusCode).toBe(413);
    expect(store).not.toHaveBeenCalled();
    expect(counted).toEqual([]);
  });
});
