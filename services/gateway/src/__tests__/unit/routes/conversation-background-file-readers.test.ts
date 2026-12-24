/**
 * #26356 — QUI LIT LE FICHIER d'un fond de conversation, porte par porte : par identifiant,
 * sa miniature, sa fiche, l'adresse signée que la fiche remet, l'adresse nue et son alias
 * `/api`. De vrais fichiers sur le disque, de vraies signatures ; une base lue comme MongoDB.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, jest } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import Fastify, { type FastifyInstance } from 'fastify';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

import { registerDownloadRoutes } from '../../../routes/attachments/download';
import { attachmentLegacyFileRoutes } from '../../../routes/attachments';
import { registerMetadataRoutes } from '../../../routes/attachments/metadata';
import { readSigningKeys, readerFileUrlSigner } from '../../../services/attachments/readerFileSignature';
import {
  backgroundPiece, backgroundPrisma, BANNED, CLOSED_GUEST, CONVERSATION, ELSEWHERE, GONE, GUEST, MEMBER, OTHER_PIECE, photo, PIECE, SENDER, STRANGER, type BackgroundWorld, type Reader,
} from '../../helpers/background-file-world';
import { TINY_JPEG, writeStoredFile } from '../../helpers/background-media-files';

const DIR = `2026/12/${SENDER.user}`;
const KEY = `${DIR}/plage_3f2b0c1e-0000-4000-8000-000000000001.jpg`;
const THUMBNAIL = KEY.replace('.jpg', '_thumb.jpg');
const VARIANT = KEY.replace('.jpg', '_640w.webp');
const THUMBNAIL_BYTES = Buffer.concat([TINY_JPEG, Buffer.from('miniature')]);
const VARIANT_BYTES = Buffer.from('variante');
const CREATED_AT = new Date('2026-12-24T10:00:00Z');
const MESSAGE = '507f1f77bcf86cd799439e01';
const SPOKEN = { type: 'video', text: 'voix', language: 'fr', confidence: 0.9, source: 'whisper', segments: [{ text: 'voix', startMs: 0, endMs: 900 }] };

const WHO: Readonly<Record<string, Reader>> = { SENDER, MEMBER, GUEST, GONE, BANNED, STRANGER, CLOSED_GUEST };
type Who = keyof typeof WHO;
const nameOf = (reader: Reader): string => Object.keys(WHO).find((name) => WHO[name] === reader)!;

const piece = (over: Record<string, unknown> = {}) => backgroundPiece({
  filePath: KEY, fileUrl: KEY, thumbnailPath: THUMBNAIL, thumbnailUrl: THUMBNAIL, thumbHash: 'aGFzaA==', fileName: 'plage.jpg', originalName: 'plage.jpg',
  mimeType: 'image/jpeg', fileSize: TINY_JPEG.length, width: 1200, height: 800, createdAt: CREATED_AT,
  transcription: SPOKEN, translations: { en: { type: 'video', transcription: 'voice', url: `translated/${PIECE}_en.mp3`, createdAt: '2026-12-24T10:00:05.000Z' } }, metadata: { camera: 'X' }, ...over,
});

let uploadRoot: string;
const saved = { UPLOAD_PATH: process.env.UPLOAD_PATH, ATTACHMENT_URL_SIGNING_KEY: process.env.ATTACHMENT_URL_SIGNING_KEY };

beforeAll(async () => {
  uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'background-readers-'));
  process.env.UPLOAD_PATH = uploadRoot;
  await writeStoredFile(uploadRoot, KEY, TINY_JPEG);
  await writeStoredFile(uploadRoot, THUMBNAIL, THUMBNAIL_BYTES);
  await writeStoredFile(uploadRoot, VARIANT, VARIANT_BYTES);
});
beforeEach(() => { handed.length = 0; process.env.ATTACHMENT_URL_SIGNING_KEY = Buffer.alloc(32, 7).toString('base64'); });
afterAll(async () => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await fs.rm(uploadRoot, { recursive: true, force: true });
});

const contextOf = (reader: Reader) => reader.user
  ? { isAuthenticated: true, isAnonymous: false, type: 'registered', userId: reader.user }
  : { isAuthenticated: true, isAnonymous: true, type: 'anonymous', userId: reader.seat, participantId: reader.seat };

/** Ce que chaque route REMET au sérialiseur : un schéma de réponse qui tait une clé ne prouve pas qu'elle n'y est pas. */
const handed: unknown[] = [];

async function withApp<T>(world: BackgroundWorld, run: (get: (url: string, who?: Reader, headers?: Record<string, string>) => ReturnType<FastifyInstance['inject']>) => Promise<T>): Promise<T> {
  const prisma = backgroundPrisma({ pieces: [piece()], ...world });
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const identify = async (request: unknown) => {
    const who = (request as { headers: Record<string, string | undefined> }).headers['x-reader'] as Who | undefined;
    (request as { authContext?: unknown }).authContext = who ? contextOf(WHO[who]) : { isAuthenticated: false };
  };
  app.decorate('authenticate', identify);
  app.decorate('prisma', prisma as never);
  app.addHook('preSerialization', async (_request, _reply, payload) => { handed.push(payload); return payload; });
  await app.register(async (scope) => registerDownloadRoutes(scope, prisma as never), { prefix: '/api/v1' });
  await app.register(async (scope) => registerMetadataRoutes(scope, identify, prisma as never), { prefix: '/api/v1' });
  await app.register(attachmentLegacyFileRoutes, { prefix: '/api' });
  await app.ready();
  try {
    return await run((url, who, headers = {}) => app.inject({ method: 'GET', url, headers: { ...headers, ...(who ? { 'x-reader': nameOf(who) } : {}) } }) as never);
  } finally {
    await app.close();
  }
}

const BY_ID = `/api/v1/attachments/${PIECE}`;
const DETAIL = `${BY_ID}/metadata`;
const signedFor = (reader: Reader, storageKey = KEY) =>
  readerFileUrlSigner({ keys: readSigningKeys(), now: new Date() })!.sign({ storageKey, attachmentId: PIECE, readerParticipantId: reader.seat });

const CURRENT: BackgroundWorld = { sharedBackground: photo() };
const OTHERS_CLOSED: ReadonlyArray<[string, Reader]> = [['un membre parti', GONE], ['un membre banni', BANNED], ['un étranger', STRANGER], ['un invité dont le lien est fermé', CLOSED_GUEST]];

/** Chaque porte répond-elle « refusé » à ce lecteur ? L'adresse signée est celle qu'il aurait gardée d'avant. */
async function expectClosed(world: BackgroundWorld, reader: Reader): Promise<void> {
  await withApp(world, async (get) => {
    expect((await get(BY_ID, reader)).statusCode).toBe(403);
    expect((await get(`${BY_ID}/thumbnail`, reader)).statusCode).toBe(403);
    expect((await get(DETAIL, reader)).statusCode).toBe(404);
    for (const key of [KEY, THUMBNAIL, VARIANT]) expect((await get(signedFor(reader, key))).statusCode).toBe(404);
  });
}

async function expectOpen(world: BackgroundWorld, reader: Reader): Promise<void> {
  await withApp(world, async (get) => {
    const original = await get(BY_ID, reader);
    expect(original.statusCode).toBe(200);
    expect(original.rawPayload.equals(TINY_JPEG)).toBe(true);
    expect(original.headers['cache-control']).toBe('private, no-cache');
    expect((await get(`${BY_ID}/thumbnail`, reader)).rawPayload.equals(THUMBNAIL_BYTES)).toBe(true);

    const detail = await get(DETAIL, reader);
    expect(detail.statusCode).toBe(200);
    const { attachment } = detail.json().data;
    for (const [url, bytes] of [[attachment.fileUrl, TINY_JPEG], [attachment.thumbnailUrl, THUMBNAIL_BYTES]] as const) {
      expect(url).toContain(`/api/v1/attachments/signed/${PIECE}.${reader.seat}.`);
      const served = await get(url);
      expect(served.statusCode).toBe(200);
      expect(served.rawPayload.equals(bytes)).toBe(true);
      expect(served.headers['cache-control']).toBe('private, no-cache');
    }
  });
}

describe('le fond commun en cours', () => {
  it.each([['qui l’a envoyé', SENDER], ['un membre', MEMBER], ['un invité', GUEST]] as const)('%s le lit par toutes les portes qui connaissent leur lecteur', async (_label, reader) => {
    await expectOpen(CURRENT, reader);
  });

  it.each(OTHERS_CLOSED)('%s : toutes les portes se ferment', async (_label, reader) => {
    await expectClosed(CURRENT, reader);
  });

  it('sans session : refus', async () => {
    await withApp(CURRENT, async (get) => {
      expect((await get(BY_ID)).statusCode).toBe(403);
      expect((await get(DETAIL)).statusCode).toBe(401);
    });
  });
});

describe('un fichier qui n’est plus, ou n’a jamais été, le fond commun', () => {
  it.each([['ancien fond commun', { sharedBackground: photo(OTHER_PIECE) }], ['fond personnel', {}]] as ReadonlyArray<[string, BackgroundWorld]>)('%s : qui l’a envoyé le lit, personne d’autre', async (_label, world) => {
    await expectOpen(world, SENDER);
    for (const reader of [MEMBER, GUEST, GONE, BANNED, STRANGER]) await expectClosed(world, reader);
  });
});

describe('l’adresse nue ne connaît pas son lecteur', () => {
  it.each([['l’original', KEY], ['sa miniature', THUMBNAIL], ['une variante', VARIANT]])('%s : refusé sous /api/v1 comme sous /api, même en cours et même à son expéditeur', async (_label, key) => {
    await withApp(CURRENT, async (get) => {
      for (const prefix of ['/api/v1', '/api']) expect((await get(`${prefix}/attachments/file/${encodeURIComponent(key)}`, SENDER)).statusCode).toBe(404);
    });
  });

  it('avant d’être choisi, un envoi garde l’adresse nue que l’envoi a rendue', async () => {
    await withApp({ pieces: [piece({ wallpaperConversationId: null })] }, async (get) => {
      expect((await get(`/api/v1/attachments/file/${encodeURIComponent(KEY)}`)).rawPayload.equals(TINY_JPEG)).toBe(true);
    });
  });
});

describe('la fiche d’un fond', () => {
  const SERVED = { id: PIECE, mimeType: 'image/jpeg', fileSize: TINY_JPEG.length, thumbHash: 'aGFzaA==', width: 1200, height: 800, duration: null, isEncrypted: false, createdAt: CREATED_AT.toISOString() };

  it.each([['à un membre', MEMBER], ['à qui l’a envoyé', SENDER]] as const)('%s : de quoi le peindre, et rien d’autre', async (_label, reader) => {
    await withApp(CURRENT, async (get) => {
      const { fileUrl, thumbnailUrl, ...rest } = (await get(DETAIL, reader)).json().data.attachment;
      expect(rest).toEqual(SERVED);
      expect([fileUrl, thumbnailUrl].every((url) => typeof url === 'string')).toBe(true);
      expect(Object.keys((handed[0] as { data: { attachment: object } }).data.attachment).sort()).toEqual([...Object.keys(SERVED), 'fileUrl', 'thumbnailUrl'].sort());
    });
  });

  it('partie dans un message, la pièce a la fiche de toute pièce, et la marque de fond n’en sort pas', async () => {
    const message = {
      id: MESSAGE, conversationId: CONVERSATION, senderId: SENDER.seat, createdAt: new Date(Date.now() - 3_600_000), deletedAt: null, expiresAt: null, lifetimeEndsAt: null,
      viewOnceBurnAt: null, isViewOnce: false, isBlurred: false, effectFlags: 0, ephemeralDuration: null, isEncrypted: false, encryptionMode: null,
    };
    await withApp({ ...CURRENT, pieces: [piece({ messageId: MESSAGE, wallpaperConversationId: ELSEWHERE })], messages: [message] }, async (get) => {
      const detail = await get(DETAIL, MEMBER);
      expect(detail.json().data.attachment).toMatchObject({ id: PIECE, messageId: MESSAGE, fileName: 'plage.jpg' });
      expect(JSON.stringify(handed[0])).not.toContain(ELSEWHERE);
    });
  });

  it('une vidéo dit sa durée ; une pièce sans miniature n’en promet pas', async () => {
    await withApp({ ...CURRENT, pieces: [piece({ mimeType: 'video/mp4', duration: 4200, thumbnailUrl: null })] }, async (get) => {
      const { attachment } = (await get(DETAIL, MEMBER)).json().data;
      expect(attachment).toMatchObject({ mimeType: 'video/mp4', duration: 4200 });
      expect(attachment.thumbnailUrl ?? null).toBeNull();
    });
  });

  it('sans clé de signature, elle rend les adresses que la session du lecteur ouvre', async () => {
    delete process.env.ATTACHMENT_URL_SIGNING_KEY;
    await withApp(CURRENT, async (get) => {
      const { attachment } = (await get(DETAIL, MEMBER)).json().data;
      expect(attachment).toMatchObject({ fileUrl: BY_ID, thumbnailUrl: `${BY_ID}/thumbnail` });
      expect((await get(attachment.fileUrl, MEMBER)).rawPayload.equals(TINY_JPEG)).toBe(true);
    });
  });

  it('son expéditeur sans participation la lit encore, par les adresses que sa session ouvre', async () => {
    await withApp({ seats: { [SENDER.seat]: null } }, async (get) => {
      const { attachment } = (await get(DETAIL, SENDER)).json().data;
      expect(attachment.fileUrl).toBe(BY_ID);
      expect((await get(attachment.fileUrl, SENDER)).statusCode).toBe(200);
    });
  });

  it('elle se revalide : 304 tant que rien ne change, une adresse renouvelée se rend, 404 dès que le lecteur n’y a plus droit', async () => {
    const etag = await withApp(CURRENT, async (get) => {
      const first = await get(DETAIL, MEMBER);
      expect(first.headers['cache-control']).toBe('private, no-cache');
      const known = { 'if-none-match': String(first.headers.etag) };
      expect((await get(DETAIL, MEMBER, known)).statusCode).toBe(304);

      process.env.ATTACHMENT_URL_SIGNING_KEY = Buffer.alloc(32, 9).toString('base64');
      const renewed = await get(DETAIL, MEMBER, known);
      expect(renewed.statusCode).toBe(200);
      expect(renewed.json().data.attachment.fileUrl).not.toBe(first.json().data.attachment.fileUrl);
      return String(renewed.headers.etag);
    });
    await withApp({}, async (get) => {
      expect((await get(DETAIL, MEMBER, { 'if-none-match': etag })).statusCode).toBe(404);
    });
  });

  it('ses sous-titres restent à qui l’a envoyé : un fond se regarde, il ne se lit pas', async () => {
    await withApp(CURRENT, async (get) => {
      expect((await get(`${BY_ID}/subtitles/fr`, SENDER)).statusCode).toBe(200);
      for (const reader of [MEMBER, GUEST]) expect((await get(`${BY_ID}/subtitles/fr`, reader)).statusCode).toBe(404);
    });
  });
});
