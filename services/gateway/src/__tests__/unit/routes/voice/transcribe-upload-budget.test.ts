/**
 * Le fichier envoyé à `POST /voice/transcribe` se lit en mémoire : il a donc un plafond. Au-delà, le corps est lu
 * jusqu'au bout sans être gardé — un client qui écrit tout avant de lire reçoit sa réponse — puis refusé.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { registerTranslationRoutes } from '../../../../routes/voice/translation';

const MIB = 1024 * 1024;
const BOUNDARY = 'vocal';

type Part = { readonly name: string; readonly file?: string; readonly body: Buffer | string };
const formOf = (parts: readonly Part[]): Buffer =>
  Buffer.concat([
    ...parts.flatMap(({ name, file, body }) => [
      Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"${file ? `; filename="${file}"\r\nContent-Type: audio/wav` : ''}\r\n\r\n`),
      Buffer.from(body),
      Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${BOUNDARY}--\r\n`),
  ]);

describe('POST /voice/transcribe — le fichier a un plafond', () => {
  const transcribeOnly = jest.fn(async (_userId: string, _options: { audioBase64: string; audioFormat: string; language?: string }) => ({
    text: 'bonjour', language: 'fr', confidence: 1, source: 'whisper', segments: [], durationMs: 1000,
  }));
  let app: FastifyInstance;

  const start = async (fileSize: number) => {
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    await app.register(multipart, { limits: { fileSize, files: 5 } });
    app.decorate('authenticate', async (request: FastifyRequest) => {
      (request as unknown as { user: object }).user = { userId: '507f1f77bcf86cd799439011', role: 'USER' };
    });
    app.addHook('preValidation', async (request) => { (request as { body: unknown }).body ??= {}; });
    registerTranslationRoutes(app, { transcribeOnly } as never, undefined, '/voice', {} as never);
    await app.ready();
  };
  const post = (parts: readonly Part[]) =>
    app.inject({ method: 'POST', url: '/voice/transcribe', headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }, payload: formOf(parts) });

  beforeEach(() => { transcribeOnly.mockClear(); });
  afterEach(() => app.close());

  it('dix mégaoctets et un octet : refusé, et rien ne part au traducteur', async () => {
    await start(50 * MIB);

    const response = await post([{ name: 'file', file: 'long.wav', body: Buffer.alloc(10 * MIB + 1, 1) }, { name: 'language', body: 'fr' }]);

    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ success: false, error: 'AUDIO_TOO_LARGE' });
    expect(transcribeOnly).not.toHaveBeenCalled();
  });

  it('au-delà de la limite du serveur : le même refus, jamais une erreur interne', async () => {
    await start(MIB);

    expect((await post([{ name: 'file', file: 'long.wav', body: Buffer.alloc(2 * MIB, 1) }])).statusCode).toBe(413);
    expect(transcribeOnly).not.toHaveBeenCalled();
  });

  it('au plafond : transcrit, avec ses octets, son format et sa langue', async () => {
    await start(50 * MIB);
    const audio = Buffer.alloc(10 * MIB, 7);

    expect((await post([{ name: 'file', file: 'vocal.webm', body: audio }, { name: 'language', body: 'fr' }])).statusCode).toBe(200);
    const [, options] = transcribeOnly.mock.calls[0];
    expect(options).toMatchObject({ audioFormat: 'webm', language: 'fr' });
    expect(Buffer.from(options.audioBase64, 'base64').equals(audio)).toBe(true);
  });

  it('un fichier sous un autre nom est lu et jeté : il ne bloque pas la suite', async () => {
    await start(50 * MIB);

    const response = await post([{ name: 'pochette', file: 'image.wav', body: Buffer.alloc(MIB, 1) }, { name: 'file', file: 'vocal.wav', body: 'son' }]);

    expect(response.statusCode).toBe(200);
    expect(transcribeOnly.mock.calls[0][1].audioBase64).toBe(Buffer.from('son').toString('base64'));
  });
});
