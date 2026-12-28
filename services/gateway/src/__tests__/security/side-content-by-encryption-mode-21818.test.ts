/**
 * #21818 — un média non protégé garde sa transcription dans les modes que le serveur lit ; la protection ferme dans tous les modes.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

const READER = '507f1f77bcf86cd799439011';
const CONVERSATION = '507f1f77bcf86cd799439022';
const MESSAGE = '507f1f77bcf86cd799439033';
const PIECE = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const PARTICIPANT = 'cccccccccccccccccccccc01';
const TEXT = 'on se retrouve à la gare';

jest.mock('../../middleware/auth', () => ({
  ...(jest.requireActual('../../middleware/auth') as object),
  createUnifiedAuthMiddleware: () => async (req: FastifyRequest) => {
    (req as unknown as { authContext: unknown }).authContext = { userId: '507f1f77bcf86cd799439011', type: 'user' };
  },
}));

import { cleanAttachmentsForApi } from '../../routes/conversations/messages-list-query';
import { registerThreadsRoutes } from '../../routes/conversations/threads';
import { formatLinkMessageWithDetails } from '../../routes/links/utils/message-formatters';
import { getConversationMessagesWithDetails } from '../../routes/links/utils/prisma-queries';
import { registerMetadataRoutes } from '../../routes/attachments/metadata';
import { registerTranslationRoutes as registerAttachmentTranslationRoutes } from '../../routes/attachments/translation';
import { registerTranslationRoutes as registerVoiceTranslationRoutes } from '../../routes/voice/translation';
import { syncRoutes } from '../../routes/sync';
import { attachmentFullSelect, attachmentSocketSelect } from '../../services/attachments/attachmentIncludes';
import { mediaSideContentMayTravel } from '../../services/attachments/mediaSideContent';
import { servedQuotedAttachments } from '../../services/messaging/servedQuotedMessage';
import { serializeAttachmentForSocket } from '../../socketio/serializeAttachmentForSocket';

type Row = Record<string, unknown>;
type Voice = { readonly piece: Row; readonly carrier: Row; readonly conversationMode?: string };

const PLAIN = { isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null };
const auth = async (req: FastifyRequest) => {
  Object.assign(req, {
    user: { userId: READER },
    authContext: { isAuthenticated: true, isAnonymous: false, type: 'registered', userId: READER, registeredUser: { id: READER, role: 'USER' } },
  });
};

const pieceOf = ({ piece, carrier }: Voice): Row => ({
  id: PIECE, messageId: MESSAGE, fileName: 'memo.m4a', originalName: 'memo.m4a', mimeType: 'audio/mp4', fileSize: 4096,
  filePath: 'memo.m4a', fileUrl: '/uploads/memo.m4a', uploadedBy: 'autre', createdAt: new Date(), duration: 12_000,
  transcription: { text: TEXT, language: 'fr', segments: [{ text: TEXT, startMs: 0, endMs: 1_000 }] }, translations: null, alt: null,
  ...PLAIN, ...piece, message: carrierOf(carrier),
});
const carrierOf = (carrier: Row): Row => ({ ...PLAIN, expiresAt: null, deletedAt: null, ...carrier });
const messageOf = (voice: Voice): Row => ({
  id: MESSAGE, conversationId: CONVERSATION, senderId: 'cccccccccccccccccccccc02', content: 'légende', originalLanguage: 'fr',
  messageType: 'audio', messageSource: 'user', reactionSummary: {}, reactionCount: 0, translations: {}, validatedMentions: [],
  createdAt: new Date(), updatedAt: new Date(), ephemeralDuration: null, viewOnceBurnAt: null, viewOnceBurnedAt: null, sender: null,
  replyTo: null, reactions: [], _count: { reactions: 0, statusEntries: 0 }, ...carrierOf(voice.carrier),
  conversation: { encryptionMode: voice.conversationMode ?? voice.carrier.encryptionMode ?? null }, attachments: [pieceOf(voice)],
});

/** Une ligne citée se sert après l'ouverture au repos, qui rend un texte lu par le serveur `isEncrypted: false`. */
const openedAtRest = (row: Row): Row => (['server', 'hybrid'].includes(String(row.encryptionMode)) ? { ...row, isEncrypted: false } : row);

const RELATIONS: ReadonlySet<string> = new Set(['message', 'attachments', 'conversation', 'sender', 'replyTo', 'reactions', '_count', 'user']);
type Asked = { readonly select?: Row; readonly include?: Row };

/** Ce que Prisma rend de cette ligne : les colonnes DEMANDÉES, et aucune relation non demandée. */
const projected = (row: unknown, asked: Asked = {}): unknown => {
  if (Array.isArray(row)) return row.map((entry) => projected(entry, asked));
  if (row === null || typeof row !== 'object') return row;
  const scalars = Object.fromEntries(Object.keys(row).filter((key) => !RELATIONS.has(key)).map((key) => [key, true]));
  const wanted: Row = asked.select ?? { ...scalars, ...asked.include };
  return Object.fromEntries(Object.entries(wanted).filter(([key, want]) => Boolean(want) && key in row).map(([key, want]) => {
    const value = (row as Row)[key];
    return [key, RELATIONS.has(key) ? projected(value, typeof want === 'object' ? (want as Asked) : {}) : value];
  }));
};

const prismaOf = (voice: Voice) => {
  const membership = { id: PARTICIPANT, userId: READER, conversationId: CONVERSATION, joinedAt: new Date(0), shareLinkId: null, permissions: null, isActive: true };
  const known: Readonly<Record<string, Readonly<Record<string, () => unknown>>>> = {
    message: { findUnique: () => messageOf(voice), findFirst: () => messageOf(voice) },
    messageAttachment: { findUnique: () => pieceOf(voice) },
    participant: { findFirst: () => membership, findMany: () => [membership] },
    user: { findUnique: () => ({ id: READER, systemLanguage: 'fr', dataProcessingConsentAt: new Date(0), voiceDataConsentAt: new Date(0) }) },
  };
  const pages = [[messageOf(voice)]];
  return new Proxy({}, {
    get: (_target, table: string) => new Proxy({}, {
      get: (_model, method: string) => async (asked?: Asked) => {
        if (table === 'message' && method === 'findMany') return projected(pages.shift() ?? [], asked);
        const answer = known[table]?.[method];
        return answer ? projected(answer(), asked) : method === 'findMany' ? [] : null;
      },
    }),
  });
};

async function asked(voice: Voice, mount: (app: FastifyInstance, prisma: never) => unknown, method: 'GET' | 'POST', url: string, payload?: Row) {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const prisma = prismaOf(voice) as never;
  app.decorate('prisma', prisma);
  app.decorate('authenticate', auth as never);
  await mount(app, prisma);
  const response = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  await app.close();
  return response.body;
}

const produced = async (voice: Voice, mount: (app: FastifyInstance, prisma: never, service: never) => unknown, url: string) => {
  const attachment = { id: PIECE, messageId: MESSAGE, fileName: 'memo.m4a', fileUrl: '/f', mimeType: 'audio/mp4', duration: 1 };
  const service = {
    getAttachmentWithTranscription: jest.fn(async () => ({ attachment, transcription: null, translatedAudios: [] })),
    transcribeAttachment: jest.fn(async () => ({ taskId: 't', attachment })),
  };
  await asked(voice, (app, prisma) => {
    app.decorate('translationService', service as never);
    return mount(app, prisma, service as never);
  }, 'POST', url, { attachmentId: PIECE });
  return service.transcribeAttachment.mock.calls.length > 0;
};

const linked = async (voice: Voice) => {
  const [message] = await getConversationMessagesWithDetails(prismaOf(voice) as never, CONVERSATION, 20, 0);
  return formatLinkMessageWithDetails(message);
};
const thread = (voice: Voice) =>
  asked(voice, (app, prisma) => registerThreadsRoutes(app, prisma, auth as never), 'GET', `/conversations/${CONVERSATION}/threads/${MESSAGE}`);

const says = (served: unknown): boolean => (typeof served === 'string' ? served : JSON.stringify(served)).includes(TEXT);

type Door = readonly [string, (voice: Voice) => Promise<boolean>];
const SERVING: readonly Door[] = [
  ['la liste des messages', async (voice) => says(cleanAttachmentsForApi(projected([pieceOf(voice)], { select: attachmentSocketSelect }) as never))],
  ['les événements socket', async (voice) => says(serializeAttachmentForSocket(projected(pieceOf(voice), { select: attachmentSocketSelect }) as never))],
  ['un lien de partage', async (voice) => says(await linked(voice))],
  ['une citation', async (voice) => says(servedQuotedAttachments(openedAtRest(messageOf(voice)) as never, projected([pieceOf(voice)], { select: attachmentFullSelect }) as never[]))],
  ['GET /sync', async (voice) => says(await asked(voice, (app) => app.register(syncRoutes), 'GET', `/sync?since=${new Date(Date.now() - 3_600_000).toISOString()}&collections=messages`))],
  ['le fil', async (voice) => says(await thread(voice))],
  ['GET /attachments/:id/metadata', async (voice) =>
    says(await asked(voice, (app, prisma) => registerMetadataRoutes(app, auth, prisma), 'GET', `/attachments/${PIECE}/metadata`))],
  ['les sous-titres', async (voice) => says(await asked(voice, (app, prisma) => registerMetadataRoutes(app, auth, prisma), 'GET', `/attachments/${PIECE}/subtitles/fr`))],
];
const PRODUCING: readonly Door[] = [
  ['POST /attachments/:id/transcribe', (voice) => produced(voice, (app, prisma) => registerAttachmentTranslationRoutes(app, auth, prisma, null), `/attachments/${PIECE}/transcribe`)],
  ['POST /voice/transcribe', (voice) => produced(voice, (app, prisma, service) => registerVoiceTranslationRoutes(app, {} as never, service, '/voice', prisma), '/voice/transcribe')],
];

const DOORS = [...SERVING, ...PRODUCING];

const READABLE: ReadonlyArray<readonly [string, Row]> = [
  ['sans chiffrement', {}],
  ['server, sans texte', { encryptionMode: 'server' }],
  ['server, texte scellé', { encryptionMode: 'server', isEncrypted: true }],
  ['hybrid, sans texte', { encryptionMode: 'hybrid' }],
  ['hybrid, texte scellé', { encryptionMode: 'hybrid', isEncrypted: true }],
];
const UNREADABLE: ReadonlyArray<readonly [string, Row]> = [
  ['e2ee', { encryptionMode: 'e2ee', isEncrypted: true }],
  ['e2ee, sans drapeau', { encryptionMode: 'e2ee' }],
  ['un mode inconnu', { encryptionMode: 'server-v2' }],
  ['chiffré sans mode', { isEncrypted: true }],
];
const inAnHour = new Date(Date.now() + 3_600_000);
const PROTECTED: ReadonlyArray<readonly [string, Voice]> = [
  ['message en vue unique', { piece: {}, carrier: { isViewOnce: true } }],
  ['message flouté', { piece: {}, carrier: { isBlurred: true } }],
  ['message sous effet masquant', { piece: {}, carrier: { effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED } }],
  ['message éphémère', { piece: {}, carrier: { expiresAt: inAnHour } }],
  ['message supprimé', { piece: {}, carrier: { deletedAt: new Date() } }],
  ['pièce en vue unique', { piece: { isViewOnce: true }, carrier: {} }],
  ['pièce floutée', { piece: { isBlurred: true }, carrier: {} }],
  ['pièce sous effet masquant', { piece: { effectFlags: MESSAGE_EFFECT_FLAGS.VIEW_ONCE }, carrier: {} }],
];
const SEALED_PIECES: ReadonlyArray<readonly [string, Voice]> = [
  ['pièce chiffrée, message server', { piece: { isEncrypted: true, encryptionMode: 'server' }, carrier: { encryptionMode: 'server' } }],
  ['pièce chiffrée sans mode, message server', { piece: { isEncrypted: true }, carrier: { encryptionMode: 'server' } }],
  ['pièce e2ee, message server', { piece: { encryptionMode: 'e2ee' }, carrier: { encryptionMode: 'server' } }],
  ['pièce e2ee, message hybrid', { piece: { isEncrypted: true, encryptionMode: 'e2ee' }, carrier: { encryptionMode: 'hybrid', isEncrypted: true } }],
  ['pièce e2ee, message sans chiffrement', { piece: { encryptionMode: 'e2ee' }, carrier: {} }],
];

describe.each(DOORS)('%s', (_door, opens) => {
  it.each(READABLE)('un vocal ordinaire, %s : ouvert', async (_mode, carrier) => {
    expect(await opens({ piece: {}, carrier })).toBe(true);
  });

  it.each(UNREADABLE)('un vocal ordinaire, %s : fermé', async (_mode, carrier) => {
    expect(await opens({ piece: {}, carrier })).toBe(false);
  });

  it.each([...READABLE, ...UNREADABLE].flatMap(([mode, regime]) =>
    PROTECTED.map(([name, voice]) => [name, mode, { piece: voice.piece, carrier: { ...regime, ...voice.carrier } }] as const),
  ))('%s, %s : fermé', async (_name, _mode, voice) => {
    expect(await opens(voice)).toBe(false);
  });
});

describe.each(DOORS)('%s, la pièce chiffrée', (_door, opens) => {
  it.each(SEALED_PIECES)('%s : fermé', async (_name, voice) => {
    expect(await opens(voice)).toBe(false);
  });
});

describe('un ancien message server d’une conversation passée en e2ee', () => {
  const former: Voice = { piece: {}, carrier: { encryptionMode: 'server', isEncrypted: true }, conversationMode: 'e2ee' };

  it.each(SERVING)('%s : la transcription reste servie', async (_door, opens) => {
    expect(await opens(former)).toBe(true);
  });

  it.each(PRODUCING)('%s : aucun texte neuf', async (_door, opens) => {
    expect(await opens(former)).toBe(false);
  });
});

describe('le chiffrement de la pièce se lit pour la loi, il ne se sert pas', () => {
  const piecesIn = (value: unknown): Row[] => {
    if (value === null || typeof value !== 'object') return [];
    const nested = Object.values(value).flatMap(piecesIn);
    return (value as Row).id === PIECE ? [value as Row, ...nested] : nested;
  };

  it.each<readonly [string, (voice: Voice) => Promise<unknown>]>([
    ['un lien de partage', linked],
    ['le fil', async (voice) => JSON.parse(await thread(voice))],
  ])('%s', async (_door, served) => {
    const pieces = piecesIn(await served({ piece: {}, carrier: { encryptionMode: 'server' } }));
    expect(pieces.length).toBeGreaterThan(0);
    expect(pieces.flatMap((piece) => ['isEncrypted', 'encryptionMode', 'message'].filter((column) => column in piece))).toEqual([]);
  });
});

describe('la loi', () => {
  it.each([null, 'server', 'hybrid'])('un effet éphémère sans échéance posée ferme en %s', (encryptionMode) => {
    const effects = [MESSAGE_EFFECT_FLAGS.EPHEMERAL, MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ];
    expect(effects.map((effectFlags) => mediaSideContentMayTravel(PLAIN, carrierOf({ encryptionMode, effectFlags })))).toEqual([false, false]);
  });

  it.each([
    [{ encryptionMode: 'server' }, true],
    [{ encryptionMode: ' Hybrid ' }, true],
    [{ encryptionMode: 'server', isEncrypted: true }, false],
    [{ encryptionMode: 'hybrid', isEncrypted: true }, false],
    [{ encryptionMode: 'e2ee' }, false],
    [{ encryptionMode: ' ' }, false],
    [{ isEncrypted: true }, false],
  ])('une pièce %j voyage : %s', (piece, travels) => {
    expect(mediaSideContentMayTravel({ ...PLAIN, ...piece }, carrierOf({ encryptionMode: 'server' }))).toBe(travels);
    expect(mediaSideContentMayTravel({ ...PLAIN, ...piece }, null)).toBe(travels);
  });
});
