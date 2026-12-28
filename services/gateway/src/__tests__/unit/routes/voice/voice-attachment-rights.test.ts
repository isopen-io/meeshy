/**
 * Demander la traduction ou la transcription d'un vocal suit les droits du message qui le porte.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import Fastify from 'fastify';
import { registerTranslationRoutes } from '../../../../routes/voice/translation';

const PIECE = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const READER = '507f1f77bcf86cd799439011';
const HOUR = 3_600_000;
const CONSENTED = { dataProcessingConsentAt: new Date(0), voiceDataConsentAt: new Date(0) };
const PLAIN = { isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null };

type Row = Record<string, unknown>;
type Selection = { readonly select: Row };
type World = {
  readonly piece?: Row | null;
  readonly message?: Row;
  readonly member?: boolean;
  readonly status?: Row;
  /** Ce que la passerelle a enregistré du lecteur : `consumed` (vue unique), `listened` (l'écoute). */
  readonly opened?: 'consumed' | 'listened';
  readonly author?: boolean;
  readonly user?: Row;
  readonly audio?: Row;
  readonly payload?: Row;
  readonly failing?: 'messageAttachment' | 'message' | 'participant' | 'user';
};

const selected = (row: Row | null, { select }: Selection): Row | null =>
  row === null
    ? null
    : Object.fromEntries(
        Object.entries(select)
          .filter(([, wanted]) => wanted)
          .map(([key, wanted]) => {
            const nested = typeof wanted === 'object' && wanted !== null && 'select' in wanted;
            return [key, nested ? selected((row[key] ?? null) as Row | null, wanted as Selection) : row[key]];
          }),
      );

const ROUTES = [
  ['/voice/translate', 'E2EE_NOT_TRANSLATABLE', 200],
  ['/voice/translate/async', 'E2EE_NOT_TRANSLATABLE', 202],
  ['/voice/transcribe', 'E2EE_NOT_TRANSCRIBABLE', 200],
] as const;

async function ask(url: string, world: World = {}) {
  const service = {
    getAttachmentWithTranscription: jest.fn(async () => ({ attachment: { id: PIECE }, transcription: null, translatedAudios: [] })),
    translateAttachment: jest.fn(async (_id: string, _options: Row) => ({ taskId: 't', attachment: { id: PIECE } })),
    transcribeAttachment: jest.fn(async () => ({ taskId: 't', attachment: { id: PIECE } })),
  };
  const message = {
    ...PLAIN, id: 'm', conversationId: 'c', senderId: 'p2', createdAt: new Date(), deletedAt: null, expiresAt: null, ephemeralDuration: null,
    conversation: { encryptionMode: null }, ...world.message,
  };
  const attached = { ...PLAIN, messageId: 'm', uploadedBy: 'autre', ...world.piece };
  const piece = world.piece === null ? null : { ...attached, message: attached.messageId === null ? null : message };
  const reader = { id: world.author ? 'p2' : 'p1', userId: READER, joinedAt: new Date(0) };
  const read = <T,>(table: World['failing'], answer: (query: Selection) => T) =>
    jest.fn(async (query: Selection) => {
      if (world.failing === table) throw new Error('mongodb://base-interne injoignable');
      return answer(query);
    });
  const prisma = {
    messageAttachment: { findUnique: read('messageAttachment', (query) => selected(piece, query)) },
    message: { findUnique: read('message', (query) => selected(message, query)) },
    participant: {
      findFirst: read('participant', () => (world.member === false ? null : reader)),
      findMany: read('participant', () => [reader]),
    },
    messageStatusEntry: { findFirst: jest.fn(async () => world.status ?? null), findMany: jest.fn(async () => (world.opened === 'consumed' ? [{ participantId: reader.id }] : [])) },
    attachmentStatusEntry: { findMany: jest.fn(async () => (world.opened === 'listened' ? [{ participantId: reader.id }] : [])) },
    user: { findUnique: read('user', (query) => selected({ ...CONSENTED, ...world.user }, query)) },
    userPreferences: { findUnique: jest.fn(async () => (world.audio ? { audio: world.audio } : null)) },
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (request) => {
    (request as { user?: unknown }).user = { userId: READER };
  });
  registerTranslationRoutes(app, {} as never, service as never, '/voice', prisma as never);
  const response = await app.inject({ method: 'POST', url, payload: { attachmentId: PIECE, targetLanguages: ['fr'], ...world.payload } });
  await app.close();
  const asked = [service.getAttachmentWithTranscription, service.translateAttachment, service.transcribeAttachment].reduce((total, call) => total + call.mock.calls.length, 0);
  return { status: response.statusCode, body: response.json() as Row, text: response.body, asked, translated: service.translateAttachment.mock.calls };
}

describe.each(ROUTES)('%s', (url, code, accepted) => {
  it('un membre demande un vocal ordinaire', async () => {
    const { status, asked } = await ask(url);
    expect(status).toBe(accepted);
    expect(asked).toBeGreaterThan(0);
  });

  it('une pièce pas encore envoyée reste à celui qui l’a déposée', async () => {
    expect((await ask(url, { piece: { messageId: null, uploadedBy: READER } })).status).toBe(accepted);
  });

  it.each<[string, World]>([
    ['d’une autre conversation', { member: false }],
    ['d’une autre conversation, chiffrée de bout en bout', { member: false, message: { conversation: { encryptionMode: 'e2ee' } } }],
    ['déposée par un autre et pas encore envoyée', { piece: { messageId: null } }],
    ['d’un message supprimé', { message: { deletedAt: new Date(Date.now() - HOUR) } }],
    ['d’un éphémère expiré', { message: { expiresAt: new Date(Date.now() - HOUR) } }],
    ['d’un éphémère expiré pour ce lecteur', { message: { ephemeralDuration: 60 }, status: { ephemeralExpiresAt: new Date(Date.now() - HOUR), viewedOnceAt: null } }],
    ['en vue unique déjà ouverte', { piece: { isViewOnce: true }, status: { ephemeralExpiresAt: null, viewedOnceAt: new Date(Date.now() - HOUR) } }],
  ])('une pièce %s répond comme une pièce inconnue', async (_name, world) => {
    const unknown = await ask(url, { piece: null });
    const { status, text, asked } = await ask(url, world);
    expect(unknown.status).toBe(404);
    expect(status).toBe(404);
    expect(text).toBe(unknown.text);
    expect(asked).toBe(0);
  });

  it.each([
    ['du message', { isEncrypted: true, encryptionMode: 'e2ee' }],
    ['de la conversation', { conversation: { encryptionMode: 'e2ee' } }],
  ])('un vocal que le serveur ne lit pas, par le chiffrement %s, se traite sur l’appareil', async (_name, message) => {
    const { status, body, asked } = await ask(url, { message });
    expect(status).toBe(403);
    expect(body).toMatchObject({ success: false, code });
    expect(asked).toBe(0);
  });

  it.each(['messageAttachment', 'message', 'participant'] as const)('une panne de base sur « %s » ne demande rien et ne dit rien', async (failing) => {
    const { status, body, text, asked } = await ask(url, { failing });
    expect(status).toBe(500);
    expect(body).toMatchObject({ success: false, error: 'INTERNAL_ERROR' });
    expect(text).not.toContain('mongodb');
    expect(asked).toBe(0);
  });
});

describe.each(ROUTES.slice(0, 2))('%s, avant d’envoyer un vocal à traduire', (url, _code, accepted) => {
  const ADULT = { birthDate: new Date('1980-01-01'), voiceProfileConsentAt: new Date(0), voiceCloningEnabledAt: new Date(0) };

  it.each<[string, World, string]>([
    ['la transcription', { user: { voiceDataConsentAt: null } }, 'AUDIO_TRANSCRIPTION_NOT_ENABLED'],
    ['la traduction', { audio: { audioTranslationEnabled: false } }, 'AUDIO_TRANSLATION_NOT_ENABLED'],
  ])('sans consentement à %s, rien ne part', async (_name, world, error) => {
    const { status, body, asked } = await ask(url, world);
    expect(status).toBe(403);
    expect(body).toMatchObject({ success: false, error });
    expect(asked).toBe(0);
  });

  it.each<[string, World, boolean]>([
    ['sans rien dire du clonage', {}, true],
    ['sans clonage', { payload: { generateVoiceClone: false } }, false],
    ['avec un clonage, sans avoir activé le sien (#26323)', { payload: { generateVoiceClone: true } }, true],
    ['avec un clonage consenti', { user: ADULT, payload: { generateVoiceClone: true } }, true],
  ])('un vocal demandé %s part au service', async (_name, world, generateVoiceClone) => {
    const { status, translated } = await ask(url, world);
    expect(status).toBe(accepted);
    expect(translated).toEqual([[PIECE, { targetLanguages: ['fr'], generateVoiceClone }]]);
  });

  it('un consentement illisible ne vaut pas accord', async () => {
    const { status, asked } = await ask(url, { failing: 'user' });
    expect(status).toBe(500);
    expect(asked).toBe(0);
  });
});

describe.each(ROUTES)('%s, un vocal protégé s’ouvre d’abord (#21818)', (url, e2eeCode, accepted) => {
  const code = e2eeCode.replace('E2EE', 'PROTECTED');
  const inAnHour = new Date(Date.now() + HOUR);

  it.each<[string, World]>([
    ['en vue unique dont seule l’écoute est déclarée', { piece: { isViewOnce: true }, opened: 'listened' }],
    ['en vue unique pas encore ouverte', { piece: { isViewOnce: true } }],
    ['d’un message en vue unique pas encore ouvert', { message: { isViewOnce: true } }],
    ['floutée', { piece: { isBlurred: true } }],
    ['d’un message flouté', { message: { isBlurred: true } }],
    ['d’un éphémère en cours', { message: { expiresAt: inAnHour } }],
  ])('une pièce %s ne part pas', async (_name, world) => {
    const { status, body, asked } = await ask(url, world);
    expect(status).toBe(403);
    expect(body).toMatchObject({ success: false, code });
    expect(asked).toBe(0);
  });

  it.each<[string, World]>([
    ['en vue unique consommée à l’instant', { piece: { isViewOnce: true }, opened: 'consumed', status: { ephemeralExpiresAt: null, viewedOnceAt: new Date() } }],
    ['floutée et écoutée', { message: { isBlurred: true }, opened: 'listened' }],
    ['éphémère, en cours et écoutée', { message: { expiresAt: inAnHour }, opened: 'listened' }],
    ['floutée, demandée par son auteur', { message: { isBlurred: true }, author: true }],
  ])('une pièce %s part au service', async (_name, world) => {
    const { status, asked } = await ask(url, world);
    expect(status).toBe(accepted);
    expect(asked).toBeGreaterThan(0);
  });
});

describe('/voice/transcribe, avant d’écrire un texte', () => {
  const url = '/voice/transcribe';

  it('sans consentement à la transcription, rien ne part', async () => {
    const { status, body, asked } = await ask(url, { user: { voiceDataConsentAt: null } });
    expect(status).toBe(403);
    expect(body).toMatchObject({ success: false, error: 'AUDIO_TRANSCRIPTION_NOT_ENABLED' });
    expect(asked).toBe(0);
  });

  it('un consentement illisible ne vaut pas accord', async () => {
    const { status, asked } = await ask(url, { failing: 'user' });
    expect(status).toBe(500);
    expect(asked).toBe(0);
  });
});
