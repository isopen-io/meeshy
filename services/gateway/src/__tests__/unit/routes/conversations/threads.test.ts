/**
 * Unit tests for conversations threads route (threads.ts)
 * Tests GET /conversations/:id/threads/:messageId.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

const mockResolveConversationId = jest.fn<any>().mockResolvedValue('conv-resolved-id');
const mockCanAccessConversation = jest.fn<any>().mockResolvedValue(true);

jest.mock('../../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: any[]) => mockResolveConversationId(...args),
}));

jest.mock('../../../../routes/conversations/utils/access-control', () =>
  (jest.requireActual('../../../helpers/acces-conversation-double') as any).doubleAccesConversation(
    jest.requireActual('../../../../routes/conversations/utils/access-control') as Record<string, unknown>,
    (...args: any[]) => mockCanAccessConversation(...args)));

// #20017 — PROLONGER, jamais remplacer. Ce double énumérait cinq champs de
// `attachmentMediaSelect` et rien d'autre : sous lui, tout ce que le module
// GAGNE vaut `undefined` en silence — `attachmentProtectionSelect` compris,
// dont le spread devient alors un no-op, et la garde de contenu latéral de ce
// fichier serait inerte sans qu'un témoin tombe. C'est le patron que le dépôt
// proscrit depuis les cycles 86, 91, 93 et 104, et il avait déjà coûté deux
// fois : `jest.requireActual` + surcharge CIBLÉE.
jest.mock('../../../../services/attachments/attachmentIncludes', () => ({
  ...(jest.requireActual('../../../../services/attachments/attachmentIncludes') as Record<string, unknown>),
  attachmentMediaSelect: {
    id: true,
    fileName: true,
    mimeType: true,
    fileUrl: true,
    thumbnailUrl: true,
  },
}));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() })),
  },
}));

jest.mock('@meeshy/shared/types/api-schemas', () => ({
  errorResponseSchema: { type: 'object', properties: {} },
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { registerThreadsRoutes } from '../../../../routes/conversations/threads';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439022';
const MSG_ID = '507f1f77bcf86cd799439033';
const REPLY_ID = '507f1f77bcf86cd799439044';

const mockParentMessage = {
  id: MSG_ID,
  content: 'Parent message',
  originalLanguage: 'en',
  conversationId: CONV_ID,
  senderId: 'part-1',
  messageType: 'text',
  messageSource: null,
  editedAt: null,
  deletedAt: null,
  replyToId: null,
  reactionSummary: {},
  reactionCount: 0,
  // Cycle 67 — forme RÉELLE de la colonne : une carte Mongo indexée par langue.
  // Ce fixture portait `[]`, une forme que Prisma ne rend jamais ; le fil
  // servait donc la carte brute sans qu'aucun témoin ne puisse le voir.
  translations: {
    fr: { text: 'Bonjour', translationModel: 'medium', createdAt: new Date('2026-08-11T00:00:00Z') },
  },
  validatedMentions: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  sender: null,
  attachments: [],
  replyTo: null,
  _count: { reactions: 0, statusEntries: 0 },
};

const mockReplyMessage = {
  ...mockParentMessage,
  id: REPLY_ID,
  content: 'Reply message',
  replyToId: MSG_ID,
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makePreValidationAuth(authenticated: boolean) {
  return async (req: FastifyRequest) => {
    if (authenticated) {
      (req as any).authContext = {
        isAuthenticated: true,
        userId: USER_ID,
        registeredUser: { id: USER_ID, role: 'USER' },
      };
    } else {
      (req as any).authContext = { isAuthenticated: false, userId: null };
    }
  };
}

function makePrisma(overrides: Record<string, any> = {}) {
  return {
    userMessageDeletion: { findMany: async () => [] },
    message: {
      findFirst: jest.fn<any>().mockResolvedValue(mockParentMessage),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    // La ligne du LECTEUR, lue pour son plancher d'historique
    // (`loadReaderHistoryFloor`). `null` = aucune ligne, donc aucun plancher :
    // ce fichier-ci porte sur la MISE EN FORME du fil, et la règle du plancher
    // a son propre témoin dans `conversations-threads.test.ts`.
    //
    // Sans ce double, `prisma.participant` valait `undefined` et la lecture du
    // plancher levait — fail-closed, donc 500 sur CHAQUE requête : les huit
    // témoins de format n'atteignaient plus une seule ligne du sérialiseur.
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
    },
    conversationShareLink: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
    },
    ...overrides,
  };
}

async function buildApp(opts: {
  authenticated?: boolean;
  prisma?: any;
} = {}): Promise<FastifyInstance> {
  const { authenticated = true, prisma = makePrisma() } = opts;

  const app = Fastify({ logger: false });
  const requiredAuth = makePreValidationAuth(authenticated);

  registerThreadsRoutes(app, prisma as any, requiredAuth);
  await app.ready();
  return app;
}

// ─── GET /conversations/:id/threads/:messageId ────────────────────────────────

describe('GET threads — conversation not found', () => {
  it('returns 404 when conversation ID cannot be resolved', async () => {
    mockResolveConversationId.mockResolvedValueOnce(null);
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('GET threads — access denied', () => {
  it('returns the 404 of an unknown conversation when user cannot access it (#8116)', async () => {
    mockCanAccessConversation.mockResolvedValueOnce(false);
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('GET threads — parent message not found', () => {
  it('returns 404 when the parent message does not exist', async () => {
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(null),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('GET threads — success with no replies', () => {
  it('returns 200 when parent has no replies', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    await app.close();
  });
});

describe('GET threads — success with replies', () => {
  it('returns 200 when parent has nested replies', async () => {
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(mockParentMessage),
        findMany: jest.fn<any>()
          .mockResolvedValueOnce([mockReplyMessage]) // first level replies
          .mockResolvedValueOnce([]),                // no deeper replies
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    await app.close();
  });
});

describe('GET threads — service error', () => {
  it('returns 500 when prisma throws', async () => {
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockRejectedValue(new Error('DB failure')),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.statusCode).toBe(500);
    await app.close();
  });
});

// ─── Lot 1 : le message affiché en entier restitue sa position ────────────────
// (racine du thread ET replyTo imbriqué — les deux affichent une vraie bulle).

describe('GET threads — position hoist', () => {
  it('restitue `location` sur le message racine géolocalisé ET sur son replyTo imbriqué', async () => {
    const GEO = { latitude: 48.8566, longitude: 2.3522, name: 'Tour Eiffel', address: null, category: null };
    const geoParent = {
      ...mockParentMessage,
      metadata: { location: GEO },
      replyTo: {
        id: 'quoted-1',
        content: 'quoted message',
        originalLanguage: 'en',
        createdAt: new Date(),
        senderId: 'part-2',
        validatedMentions: [],
        metadata: { location: { ...GEO, name: 'Louvre' } },
        sender: null,
        attachments: [],
      },
    };
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(geoParent),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.parent.location).toMatchObject({ latitude: 48.8566, name: 'Tour Eiffel' });
    expect(body.data.parent.replyTo.location).toMatchObject({ name: 'Louvre' });
    await app.close();
  });

  it('restitue `location` sur une réponse géolocalisée du fil', async () => {
    const GEO = { latitude: 40.7128, longitude: -74.006, name: 'Times Square', address: null, category: null };
    const geoReply = { ...mockReplyMessage, metadata: { location: GEO } };
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(mockParentMessage),
        findMany: jest.fn<any>()
          .mockResolvedValueOnce([geoReply])
          .mockResolvedValueOnce([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    const body = res.json();
    expect(body.data.replies[0].location).toMatchObject({ name: 'Times Square' });
    await app.close();
  });
});

// ─── #4952 : la citation applique la protection du message CITÉ ──────────────
// `threadMessageSelect.replyTo` charge la ligne citée en entier (content,
// pièces jointes) sans filtre ; sans masquage, un message à vue unique /
// flouté ouvert par son fil de réponses servait son texte et ses pièces
// jointes en clair dans la citation — alors que le message RACINE porte déjà
// ses drapeaux depuis #4885.

describe('GET threads — la citation masque un message CITÉ protégé', () => {
  it('remplace le texte du replyTo par un placeholder quand le message cité est à vue unique', async () => {
    const protectedParent = {
      ...mockParentMessage,
      replyTo: {
        id: 'quoted-secret',
        content: 'Le secret à ne jamais répéter',
        originalLanguage: 'en',
        createdAt: new Date(),
        senderId: 'part-2',
        validatedMentions: [],
        metadata: null,
        isViewOnce: true,
        isBlurred: false,
        isEncrypted: false,
        effectFlags: 0,
        sender: null,
        attachments: [],
      },
    };
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(protectedParent),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    const body = res.json();

    expect(body.data.parent.replyTo.content).not.toBe('Le secret à ne jamais répéter');
    expect(JSON.stringify(body)).not.toContain('Le secret à ne jamais répéter');
    expect(body.data.parent.replyTo.isViewOnce).toBe(true);
    await app.close();
  });

  it('masque les pièces jointes du message cité quand il est flouté', async () => {
    const protectedParent = {
      ...mockParentMessage,
      replyTo: {
        id: 'quoted-blurred',
        content: 'Un contenu flouté',
        originalLanguage: 'en',
        createdAt: new Date(),
        senderId: 'part-2',
        validatedMentions: [],
        metadata: null,
        isViewOnce: false,
        isBlurred: true,
        isEncrypted: false,
        effectFlags: 0,
        sender: null,
        attachments: [
          { id: 'att-1', fileUrl: '/uploads/secret.png', thumbnailUrl: '/uploads/secret-thumb.png', thumbHash: 'hash', mimeType: 'image/png' },
        ],
      },
    };
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(protectedParent),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    const body = res.json();

    expect(body.data.parent.replyTo.content).not.toBe('Un contenu flouté');
    expect(body.data.parent.replyTo.attachments[0]).not.toHaveProperty('fileUrl');
    expect(body.data.parent.replyTo.attachments[0]).not.toHaveProperty('thumbnailUrl');
    expect(body.data.parent.replyTo.attachments[0]).not.toHaveProperty('thumbHash');
    await app.close();
  });

  it("laisse passer le texte d'une citation ordinaire, non protégée", async () => {
    const parentWithQuote = {
      ...mockParentMessage,
      replyTo: {
        id: 'quoted-plain',
        content: 'Un message tout à fait ordinaire',
        originalLanguage: 'en',
        createdAt: new Date(),
        senderId: 'part-2',
        validatedMentions: [],
        metadata: null,
        isViewOnce: false,
        isBlurred: false,
        isEncrypted: false,
        effectFlags: 0,
        sender: null,
        attachments: [],
      },
    };
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(parentWithQuote),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    const body = res.json();

    expect(body.data.parent.replyTo.content).toBe('Un message tout à fait ordinaire');
    await app.close();
  });
});

// ─── Cycle 67 : le fil sert le MÊME format de traductions que les autres routes ─
//
// `threadMessageSelect` sélectionne `translations` et la route renvoyait le
// résultat Prisma verbatim — donc la carte Mongo. Le schéma de réponse du fil
// est `additionalProperties: true` : pas de 500 comme sur `pinned-messages`,
// mais la carte part telle quelle sur le fil. `APIMessage.init(from:)` décode
// `translations` avec `try` et non `try?` (SDK iOS) : un message de fil serait
// indécodable EN ENTIER, pas seulement privé de ses traductions.

describe('GET threads — format des traductions', () => {
  const expectApiTranslation = (id: string) =>
    expect.objectContaining({
      id: `${id}-fr`,
      messageId: id,
      targetLanguage: 'fr',
      translatedContent: 'Bonjour',
    });

  it('sérialise les traductions du message racine au format API', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.json().data.parent.translations).toEqual([expectApiTranslation(MSG_ID)]);
    await app.close();
  });

  it('sérialise les traductions de chaque réponse du fil au format API', async () => {
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(mockParentMessage),
        findMany: jest.fn<any>()
          .mockResolvedValueOnce([mockReplyMessage])
          .mockResolvedValueOnce([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.json().data.replies[0].translations).toEqual([expectApiTranslation(REPLY_ID)]);
    await app.close();
  });

  it('rend un tableau vide quand la colonne est nulle', async () => {
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue({ ...mockParentMessage, translations: null }),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.json().data.parent.translations).toEqual([]);
    await app.close();
  });
});

// ─── #4885 — le fil sert les drapeaux de PROTECTION du message ────────────────
//
// `threadMessageSelect` ne demandait ni `isViewOnce`, ni `isBlurred`, ni
// `effectFlags`, ni `expiresAt` : un message à vue unique ouvert par son fil
// de réponses arrivait sans le dire, donc restait FORWARDABLE côté client
// (`BubbleMessageNormalView.tsx` / `FocalRow.tsx` lisent `isViewOnce` pour
// interdire le transfert). Le fix source unique avec la liste et la
// recherche : `MESSAGE_PROTECTION_SELECT` (`messages-list-query.ts`).

describe('GET threads — drapeaux de protection (#4885)', () => {
  it('sert `isViewOnce`/`isBlurred`/`effectFlags`/`expiresAt` sur le message racine', async () => {
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue({
          ...mockParentMessage,
          isViewOnce: true,
          maxViewOnceCount: 1,
          viewOnceCount: 0,
          isBlurred: true,
          effectFlags: 3,
          expiresAt: new Date('2026-09-05T00:00:00Z'),
        }),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    const { parent } = res.json().data;
    // La CONSÉQUENCE, pas seulement la présence : un client lit `isViewOnce`
    // pour refuser le transfert, et il doit lire la vraie valeur, pas `undefined`.
    expect(parent.isViewOnce).toBe(true);
    expect(parent.isBlurred).toBe(true);
    expect(parent.effectFlags).toBe(3);
    expect(parent.expiresAt).toBe('2026-09-05T00:00:00.000Z');
    await app.close();
  });

  it('sert les mêmes drapeaux sur une réponse du fil', async () => {
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(mockParentMessage),
        findMany: jest.fn<any>()
          .mockResolvedValueOnce([{ ...mockReplyMessage, isViewOnce: true, isBlurred: false, effectFlags: 1, expiresAt: null }])
          .mockResolvedValueOnce([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    const reply = res.json().data.replies[0];
    expect(reply.isViewOnce).toBe(true);
    expect(reply.effectFlags).toBe(1);
    await app.close();
  });
});

// ─── #6164 — le fil sert la PIÈCE NOMMÉE de la citation ───────────────────────
//
// `maskThreadMessageQuote` appelait `servedQuotedMessage(quotedRow, { … })`
// sans passer l'instantané, alors que `threadMessageSelect` charge `metadata`
// sur la RACINE depuis le lot 1. L'aperçu du parent d'un fil désignait donc le
// média REPRÉSENTATIF quand la liste du même fil désignait la pièce NOMMÉE :
// ouvrir un fil faisait SAUTER la citation d'une vignette à l'autre.
//
// Le RANG est load-bearing (leçon 261) : la citation vise la TROISIÈME pièce
// d'un message qui en porte cinq. Au rang 1, le court-circuit « la première »
// et la règle juste « celle qu'on a nommée » rendraient le même verdict.

describe('GET threads — la pièce NOMMÉE de la citation (#6164)', () => {
  const MESSAGE_CITE = '507f1f77bcf86cd799439900';
  const photo = (rang: number) => ({
    id: `507f1f77bcf86cd79943990${rang}`,
    messageId: MESSAGE_CITE,
    mimeType: 'image/jpeg',
    fileUrl: `/uploads/piece-${rang}.jpg`,
    thumbnailUrl: `/uploads/piece-${rang}-thumb.jpg`,
  });
  const CINQ = [photo(1), photo(2), photo(3), photo(4), photo(5)];
  const TROISIEME = CINQ[2].id;

  const citation = (overrides: Record<string, unknown> = {}) => ({
    id: MESSAGE_CITE,
    content: 'regarde ces cinq photos',
    originalLanguage: 'fr',
    createdAt: new Date(),
    senderId: 'part-2',
    validatedMentions: [],
    metadata: null,
    isViewOnce: false,
    isBlurred: false,
    isEncrypted: false,
    effectFlags: 0,
    sender: null,
    attachments: CINQ,
    ...overrides,
  });

  const servedParent = async (root: Record<string, unknown>) => {
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue({ ...mockParentMessage, ...root }),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    const { parent } = res.json().data;
    await app.close();
    return parent;
  };

  it('sert l’ancre de la TROISIÈME pièce, jamais celle de la première', async () => {
    const parent = await servedParent({
      metadata: { attachmentReplyTo: { attachmentId: TROISIEME, kind: 'image' } },
      replyTo: citation(),
    });

    expect(parent.replyTo.attachmentReplyTo).toEqual({ attachmentId: TROISIEME, kind: 'image' });
    expect(parent.replyTo.attachmentReplyTo.attachmentId).not.toBe(CINQ[0].id);
  });

  it('lit l’instantané sur le message QUI CITE, jamais sur le message CITÉ', async () => {
    const parent = await servedParent({
      metadata: { attachmentReplyTo: { attachmentId: TROISIEME, kind: 'image' } },
      // Le message CITÉ visait lui-même une autre pièce, un cran plus haut dans
      // le fil : son `metadata` ne doit gouverner AUCUNE citation d'ici.
      replyTo: citation({
        metadata: { attachmentReplyTo: { attachmentId: CINQ[0].id, kind: 'image' } },
      }),
    });

    expect(parent.replyTo.attachmentReplyTo.attachmentId).toBe(TROISIEME);
  });

  it('sans instantané, la citation retombe sur le représentatif — aucun fil existant ne change', async () => {
    const parent = await servedParent({ metadata: null, replyTo: citation() });

    expect(parent.replyTo.attachmentReplyTo).toBeUndefined();
    expect(parent.replyTo.attachments[0].thumbnailUrl).toBe('/uploads/piece-1-thumb.jpg');
  });

  it('un message cité PROTÉGÉ garde son ancre et sa nature, et perd tout ce qui DÉCRIT la pièce', async () => {
    const parent = await servedParent({
      metadata: { attachmentReplyTo: { attachmentId: TROISIEME, kind: 'image' } },
      replyTo: citation({ isViewOnce: true, effectFlags: 1 }),
    });

    expect(parent.replyTo.attachmentReplyTo).toEqual({ attachmentId: TROISIEME, kind: 'image' });
    const elue = parent.replyTo.attachments.find((a: any) => a.id === TROISIEME);
    expect(elue).not.toHaveProperty('fileUrl');
    expect(elue).not.toHaveProperty('thumbnailUrl');
  });
});

describe('GET threads — la citation d’un éphémère échu POUR CE LECTEUR est scellée (#8562)', () => {
  const READER_PARTICIPANT = '507f1f77bcf86cd799439055';
  const CONSUMED = new Date(Date.now() - 60_000);
  const flamme = {
    id: '507f1f77bcf86cd799439066',
    senderId: 'part-author',
    content: 'le code du coffre est 4271',
    messageType: 'text',
    effectFlags: 8,
    ephemeralDuration: null,
    expiresAt: new Date(Date.now() + 7 * 24 * 3600_000),
    deletedAt: null,
    sender: null,
  };
  const reponse = { ...mockReplyMessage, replyToId: flamme.id, replyTo: flamme };

  const prismaFor = (entries: Array<{ messageId: string; participantId: string; ephemeralExpiresAt: Date }>) =>
    makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(mockParentMessage),
        findMany: jest.fn<any>().mockResolvedValueOnce([reponse]).mockResolvedValueOnce([]),
      },
      participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: READER_PARTICIPANT }) },
      messageStatusEntry: { findMany: jest.fn<any>().mockResolvedValue(entries) },
    });

  it('flamme-œil consommée par ce lecteur ⇒ citation scellée, datée de SON échéance', async () => {
    const app = await buildApp({
      prisma: prismaFor([{ messageId: flamme.id, participantId: READER_PARTICIPANT, ephemeralExpiresAt: CONSUMED }]),
    });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    const quote = res.json().data.replies[0].replyTo;
    expect(quote.content).toBe('');
    expect(quote.deletedAt).toBe(CONSUMED.toISOString());
    expect(quote.expiresAt).toBe(CONSUMED.toISOString());
    expect(res.body).not.toContain('4271');
    await app.close();
  });

  it('pas encore lue par ce lecteur ⇒ lisible, sans l’heure interne de destruction', async () => {
    const app = await buildApp({ prisma: prismaFor([]) });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    const quote = res.json().data.replies[0].replyTo;
    expect(quote.content).toBe('le code du coffre est 4271');
    expect(quote.expiresAt).toBeUndefined();
    await app.close();
  });

  /**
   * #8630 — la réponse MEURT avec ce qu'elle cite, pour ce lecteur : servie
   * dans la grâce avec l'échéance du cité, retirée au-delà. Le double répond
   * à la remontée de la chaîne citée (`where.id.in`) comme une vraie base.
   */
  const cascadePrisma = (consumedAt: Date) =>
    makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(mockParentMessage),
        findMany: jest.fn<any>().mockImplementation(async ({ where }: any) => {
          if (where?.id?.in) return where.id.in.includes(flamme.id) ? [{ ...flamme, replyToId: null }] : [];
          if (where?.replyToId?.in?.includes(MSG_ID)) return [reponse];
          return [];
        }),
      },
      participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: READER_PARTICIPANT }) },
      messageStatusEntry: {
        findMany: jest.fn<any>().mockResolvedValue([
          { messageId: flamme.id, participantId: READER_PARTICIPANT, ephemeralExpiresAt: consumedAt },
        ]),
      },
    });

  it('#8630 — la réponse part avec la flamme-œil consommée, une fois la grâce passée', async () => {
    const app = await buildApp({ prisma: cascadePrisma(new Date(Date.now() - 2 * 3600_000)) });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.replies).toEqual([]);
    expect(res.json().data.totalCount).toBe(0);
    await app.close();
  });

  it('#8630 — dans la grâce, la réponse porte l’échéance du message cité', async () => {
    const app = await buildApp({ prisma: cascadePrisma(CONSUMED) });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.json().data.replies[0].expiresAt).toBe(CONSUMED.toISOString());
    await app.close();
  });

  it('#18556 — une RACINE consommée par ce lecteur sort en pierre tombale dans la grâce', async () => {
    const racine = { ...mockParentMessage, ...flamme, id: MSG_ID, replyToId: null, replyTo: null };
    const app = await buildApp({
      prisma: makePrisma({
        message: {
          findFirst: jest.fn<any>().mockResolvedValue(racine),
          findMany: jest.fn<any>().mockResolvedValue([]),
        },
        participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: READER_PARTICIPANT }) },
        messageStatusEntry: {
          findMany: jest.fn<any>().mockResolvedValue([
            { messageId: MSG_ID, participantId: READER_PARTICIPANT, ephemeralExpiresAt: CONSUMED },
          ]),
        },
      }),
    });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.parent.content).toBe('');
    expect(res.body).not.toContain('4271');
    await app.close();
  });
});

describe('GET threads — #19672 : le chemin disque des pistes traduites ne sort pas', () => {
  const DISK_PATH = '/app/uploads/translated/507f1f77bcf86cd799439055_en.mp3';
  const voiceNote = (id: string) => ({
    id,
    fileName: 'note.m4a',
    mimeType: 'audio/mp4',
    fileUrl: `/api/v1/attachments/file/${id}.m4a`,
    thumbnailUrl: null,
    translations: {
      en: {
        type: 'audio',
        transcription: 'Hello there',
        path: DISK_PATH,
        url: `/api/v1/attachments/file/translated/${id}_en.mp3`,
        durationMs: 1200,
        format: 'mp3',
      },
    },
  });

  it('ni le parent ni ses réponses ne servent translations.<lang>.path', async () => {
    const parent = { ...mockParentMessage, messageType: 'audio', attachments: [voiceNote('507f1f77bcf86cd799439055')] };
    const replyWithVoice = { ...mockReplyMessage, messageType: 'audio', attachments: [voiceNote('507f1f77bcf86cd799439066')] };
    const prisma = makePrisma({
      message: {
        findFirst: jest.fn<any>().mockResolvedValue(parent),
        findMany: jest.fn<any>().mockResolvedValueOnce([replyWithVoice]).mockResolvedValueOnce([]),
      },
    });
    const app = await buildApp({ prisma });
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/threads/${MSG_ID}` });

    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.parent.attachments[0].translations.en).toMatchObject({ transcription: 'Hello there', format: 'mp3' });
    expect(data.replies[0].attachments[0].translations.en).toMatchObject({ transcription: 'Hello there', format: 'mp3' });
    expect(data.parent.attachments[0].translations.en).not.toHaveProperty('path');
    expect(data.replies[0].attachments[0].translations.en).not.toHaveProperty('path');
    expect(res.body).not.toContain('/app/uploads');
    await app.close();
  });
});
