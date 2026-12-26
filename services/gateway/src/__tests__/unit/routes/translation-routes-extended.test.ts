/**
 * Extended unit tests for routes/translation.ts
 * Covers branches not hit by translation-routes.test.ts:
 *   - getPredictedModelType() basic/medium/premium (lines 46-48)
 *   - translationRoutes() throw when no translationService (line 271)
 *   - POST /translate-blocking message_id path: e2ee, forbidden, same-lang, polling, fallback
 *   - POST /translate-blocking text path: direct translation, never persisted
 *   - GET /test: the sample sentence through the text path, nothing written
 *
 * IMPORTANT: fake timers must be activated AFTER buildApp() because Fastify's
 * app.ready() uses process.nextTick / setImmediate internally — activating fake
 * timers before ready() causes the app to hang.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, afterEach } from '@jest/globals';

// #16557 — la loi de lecture est prouvée sur une base en mémoire par
// `translation-read-law.test.ts` ; ce fichier juge autre chose et la tient pour
// acquise, sauf là où il la refuse explicitement.
const mockReaderMayTranslate = jest.fn<any>().mockResolvedValue(true);
jest.mock('../../../services/messaging/translationReadGate', () => ({
  readerMayTranslateMessage: (...args: unknown[]) => mockReaderMayTranslate(...args),
}));
import Fastify, { FastifyInstance } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('../../../utils/logger', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../../utils/logger'),
  logError: jest.fn(),
  logWarn: jest.fn(),
}));

jest.mock('../../../services/message-translation/MessageTranslationService', () => ({
  MessageTranslationService: jest.fn().mockImplementation(() => ({})),
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { translationRoutes } from '../../../routes/translation';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = 'user-ext-abc';
const MSG_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439022';

const mockTranslationResult = {
  translatedText: 'Bonjour le monde',
  sourceLanguage: 'en',
  targetLanguage: 'fr',
  confidenceScore: 0.95,
  processingTime: 0.1,
  modelType: 'basic',
};

function makeMessage(overrides: Record<string, any> = {}) {
  return {
    id: MSG_ID,
    content: 'Hello world',
    originalLanguage: 'en',
    encryptionMode: null,
    conversationId: CONV_ID,
    conversation: { participants: [{ userId: USER_ID }] },
    ...overrides,
  };
}

/** Ce que `translateTextDirectly` rend quand le traducteur ne répond pas : l'original, marqué. */
const UNAVAILABLE_RESULT = {
  ...mockTranslationResult, messageId: 'fallback_1', translatedText: 'Hello world', targetLanguage: 'en',
  confidenceScore: 0.1, modelType: 'fallback',
};

// ─── Safety net: always restore real timers after each test ──────────────────
afterEach(() => jest.useRealTimers());

// ─── App factory ──────────────────────────────────────────────────────────────

type BuildOpts = {
  userId?: string | null;
  messageFindResult?: any;
  participantFindResult?: any;
  translationServiceOverrides?: Record<string, any>;
};

async function buildApp(opts: BuildOpts = {}): Promise<FastifyInstance> {
  const {
    userId = USER_ID,
    messageFindResult = null,
    participantFindResult = null,
    translationServiceOverrides = {},
  } = opts;

  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });

  // Reproduit `createUnifiedAuthMiddleware({ requireAuth: true })` : 401
  // immédiat sans jeton, sinon peuple `request.user.userId` (compat legacy —
  // voir middleware/auth.ts:489-517). Les routes /translate-blocking et /test
  // exigent désormais ce `preHandler` (cf. faille CWE-862 corrigée : la
  // vérification d'appartenance était sautée quand `request.user` restait
  // `undefined`).
  app.decorate('authenticate', async (req: any, reply: any) => {
    if (userId === null) {
      return reply.status(401).send({ error: 'Authentication required', code: 'AUTH_REQUIRED' });
    }
    req.user = { userId };
  });

  app.decorate('prisma', {
    message: { findUnique: jest.fn<any>().mockResolvedValue(messageFindResult) },
    participant: { findFirst: jest.fn<any>().mockResolvedValue(participantFindResult) },
  });

  app.decorate('translationService', {
    handleNewMessage: jest.fn<any>().mockResolvedValue({ messageId: MSG_ID }),
    getTranslation: jest.fn<any>().mockResolvedValue(mockTranslationResult),
    translateTextDirectly: jest.fn<any>().mockResolvedValue(mockTranslationResult),
    ...translationServiceOverrides,
  });

  await translationRoutes(app);
  await app.ready();
  return app;
}

// Helper: build app, activate fake timers, inject, advance timers, restore.
// IMPORTANT: doNotFake setImmediate/nextTick so Fastify's dispatch works.
// Only setTimeout is faked — the polling loop in translate-blocking uses setTimeout.
async function injectWithFakeTimers(
  app: FastifyInstance,
  injectOpts: any,
  advanceMs = 11000,
) {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  const responsePromise = app.inject(injectOpts);
  // Yield once so Fastify's real setImmediate can dispatch the request before we advance.
  await new Promise<void>((r) => setImmediate(r));
  await jest.advanceTimersByTimeAsync(advanceMs);
  const res = await responsePromise;
  jest.useRealTimers();
  return res;
}

// ─── translationRoutes throws when no translationService (line 271) ───────────

describe('translationRoutes — throws when translationService missing (line 271)', () => {
  it('throws during setup when fastify.translationService is undefined', async () => {
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', {
      message: { findUnique: jest.fn() },
      participant: { findFirst: jest.fn() },
    });
    await expect(translationRoutes(app)).rejects.toThrow('MessageTranslationService not provided');
  });
});

// ─── getPredictedModelType (lines 46-48) via text path with model_type=basic ─

describe('getPredictedModelType via translate-blocking text path', () => {
  it.each([
    ['basic', 'Hi'],
    ['medium', 'A'.repeat(50)],
    ['premium', 'A'.repeat(150)],
  ])('predicts %s for a text of that length', async (expectedModel, text) => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST', url: '/translate-blocking',
      payload: { text, target_language: 'fr', model_type: 'basic' },
    });
    expect(res.statusCode).toBe(200);
    expect((app as any).translationService.translateTextDirectly).toHaveBeenCalledWith(text, 'auto', 'fr', expectedModel);
    await app.close();
  });
});

// ─── message_id path: e2ee check (line 337-338) ──────────────────────────────

describe('POST /translate-blocking — message_id e2ee returns 400 (line 337)', () => {
  it('returns 400 when message has encryptionMode = e2ee', async () => {
    const app = await buildApp({
      messageFindResult: makeMessage({ encryptionMode: 'e2ee' }),
    });
    const res = await app.inject({
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'fr' },
    });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error).toBe('E2EE_NOT_TRANSLATABLE');
    await app.close();
  });
});

// ─── message_id path: access denied (lines 342-347) ─────────────────────────

describe('POST /translate-blocking — message_id forbidden (line 345)', () => {
  it('returns 404 — the refusal of a non-reader, indistinguishable from an unknown message (#16557)', async () => {
    mockReaderMayTranslate.mockResolvedValueOnce(false);
    const app = await buildApp({
      messageFindResult: makeMessage({
        conversation: { participants: [{ userId: 'other-user' }] },
      }),
    });
    const res = await app.inject({
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'fr' },
    });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

// ─── message_id path: same source/target language short circuit (lines 355-367) ─

describe('POST /translate-blocking — message_id same-lang skip (lines 355-367)', () => {
  it('returns 200 immediately when source and target are the same', async () => {
    const app = await buildApp({
      messageFindResult: makeMessage({ originalLanguage: 'fr' }),
    });
    const res = await app.inject({
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'fr' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.source_language).toBe('fr');
    expect(body.data.target_language).toBe('fr');
    await app.close();
  });

  it('returns 200 when source_language param matches target (line 356)', async () => {
    const app = await buildApp({
      messageFindResult: makeMessage({ originalLanguage: null }),
    });
    const res = await app.inject({
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'de', source_language: 'de' },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});

// ─── message_id path: getPredictedModelType via model_type=basic (lines 370-372) ─

describe('POST /translate-blocking — message_id — model_type predicts (lines 370-372)', () => {
  it('predicts model when model_type is basic for message', async () => {
    const app = await buildApp({
      messageFindResult: makeMessage({ content: 'Hi', originalLanguage: null }),
    });
    const res = await injectWithFakeTimers(app, {
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'fr', model_type: 'basic' },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('uses explicit non-basic model_type for message (line 372 else)', async () => {
    const app = await buildApp({
      messageFindResult: makeMessage({ originalLanguage: null }),
    });
    const res = await injectWithFakeTimers(app, {
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'fr', model_type: 'premium' },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('defaults to basic when no model_type (line 372 default)', async () => {
    const app = await buildApp({
      messageFindResult: makeMessage({ originalLanguage: null }),
    });
    const res = await injectWithFakeTimers(app, {
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'fr' },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});

// ─── message_id path: happy path with translation result (lines 385-413) ────

describe('POST /translate-blocking — message_id path — translation found (lines 385-412)', () => {
  it('returns 200 when getTranslation resolves on first poll', async () => {
    const app = await buildApp({
      messageFindResult: makeMessage({ originalLanguage: null }),
    });
    const res = await injectWithFakeTimers(app, {
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'fr' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.translated_text).toBe('Bonjour le monde');
    await app.close();
  });

  it('uses message text from DB when no text in payload (line 351)', async () => {
    const app = await buildApp({
      messageFindResult: makeMessage({ content: 'DB message text', originalLanguage: null }),
    });
    const res = await injectWithFakeTimers(app, {
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'fr' },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('uses source_language param over message.originalLanguage (line 352)', async () => {
    const app = await buildApp({
      messageFindResult: makeMessage({ originalLanguage: 'en' }),
    });
    const res = await injectWithFakeTimers(app, {
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'fr', source_language: 'de' },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  // SECURITY REGRESSION: cette scénario était auparavant nommé "skips access
  // check when no userId" et attendait un 200 — il documentait la faille
  // (CWE-862) plutôt que de la détecter : sans authentification, l'ancienne
  // garde `if (userId) { ... }` était sautée et la retraduction passait. Le
  // `preHandler` d'authentification ajouté sur la route intercepte désormais
  // la requête avant même d'atteindre ce code — la ligne 343 n'est plus
  // jamais évaluée sans identité.
  it('rejects with 401 before reaching the access check when there is no authenticated user', async () => {
    const app = await buildApp({
      userId: null,
      messageFindResult: makeMessage({ originalLanguage: null }),
    });
    const res = await app.inject({
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'fr' },
    });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});

// ─── message_id path: the translator never answers (#26558) ─────────────────────

describe('POST /translate-blocking — message_id, le traducteur ne répond pas', () => {
  it("rend l'erreur de traduction, jamais un texte fabriqué en succès", async () => {
    const app = await buildApp({
      messageFindResult: makeMessage({ content: 'Hello', originalLanguage: 'en' }),
      translationServiceOverrides: {
        getTranslation: jest.fn<any>().mockResolvedValue(null),
      },
    });
    const res = await injectWithFakeTimers(app, {
      method: 'POST', url: '/translate-blocking',
      payload: { message_id: MSG_ID, target_language: 'fr' },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ success: false, error: 'TRANSLATION_ERROR', message: 'Translation failed' });
    expect(res.payload).not.toContain('Hello');
    await app.close();
  });
});

// ─── text path: no userId (line 429-431) ─────────────────────────────────────

describe('POST /translate-blocking — text path — no auth (line 429)', () => {
  it('returns 401 when no user for new message translation', async () => {
    const app = await buildApp({ userId: null });
    const res = await app.inject({
      method: 'POST', url: '/translate-blocking',
      payload: { text: 'Hello', target_language: 'fr', conversation_id: CONV_ID },
    });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});

// ─── text path: translated directly, never persisted (#7740) ─────────────────

describe('POST /translate-blocking — text path', () => {
  it('returns the direct translation and writes nothing', async () => {
    const app = await buildApp({ participantFindResult: { id: 'p-1' } });
    const res = await app.inject({
      method: 'POST', url: '/translate-blocking',
      payload: { text: 'Hello world', target_language: 'fr', conversation_id: CONV_ID },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.translated_text).toBe('Bonjour le monde');
    expect((app as any).translationService.handleNewMessage).not.toHaveBeenCalled();
    await app.close();
  });

  it("rend l'erreur de traduction quand le service n'a que son repli à offrir", async () => {
    const app = await buildApp({
      translationServiceOverrides: {
        translateTextDirectly: jest.fn<any>().mockResolvedValue(UNAVAILABLE_RESULT),
      },
    });
    const res = await app.inject({
      method: 'POST', url: '/translate-blocking',
      payload: { text: 'Hello world', target_language: 'fr' },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ success: false, error: 'TRANSLATION_ERROR', message: 'Translation failed' });
    await app.close();
  });
});

// ─── GET /test ────────────────────────────────────────────────────────────────

describe('GET /test', () => {
  it("rend la phrase d'essai traduite, sans rien écrire", async () => {
    const app = await buildApp({
      translationServiceOverrides: {
        translateTextDirectly: jest.fn<any>().mockResolvedValue({ ...mockTranslationResult, messageId: 'direct-text:1' }),
      },
    });
    const res = await app.inject({ method: 'GET', url: '/test' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      success: true,
      data: { message: 'Translation service is working', message_id: 'direct-text:1', test_result: { translated_text: 'Bonjour le monde' } },
    });
    expect((app as any).translationService.translateTextDirectly).toHaveBeenCalledWith('Hello world', 'en', 'fr');
    expect((app as any).translationService.handleNewMessage).not.toHaveBeenCalled();
    await app.close();
  });

  it.each([
    ['le service rend son repli', jest.fn<any>().mockResolvedValue({ ...UNAVAILABLE_RESULT })],
    ['le service lève', jest.fn<any>().mockRejectedValue(new Error('ZMQ unavailable'))],
  ])('répond 500 TEST_FAILED quand %s', async (_cas, translateTextDirectly) => {
    const app = await buildApp({ translationServiceOverrides: { translateTextDirectly } });
    const res = await app.inject({ method: 'GET', url: '/test' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ success: false, error: 'TEST_FAILED' });
    expect(res.payload).not.toContain('ZMQ');
    await app.close();
  });
});
