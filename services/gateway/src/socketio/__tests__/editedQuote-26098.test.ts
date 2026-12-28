/**
 * #26098 — `message:edited` porte la citation. Un Android déjà livré remplace
 * toute sa ligne par la charge reçue : sans `replyTo`, la bulle perdait ce
 * qu'elle citait. Ce que la citation transporte suit les règles de l'envoi.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

import { broadcastMessageMutation } from '../broadcastMessageMutation';
import { loadEditedQuote, withEditedQuoteForEditor } from '../editedQuote';
import { NO_SEALED_QUOTE, UNRESOLVED_QUOTE, type SealedQuoteAudience } from '../quotedEphemeralAudience';
import { checkReaderFileToken, readSigningKeys } from '../../services/attachments/readerFileSignature';
import { matchesMongoWhere, type MongoDocument } from '../../__tests__/helpers/mongo-where';

const CONVERSATION = 'dddddddddddddddddddddd01';
const REPLY = 'bbbbbbbbbbbbbbbbbbbbbbb8';
const QUOTED = 'bbbbbbbbbbbbbbbbbbbbbbb7';
const EDITOR = { id: 'cccccccccccccccccccccc01', userId: 'bbbbbbbbbbbbbbbbbbbbbb01' };
const READER = { id: 'cccccccccccccccccccccc02', userId: 'bbbbbbbbbbbbbbbbbbbbbb02' };
const PLAIN_FILE = '2026/10/68f2a81417a557e8ce4ddfc1/photo_8b1f0c1e.jpg';
const SEALED_FILE = '2026/11/6987351d1bfc89fdaac7aa3a/49a295770bef21e4920ffe72eb50da35.webp';
const WRITTEN_AT = new Date('2026-10-08T10:00:00Z');
const DIED_AT = new Date('2026-10-08T10:05:00Z');

const piece = (fileUrl: string) => ({
  id: 'aaaaaaaaaaaaaaaaaaaaaaa7', mimeType: 'image/webp', fileUrl, thumbnailUrl: null, isViewOnce: false, isBlurred: false, effectFlags: 0,
});

const quotedRow = (over: Record<string, unknown> = {}) => ({
  id: QUOTED,
  conversationId: CONVERSATION,
  senderId: READER.id,
  content: 'on se voit où ?',
  originalLanguage: 'fr',
  messageType: 'text',
  createdAt: WRITTEN_AT,
  deletedAt: null,
  expiresAt: null,
  ephemeralDuration: null,
  isViewOnce: false,
  isBlurred: false,
  effectFlags: 0,
  isEncrypted: false,
  encryptionMode: null,
  encryptedContent: null,
  encryptionMetadata: null,
  translations: { en: { text: 'where do we meet?', createdAt: WRITTEN_AT } },
  metadata: null,
  sender: { id: READER.id, userId: READER.userId, displayName: 'Bob', nickname: 'Bobby', avatar: null, type: 'user', user: { username: 'bob', firstName: 'Bob', lastName: 'Li' } },
  attachments: [],
  _count: { attachments: 0 },
  ...over,
});

const keyring = { openAtRest: jest.fn(async () => 'le texte ouvert') };

const load = (row: unknown, over: { readonly metadata?: unknown; readonly audience?: SealedQuoteAudience; readonly replyToId?: string | null } = {}) => {
  const findUnique = jest.fn(async () => { if (row instanceof Error) throw row; return row; });
  return {
    findUnique,
    quote: loadEditedQuote({
      prisma: { message: { findUnique } } as never,
      message: { replyToId: over.replyToId === undefined ? QUOTED : over.replyToId, conversationId: CONVERSATION, metadata: over.metadata ?? null },
      audience: over.audience ?? NO_SEALED_QUOTE,
      keyring: keyring as never,
    }),
  };
};

const onWire = (value: unknown) => JSON.parse(JSON.stringify(value));

describe('loadEditedQuote — la forme de `message:new`', () => {
  it('sert l’identité, le texte, les traductions, les pièces et l’auteur aplati', async () => {
    const quote = await load(quotedRow({ attachments: [piece(PLAIN_FILE)], _count: { attachments: 6 } })).quote;

    expect(onWire(quote?.replyTo)).toMatchObject({
      id: QUOTED,
      conversationId: CONVERSATION,
      senderId: READER.id,
      content: 'on se voit où ?',
      originalLanguage: 'fr',
      messageType: 'text',
      createdAt: WRITTEN_AT.toISOString(),
      visualAttachmentCount: 6,
      sender: { id: READER.id, userId: READER.userId, displayName: 'Bobby', username: 'bob', type: 'user' },
      attachments: [{ id: piece(PLAIN_FILE).id, fileUrl: PLAIN_FILE }],
      translations: [{ targetLanguage: 'en', translatedContent: 'where do we meet?' }],
    });
  });

  it('dit la pièce NOMMÉE par la réponse, lue sur sa métadonnée', async () => {
    const attachmentReplyTo = { attachmentId: piece(PLAIN_FILE).id, kind: 'image' };
    const quote = await load(quotedRow({ attachments: [piece(PLAIN_FILE)] }), { metadata: { attachmentReplyTo } }).quote;
    expect(quote?.replyTo).toMatchObject({ attachmentReplyTo });
  });

  it.each([
    ['à vue unique', { isViewOnce: true }],
    ['flouté', { isBlurred: true }],
    ['chiffré de bout en bout', { isEncrypted: true, encryptionMode: 'e2ee', encryptedContent: 'CIPHER', encryptionMetadata: { iv: 'IV' } }],
  ])('un cité %s ne laisse sortir ni texte, ni traduction, ni adresse, ni lieu, ni chiffré', async (_name, protection) => {
    const quote = await load(quotedRow({
      ...protection, attachments: [piece(PLAIN_FILE)],
      metadata: { location: { latitude: 48.8566, longitude: 2.3522, placeName: 'Chez Bob' } },
    })).quote;
    expect(quote?.replyTo).toMatchObject({ id: QUOTED });
    expect(JSON.stringify(quote?.replyTo)).not.toMatch(/on se voit|where do we|photo_8b1f0c1e|Chez Bob|48\.85|CIPHER|"IV"/);
  });

  it('un cité supprimé ne laisse que la date de sa suppression', async () => {
    const quote = await load(quotedRow({ deletedAt: DIED_AT, attachments: [piece(PLAIN_FILE)] })).quote;
    expect(quote?.replyTo).toMatchObject({ id: QUOTED, content: '', deletedAt: DIED_AT, attachments: [] });
    expect(JSON.stringify(quote?.replyTo)).not.toMatch(/on se voit|where do we|photo_8b1f0c1e/);
  });

  it('un éphémère cité part sans son heure interne de destruction', async () => {
    const quote = await load(quotedRow({ ephemeralDuration: 60, expiresAt: DIED_AT })).quote;
    expect(onWire(quote?.replyTo)).not.toHaveProperty('expiresAt');
  });

  it('un cité chiffré au repos s’ouvre, sans son chiffré, et fait sceller la file', async () => {
    const quote = await load(quotedRow({
      content: '', isEncrypted: true, encryptionMode: 'server', encryptedContent: 'Q0lQSEVS', translations: null,
      encryptionMetadata: { mode: 'server', keyId: 'k', iv: 'aXY=', authTag: 'dGFn', aad: 'conversation:v1' },
    })).quote;
    expect(quote?.atRest).toBe(true);
    expect(quote?.replyTo).toMatchObject({ content: 'le texte ouvert' });
    expect(JSON.stringify(quote?.replyTo)).not.toMatch(/Q0lQSEVS|dGFn/);
  });

  it.each([
    ['lecture impossible', new Error('db'), {}],
    ['ligne absente', null, {}],
    ['cité d’une autre conversation', quotedRow({ conversationId: 'dddddddddddddddddddddd02' }), {}],
    ['échéances illisibles', quotedRow(), { audience: { ...NO_SEALED_QUOTE, deathsComplete: false } }],
    ['audience non résolue', quotedRow(), { audience: UNRESOLVED_QUOTE }],
  ])('%s : aucune citation, jamais une citation inventée', async (_name, row, over) => {
    expect(await load(row, over).quote).toBeNull();
  });

  it('un message qui ne cite rien ne coûte aucune lecture', async () => {
    const { quote, findUnique } = load(quotedRow(), { replyToId: null });
    expect(await quote).toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
  });
});

describe('une pièce citée qui se lit par lecteur', () => {
  beforeEach(() => { process.env.ATTACHMENT_URL_SIGNING_KEY = Buffer.alloc(32, 9).toString('base64'); });
  afterEach(() => { delete process.env.ATTACHMENT_URL_SIGNING_KEY; });

  const signedFor = (payload: unknown): string | null => {
    const url = (payload as { replyTo?: { attachments?: ReadonlyArray<{ fileUrl?: string }> } })?.replyTo?.attachments?.[0]?.fileUrl ?? '';
    const match = /^\/api\/v1\/attachments\/signed\/([^/]+)\/([^/]+)$/.exec(url);
    if (!match) return null;
    const check = checkReaderFileToken({ token: match[1] as string, storageKey: decodeURIComponent(match[2] as string), keys: readSigningKeys(), now: new Date() });
    return check.kind === 'valid' ? check.readerParticipantId : null;
  };

  async function edit(quotedOver: Record<string, unknown>, options: { readonly audience?: SealedQuoteAudience; readonly planFails?: boolean } = {}) {
    const audience = options.audience ?? NO_SEALED_QUOTE;
    const sent: Array<{ readonly rooms: readonly string[]; readonly payload: Record<string, unknown> }> = [];
    const target = (rooms: readonly string[]): unknown => ({
      to: (room: string | string[]) => target([...rooms, ...[room].flat()]),
      except: () => target(rooms),
      emit: (event: string, payload: Record<string, unknown>) => { if (event === 'message:edited') sent.push({ rooms, payload }); },
    });
    const participants: MongoDocument[] = [EDITOR, READER].map((who) => ({
      ...who, conversationId: CONVERSATION, isActive: true, role: 'member', joinedAt: new Date('2026-10-01T00:00:00Z'),
      shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: { role: 'USER' },
    }));
    const row = quotedRow(quotedOver);
    const enqueue = jest.fn(async (_params: Record<string, unknown>) => undefined);
    const prisma = {
      userMessageDeletion: { findMany: async () => [] },
      participant: {
        findMany: async (args: { readonly where?: Record<string, unknown>; readonly select?: Record<string, unknown> }) => {
          if (options.planFails && args?.select?.shareLinkId === true && args.select.historyVisibleFrom === undefined) throw new Error('db');
          return participants.filter((participant) => matchesMongoWhere(participant, args?.where ?? {}));
        },
      },
      message: {
        findUnique: async (args: { readonly where: { readonly id: string } }) => (args.where.id === QUOTED ? row : { createdAt: WRITTEN_AT }),
        findFirst: async () => null,
      },
      conversationShareLink: { findMany: async () => [] },
    };
    const editedQuote = await loadEditedQuote({
      prisma: prisma as never, message: { replyToId: QUOTED, conversationId: CONVERSATION }, audience, keyring: keyring as never,
    });
    await broadcastMessageMutation({
      prisma: prisma as never,
      manager: { getIO: () => ({ to: (room: string | string[]) => target([room].flat()) }), enqueueOfflineMessageMutation: enqueue } as never,
      conversationId: CONVERSATION, actorUserId: EDITOR.userId, messageId: REPLY, eventType: 'edited', atRest: false,
      sealedQuoteAudience: audience, editedQuote,
      payload: { id: REPLY, conversationId: CONVERSATION, content: 'modifié', replyToId: QUOTED } as never,
    });
    return { sent, queued: enqueue.mock.calls[0]?.[0], editedQuote };
  }

  it('part en direct signée pour chaque lecteur, jamais nue à la room', async () => {
    const { sent } = await edit({ attachments: [piece(SEALED_FILE)] });
    expect(sent.map(({ payload }) => signedFor(payload)).sort()).toEqual([EDITOR.id, READER.id]);
    expect(sent.some(({ rooms }) => rooms.includes(`conversation:${CONVERSATION}`))).toBe(false);
  });

  it('attend dans la file signée pour son lecteur', async () => {
    const { queued } = await edit({ attachments: [piece(SEALED_FILE)] });
    const resolve = queued?.resolvePayloadForReader as (key: string, participantId: string) => unknown;
    expect(signedFor(resolve(READER.userId, READER.id))).toBe(READER.id);
  });

  it('destinataires illisibles : la modification part, en direct et en file, sans la citation', async () => {
    const { sent, queued } = await edit({ attachments: [piece(SEALED_FILE)] }, { planFails: true });
    expect(sent.map(({ payload }) => payload)).toEqual([{ id: REPLY, conversationId: CONVERSATION, content: 'modifié', replyToId: QUOTED }]);
    expect(queued?.payload).toEqual(sent[0]?.payload);
  });

  it('une pièce ordinaire reste une diffusion de room, citation comprise', async () => {
    const { sent, queued } = await edit({ attachments: [piece(PLAIN_FILE)] });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload).toMatchObject({ content: 'modifié', replyTo: { id: QUOTED, content: 'on se voit où ?' } });
    expect(queued?.payload).toMatchObject({ replyTo: { id: QUOTED } });
    expect(queued?.atRest).toBe(false);
  });

  it('un cité chiffré au repos fait sceller la charge en file', async () => {
    const { queued } = await edit({
      content: '', isEncrypted: true, encryptionMode: 'server', encryptedContent: 'Q0lQSEVS', translations: null,
      encryptionMetadata: { mode: 'server', keyId: 'k', iv: 'aXY=', authTag: 'dGFn', aad: 'conversation:v1' },
    });
    expect(queued?.atRest).toBe(true);
  });

  it.each([
    ['échu', { ...NO_SEALED_QUOTE, deaths: new Map([[READER.userId, DIED_AT]]) }, true],
    ['masqué', { ...NO_SEALED_QUOTE, masked: new Set([READER.userId]) }, false],
  ] as const)('%s pour un lecteur : ni texte ni adresse du cité ne lui part, en direct comme en file', async (_name, audience, keepsId) => {
    const { sent, queued } = await edit({ attachments: [piece(SEALED_FILE)] }, { audience });
    const resolve = queued?.resolvePayloadForReader as (key: string, participantId: string) => unknown;
    const live = sent.filter(({ rooms }) => rooms.includes(`user:${READER.userId}`)).map(({ payload }) => payload);
    expect(live).toHaveLength(1);
    for (const served of [live[0], resolve(READER.userId, READER.id)]) {
      expect(JSON.stringify(served)).not.toMatch(/on se voit|where do we|49a29577|attachments\/signed/);
      expect(JSON.stringify(served).includes(QUOTED)).toBe(keepsId);
    }
    expect(sent.filter(({ rooms }) => rooms.includes(`user:${EDITOR.userId}`)).map(({ payload }) => signedFor(payload))).toEqual([EDITOR.id]);
  });

  const LINK = 'eeeeeeeeeeeeeeeeeeeeee01';
  it.each([
    ['un membre : signée pour lui', {}, EDITOR.id],
    ['qui a quitté la conversation : aucune citation', { isActive: false }, null],
    ['un banni : aucune citation', { bannedAt: DIED_AT }, null],
    ['entré par un lien échu : aucune citation', { shareLinkId: LINK }, null],
    ['une participation illisible : aucune citation', new Error('db'), null],
  ] as const)('réponse HTTP à %s', async (_who, state, signed) => {
    const { editedQuote } = await edit({ attachments: [piece(SEALED_FILE)] });
    const participant = { ...EDITOR, conversationId: CONVERSATION, isActive: true, shareLinkId: null, joinedAt: WRITTEN_AT, ...(state instanceof Error ? {} : state) };
    const prisma = {
      participant: { findFirst: async ({ where }: { readonly where: Record<string, unknown> }) => {
        if (state instanceof Error) throw state;
        return matchesMongoWhere(participant, where) ? participant : null;
      } },
      conversationShareLink: { findMany: async () => [{ id: LINK, isActive: true, expiresAt: DIED_AT }] },
    };
    const served = await withEditedQuoteForEditor({ id: REPLY }, { prisma: prisma as never, quote: editedQuote, conversationId: CONVERSATION, userId: EDITOR.userId });
    if (signed) expect(signedFor(served)).toBe(signed);
    else expect(served).toEqual({ id: REPLY });
  });
});
