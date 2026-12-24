/**
 * #26356 — `PUT|PATCH /conversations/:id` choisit le fond COMMUN d'une conversation :
 * qui en a le droit, ce qu'il peut choisir, ce qui part (`conversation:updated`), la
 * ligne du fil, et le fond personnel de l'auteur, qui s'efface devant le commun.
 *
 * Les droits se lisent dans `fixtures/conversation-background.vectors.json`, la table
 * que les trois plateformes partagent.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeAll, beforeEach, afterAll } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import vectors from '@meeshy/shared/fixtures/conversation-background.vectors.json';
import { buildPackIndex } from '../../../../services/packs/PackIndex';
import { streamKindsOf, TINY_GIF, TINY_JPEG, writeLoopVideo, writeStoredFile } from '../../../helpers/background-media-files';
import { matchesMongoWhere } from '../../../helpers/mongo-where';

const ME = '507f1f77bcf86cd799439001';
const PEER = '507f1f77bcf86cd799439002';
const CONV_ID = '507f1f77bcf86cd7994390bb';
const PHOTO = '65f0a1b2c3d4e5f607182930';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })) },
}));
jest.mock('../../../../utils/conversation-id-cache', () => ({
  resolveConversationId: jest.fn<any>().mockResolvedValue('507f1f77bcf86cd7994390bb'),
  invalidateConversationIdCache: jest.fn(),
}));
jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: jest.fn<any>(async () => new Map()) }),
}));
jest.mock('../../../../services/packs/PackIndex', () => ({
  ...(jest.requireActual('../../../../services/packs/PackIndex') as object),
  startupPackIndex: () => packIndex(),
}));

import { systemEventFromMessage } from '../../../../routes/conversations/utils/last-message-nature';

const sha = (seed: string) => seed.repeat(64).slice(0, 64);
const ref = (seed: string, ext = 'webp') => ({ src: `${sha(seed).slice(0, 16)}.${ext}`, bytes: 10, sha256: sha(seed) });
const pack = (slug: string, over: Record<string, unknown> = {}) => ({
  slug, domain: 'wallpaper', origin: 'official', version: 1, order: 0, installedByDefault: false, removable: true, hidden: false,
  contractSchema: 1, cover: ref('a'), preview: null, contract: ref('c', 'json'), strings: { fr: ref('d', 'json') },
  downloadBytes: { story: 1, square: null }, names: { fr: { name: slug, description: slug } }, ...over,
});
const INDEX = buildPackIndex({
  registries: [[pack('heritages', { origin: 'builtin' }), pack('prestige', { price: 40 })]],
  retained: [],
  contractItemKeys: () => ['zellige', 'monogramme'],
});
function packIndex() {
  return INDEX;
}

type Case = {
  readonly type: string;
  readonly role: string | null;
  readonly before?: unknown;
  readonly platformRole?: string;
  readonly living?: boolean;
  readonly blocked?: boolean;
  readonly encryptionMode?: string | null;
  /** Le niveau de relation entre les deux personnes d'un tête-à-tête. */
  readonly level?: string | null;
  /** Mon apparence PERSONNELLE rangée pour cette conversation. */
  readonly personal?: unknown;
  readonly owns?: readonly string[];
  readonly preferencesDown?: boolean;
  /** Le fichier que le fond désigne ; son écriture se lit sur la ligne elle-même. */
  readonly piece?: Record<string, unknown>;
  /** La dernière ligne du fil. */
  readonly lastLine?: Record<string, unknown>;
};

const GROUP_ADMIN: Case = { type: 'group', role: 'admin' };
const shared = (background: unknown) => ({ v: 1, background });
const LAGON = shared({ kind: 'solid', color: 'lagon' });
const AZUR = shared({ kind: 'solid', color: 'azur' });
const ZELLIGE = shared({ kind: 'design', pack: 'heritages', design: 'zellige' });
const A_PHOTO = shared({ kind: 'photo', attachmentId: PHOTO, veil: 0.2, blur: 4 });

async function change(payload: Record<string, unknown>, c: Case, method: 'PUT' | 'PATCH' = 'PUT') {
  const row = { type: c.type, title: 'Titre', avatar: null, messageLifetimeSeconds: null, encryptionMode: c.encryptionMode ?? null, sharedBackground: c.before ?? null };
  const member = { id: 'p-me', userId: ME, role: c.role, displayName: 'Awa', isActive: true, bannedAt: c.living === false ? new Date(0) : null, conversation: row };
  const link = c.level ? { id: 'rel-1', userLowId: ME, userHighId: PEER, grantedByLow: c.level, grantedByHigh: c.level, transitions: [] } : null;
  const prisma = {
    participant: {
      findFirst: jest.fn<any>(async (args: any) => (args.where.userId === ME ? (c.role === null ? null : member) : { id: 'p-peer', userId: PEER })),
      findMany: jest.fn<any>(async () => []),
    },
    user: { findFirst: jest.fn<any>(async () => (c.blocked ? { id: PEER } : null)) },
    userRelation: { findUnique: jest.fn<any>(async () => link) },
    friendRequest: { findFirst: jest.fn<any>(async () => null) },
    userPackOwnership: { findMany: jest.fn<any>(async () => (c.owns ?? []).map((packKey) => ({ packKey }))) },
    messageAttachment: {
      findUnique: jest.fn<any>(async () => (c.piece ? { ...c.piece } : null)),
      updateMany: jest.fn<any>(async ({ where, data }: any) => {
        if (!c.piece || !matchesMongoWhere(c.piece, where)) return { count: 0 };
        Object.assign(c.piece, data);
        return { count: 1 };
      }),
    },
    userConversationPreferences: {
      findUnique: jest.fn<any>(async () => (c.personal === undefined ? null : { appearance: c.personal })),
      upsert: jest.fn<any>(async ({ update }: any) => {
        if (c.preferencesDown) throw new Error('preferences unavailable');
        return {
          isPinned: true, isMuted: false, mentionsOnly: false, isArchived: false, tags: [], categoryId: null, orderInCategory: null,
          customName: null, reaction: null, readingMode: 'auto', clearHistoryBefore: null, category: null, ...update, version: 8,
        };
      }),
    },
    conversation: {
      update: jest.fn<any>(async (args: any) => ({
        id: CONV_ID, ...row, ...args.data,
        participants: [{ id: 'p-me', userId: ME, isActive: true, bannedAt: null, user: { id: ME, username: 'awa' } }],
      })),
      findUnique: jest.fn<any>(async () => ({ id: CONV_ID, ...row, participants: [] })),
      count: jest.fn<any>(async () => 0),
    },
    message: {
      create: jest.fn<any>(async ({ data }: any) => ({ id: 'sys-1', createdAt: new Date(), ...data })),
      findMany: jest.fn<any>(async () => (c.lastLine ? [c.lastLine] : [])),
      findUnique: jest.fn<any>(async () => c.lastLine ?? null),
      update: jest.fn<any>(async ({ data }: any) => ({ ...c.lastLine, ...data })),
    },
    userMessageDeletion: { findMany: jest.fn<any>(async () => []) },
    conversationShareLink: { findMany: jest.fn<any>(async () => []) },
  };
  const emitted: Array<{ rooms: readonly string[]; event: string; payload: any }> = [];
  const room = (rooms: readonly string[]) => (name: string): any => ({
    to: room([...rooms, name]),
    emit: (event: string, data: unknown) => emitted.push({ rooms: [...rooms, name], event, payload: data }),
  });
  const app = Fastify({ logger: false });
  const auth = async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = {
      type: 'user', isAuthenticated: true, isAnonymous: false, userId: ME,
      registeredUser: { id: ME, role: c.platformRole ?? 'USER' }, hasFullAccess: true,
    };
  };
  app.decorate('prisma', prisma as never);
  (app as unknown as Record<string, unknown>).socketIOHandler = {
    getManager: () => ({ getIO: () => ({ to: room([]) }), broadcastMessage: async () => undefined, enqueueOfflineMessageMutation: async () => undefined }),
  };
  const { registerCoreRoutes } = await import('../../../../routes/conversations/core');
  registerCoreRoutes(app, prisma as unknown as PrismaClient, auth, auth);
  await app.ready();
  const res = await app.inject({ method, url: `/conversations/${CONV_ID}`, headers: { authorization: 'Bearer x' }, payload });
  await app.close();
  const ofEvent = (event: string) => emitted.filter((e) => e.event === event);
  return {
    status: res.statusCode,
    body: res.json() as { code?: string; message?: string; data?: Record<string, unknown> },
    written: prisma.conversation.update.mock.calls.map((call: any) => call[0].data).filter((data: any) => !('lastMessageAt' in data)),
    updated: ofEvent(SERVER_EVENTS.CONVERSATION_UPDATED).map((e) => e.payload),
    preferences: ofEvent(SERVER_EVENTS.USER_PREFERENCES_UPDATED),
    preferenceWrites: prisma.userConversationPreferences.upsert.mock.calls.map((call: any) => call[0].update),
    notices: prisma.message.create.mock.calls.map((call: any) => call[0].data),
    rewritten: prisma.message.update.mock.calls.map((call: any) => call[0]),
    edited: ofEvent(SERVER_EVENTS.MESSAGE_EDITED).map((e) => e.payload),
    prisma,
  };
}

const AWA = { participantId: 'p-me', displayName: 'Awa' };

describe('PUT|PATCH /conversations/:id — le fond commun (#26356)', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each(['PUT', 'PATCH'] as const)('%s : un administrateur de groupe le choisit, tous l’apprennent et une ligne nomme l’auteur', async (method) => {
    const { status, body, written, updated, notices } = await change({ sharedBackground: LAGON }, GROUP_ADMIN, method);
    expect(status).toBe(200);
    expect(body.data?.sharedBackground).toEqual(LAGON);
    expect(written).toEqual([{ sharedBackground: LAGON }]);
    expect(updated[0]).toMatchObject({ conversationId: CONV_ID, sharedBackground: LAGON, updatedBy: { id: ME } });
    expect(notices).toHaveLength(1);
    expect(notices[0].metadata).toEqual({ kind: 'conversation-background', actor: AWA, change: 'set' });
    expect(notices[0].content).toBe('Awa a changé le fond');
    expect(systemEventFromMessage(notices[0])).not.toBeNull();
  });

  it('null rend le fond d’origine, et la ligne le dit', async () => {
    const { status, body, written, updated, notices } = await change({ sharedBackground: null }, { ...GROUP_ADMIN, before: LAGON });
    expect(status).toBe(200);
    expect(body.data).toHaveProperty('sharedBackground', null);
    expect(written).toEqual([{ sharedBackground: null }]);
    expect(updated[0]).toHaveProperty('sharedBackground', null);
    expect(notices[0].metadata).toEqual({ kind: 'conversation-background', actor: AWA, change: 'reset' });
    expect(notices[0].content).toBe('Awa a rétabli le fond d’origine');
  });

  it('un modèle ne se range que vérifié : un pack gratuit, ou un pack que je possède', async () => {
    const prestige = shared({ kind: 'design', pack: 'prestige', design: 'monogramme' });
    expect((await change({ sharedBackground: ZELLIGE }, GROUP_ADMIN)).written).toEqual([{ sharedBackground: ZELLIGE }]);
    expect((await change({ sharedBackground: prestige }, { ...GROUP_ADMIN, owns: ['wallpaper.prestige'] })).written).toEqual([{ sharedBackground: prestige }]);

    const refused = await change({ sharedBackground: prestige }, GROUP_ADMIN);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('PACK_NOT_OWNED');
    expect(refused.written).toEqual([]);
    expect(refused.updated).toEqual([]);
    expect(refused.notices).toEqual([]);
  });

  it.each([
    ['rien ne change', { before: LAGON }, LAGON],
    ['il n’y en avait pas, et il n’y en a toujours pas', { before: null }, null],
  ])('aucune ligne quand %s', async (_when, c, next) => {
    const { status, notices } = await change({ sharedBackground: next }, { ...GROUP_ADMIN, ...c });
    expect(status).toBe(200);
    expect(notices).toEqual([]);
  });

  describe('essayer plusieurs fonds de suite tient sur une ligne', () => {
    const lineOf = (notice: Record<string, unknown>) => ({
      id: 'sys-0', conversationId: CONV_ID, senderId: 'p-me', messageType: 'system', messageSource: 'system', createdAt: new Date(), userDeletions: [], metadata: notice,
    });

    it.each([
      ['un autre fond', AZUR, 'set', 'Awa a changé le fond'],
      ['celui d’origine', null, 'reset', 'Awa a rétabli le fond d’origine'],
    ] as const)('%s : la ligne que je viens d’écrire change, aucune ne s’ajoute', async (_label, next, state, content) => {
      const lastLine = lineOf({ kind: 'conversation-background', actor: AWA, change: 'set' });
      const { status, notices, rewritten, edited } = await change({ sharedBackground: next }, { ...GROUP_ADMIN, before: LAGON, lastLine });
      expect(status).toBe(200);
      expect(notices).toEqual([]);
      expect(rewritten).toEqual([expect.objectContaining({
        where: expect.objectContaining({ id: 'sys-0', senderId: 'p-me' }),
        data: expect.objectContaining({ content, metadata: { kind: 'conversation-background', actor: AWA, change: state } }),
      })]);
      expect(edited).toEqual([expect.objectContaining({ id: 'sys-0', content, isEdited: false })]);
    });

    it('la ligne d’un autre réglage reste, et la mienne s’ajoute', async () => {
      const lastLine = lineOf({ kind: 'message-lifetime', actor: AWA, seconds: 3600 });
      const { notices, rewritten } = await change({ sharedBackground: AZUR }, { ...GROUP_ADMIN, before: LAGON, lastLine });
      expect(rewritten).toEqual([]);
      expect(notices.map((notice: any) => notice.metadata.kind)).toEqual(['conversation-background']);
    });
  });

  it('les deux réglages communs et le titre voyagent ensemble, chacun avec sa ligne', async () => {
    const { written, notices } = await change({ title: 'Voyage', messageLifetimeSeconds: 3600, sharedBackground: AZUR }, GROUP_ADMIN);
    expect(written).toEqual([{ title: 'Voyage', messageLifetimeSeconds: 3600, sharedBackground: AZUR }]);
    expect(notices.map((notice: any) => notice.metadata.kind)).toEqual(['conversation-renamed', 'message-lifetime', 'conversation-background']);
  });

  it('renommer le groupe ne parle pas du fond', async () => {
    const { written, updated, preferenceWrites } = await change({ title: 'Voyage' }, { ...GROUP_ADMIN, before: LAGON, personal: { v: 1, background: { kind: 'solid', color: 'azur' }, accent: null, animate: true } });
    expect(written).toEqual([{ title: 'Voyage' }]);
    expect(updated[0]).not.toHaveProperty('sharedBackground');
    expect(preferenceWrites).toEqual([]);
  });

  describe('ce qui est rangé se sert par une lecture tolérante', () => {
    const NEWER = shared({ kind: 'hologram', depth: 3 });

    it.each([
      ['un changement de titre', { title: 'Voyage' }],
      ['une écriture vide', {}],
    ])('%s rend null pour un fond d’une passerelle plus récente', async (_label, payload) => {
      const { status, body } = await change(payload, { ...GROUP_ADMIN, before: NEWER });
      expect(status).toBe(200);
      expect(body.data).toHaveProperty('sharedBackground', null);
    });

    it('un champ ajouté à un fond connu ne sort pas, le fond si', async () => {
      const { body } = await change({ title: 'Voyage' }, { ...GROUP_ADMIN, before: { v: 1, background: { kind: 'solid', color: 'lagon', grain: 2 }, by: ME } });
      expect(body.data?.sharedBackground).toEqual(LAGON);
    });
  });

  describe('qui en a le droit', () => {
    it.each(vectors.rights.map((vector) => [vector._label, vector] as const))('%s', async (_label, { input, expected }) => {
      const { status, written } = await change({ sharedBackground: LAGON }, {
        type: input.conversationType, role: input.conversationRole, platformRole: input.platformRole, living: input.isLivingMember,
        blocked: input.blocked, encryptionMode: input.encryptionMode, level: input.peerLevel,
      });
      expect(status).toBe(expected.background === 'none' ? 403 : 200);
      expect(written).toEqual(expected.background === 'none' ? [] : [{ sharedBackground: LAGON }]);
    });

    it.each([
      ['un simple membre de groupe', { type: 'group', role: 'member' }],
      ['un modérateur de groupe', { type: 'group', role: 'moderator' }],
      ['un administrateur de groupe banni', { type: 'group', role: 'admin', living: false }],
      ['un étranger au groupe, même ADMIN de plateforme', { type: 'group', role: null, platformRole: 'ADMIN' }],
      ['un pair banni d’une directe', { type: 'direct', role: 'member', living: false }],
      ['un pair dont l’autre a bloqué le compte', { type: 'direct', role: 'member', blocked: true }],
    ] as ReadonlyArray<[string, Case]>)('%s est refusé (SHARED_BACKGROUND_FORBIDDEN), et rien ne bouge', async (_who, c) => {
      const mine = { v: 1, background: { kind: 'solid', color: 'azur' }, accent: null, animate: true };
      const { status, body, written, updated, notices, preferenceWrites } = await change({ sharedBackground: LAGON }, { ...c, personal: mine });
      expect(status).toBe(403);
      expect(body.code).toBe('SHARED_BACKGROUND_FORBIDDEN');
      expect([written, updated, notices, preferenceWrites]).toEqual([[], [], [], []]);
    });

    it.each([
      ['la conversation globale, à son créateur', { type: 'global', role: 'creator' }],
      ['la conversation globale, à un simple membre', { type: 'global', role: 'member' }],
      ['un type que ce serveur ne connaît pas', { type: 'hologram', role: 'admin' }],
      ['une conversation avec une autre messagerie', { type: 'external', role: 'creator' }],
    ] as ReadonlyArray<[string, Case]>)('%s n’en propose pas (SHARED_BACKGROUND_NOT_APPLICABLE)', async (_where, c) => {
      const { status, body, written } = await change({ sharedBackground: LAGON }, c);
      expect(status).toBe(403);
      expect(body.code).toBe('SHARED_BACKGROUND_NOT_APPLICABLE');
      expect(written).toEqual([]);
    });

    it('le pair d’une directe n’y gagne AUCUN autre champ', async () => {
      const { status, written } = await change({ sharedBackground: LAGON, title: 'à moi' }, { type: 'direct', role: 'member' });
      expect(status).toBe(403);
      expect(written).toEqual([]);
    });

    it('le pair d’une directe règle les deux réglages communs d’un coup', async () => {
      const { status, written } = await change({ sharedBackground: LAGON, messageLifetimeSeconds: 3600 }, { type: 'direct', role: 'member' });
      expect(status).toBe(200);
      expect(written).toEqual([{ messageLifetimeSeconds: 3600, sharedBackground: LAGON }]);
    });

    it('la durée de vie garde ses réponses : refusée en même temps que le fond, c’est elle qui répond', async () => {
      const both = { sharedBackground: LAGON, messageLifetimeSeconds: 3600 };
      expect((await change(both, { type: 'group', role: 'member' })).body.code).toBe('MESSAGE_LIFETIME_FORBIDDEN');
      expect((await change(both, { type: 'global', role: 'admin' })).body.code).toBe('MESSAGE_LIFETIME_NOT_APPLICABLE');
      expect((await change({ messageLifetimeSeconds: 3600 }, { type: 'external', role: 'creator' })).status).toBe(200);
    });

    it('qui n’a pas le droit reçoit la même réponse quel que soit le fond demandé', async () => {
      const probes = [LAGON, ZELLIGE, shared({ kind: 'design', pack: 'prestige', design: 'monogramme' }), A_PHOTO, shared({ kind: 'hologram' }), null];
      const answers = await Promise.all(probes.map(async (sharedBackground) => {
        const { status, body, prisma } = await change({ sharedBackground }, { type: 'group', role: null });
        expect(prisma.userPackOwnership.findMany).not.toHaveBeenCalled();
        expect(prisma.messageAttachment.findUnique).not.toHaveBeenCalled();
        return { status, body };
      }));
      expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
      expect(answers[0].body.code).toBe('SHARED_BACKGROUND_FORBIDDEN');
    });
  });

  describe('ce qu’il peut choisir', () => {
    it.each([
      ['une version inconnue', { v: 2, background: { kind: 'solid', color: 'lagon' } }],
      ['un fond inconnu', shared({ kind: 'hologram' })],
      ['une couleur hors de la gamme', shared({ kind: 'solid', color: 'fluo' })],
      ['un champ en trop', { ...LAGON, accent: 'corail' }],
      ['un fond sans enveloppe', { kind: 'solid', color: 'lagon' }],
      ['« rien de choisi », qui s’écrit null', shared({ kind: 'signature' })],
      ['un objet vide', {}],
    ])('%s est refusé : 400 INVALID_APPEARANCE, sans rien écrire', async (_label, sharedBackground) => {
      const { status, body, written, updated, notices } = await change({ sharedBackground }, GROUP_ADMIN);
      expect(status).toBe(400);
      expect(body.code).toBe('INVALID_APPEARANCE');
      expect([written, updated, notices]).toEqual([[], [], []]);
    });

    it('un refus n’écrit aucun des champs qui l’accompagnent', async () => {
      const { status, written } = await change({ title: 'Voyage', sharedBackground: shared({ kind: 'hologram' }) }, GROUP_ADMIN);
      expect(status).toBe(400);
      expect(written).toEqual([]);
    });

    it('une image à quelqu’un qui n’est pas un Ami : SHARED_BACKGROUND_NEEDS_FRIENDSHIP', async () => {
      const { status, body, written } = await change({ sharedBackground: A_PHOTO }, { type: 'direct', role: 'creator', level: 'ACQUAINTANCE' });
      expect(status).toBe(403);
      expect(body.code).toBe('SHARED_BACKGROUND_NEEDS_FRIENDSHIP');
      expect(written).toEqual([]);
    });

    it.each([
      ['un groupe', { type: 'group', role: 'creator' }],
      ['un tête-à-tête entre Proches', { type: 'direct', role: 'member', level: 'CLOSE' }],
    ] as ReadonlyArray<[string, Case]>)('une image dans %s chiffré de bout en bout : E2EE_PLAINTEXT_REFUSED', async (_where, c) => {
      const { status, body, written } = await change({ sharedBackground: A_PHOTO }, { ...c, encryptionMode: 'e2ee' });
      expect(status).toBe(400);
      expect(body.code).toBe('E2EE_PLAINTEXT_REFUSED');
      expect(written).toEqual([]);
    });

    it('une pièce qui n’existe pas : 404 ATTACHMENT_NOT_AVAILABLE', async () => {
      const { status, body, written } = await change({ sharedBackground: A_PHOTO }, GROUP_ADMIN);
      expect(status).toBe(404);
      expect(body.code).toBe('ATTACHMENT_NOT_AVAILABLE');
      expect(written).toEqual([]);
    });
  });

  describe('une photo ou une vidéo que l’auteur vient de déposer', () => {
    const DIR = `2026/12/${ME}`;
    const video = (attachmentId = PHOTO) => shared({ kind: 'video', attachmentId, veil: 0.2, blur: 0 });
    const upload = (file: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
      id: PHOTO, messageId: null, message: null, filePath: `${DIR}/${file}`, mimeType: file.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg', fileSize: 1,
      uploadedBy: ME, isAnonymous: false, isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, ...over,
    });
    let uploadRoot: string;
    const previousUploadPath = process.env.UPLOAD_PATH;

    beforeAll(async () => {
      uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'shared-background-'));
      process.env.UPLOAD_PATH = uploadRoot;
      await writeStoredFile(uploadRoot, `${DIR}/photo.jpg`, TINY_JPEG);
      await writeStoredFile(uploadRoot, `${DIR}/gif.jpg`, TINY_GIF);
      writeLoopVideo(path.join(uploadRoot, DIR, 'longue.mp4'), { seconds: 31, sound: false });
    });
    beforeEach(() => writeLoopVideo(path.join(uploadRoot, DIR, 'parlee.mp4'), { seconds: 1, sound: true }));
    afterAll(async () => {
      if (previousUploadPath === undefined) delete process.env.UPLOAD_PATH;
      else process.env.UPLOAD_PATH = previousUploadPath;
      await fs.rm(uploadRoot, { recursive: true, force: true });
    });
    const soundOf = (file: string) => streamKindsOf(path.join(uploadRoot, DIR, file)).includes('audio');

    it.each([
      ['une photo, dans un groupe', 'photo.jpg', A_PHOTO, GROUP_ADMIN],
      ['une vidéo, dans un groupe', 'parlee.mp4', video(), GROUP_ADMIN],
      ['une photo, entre Amis', 'photo.jpg', A_PHOTO, { type: 'direct', role: 'member', level: 'FRIEND' }],
      ['une vidéo, entre Amis', 'parlee.mp4', video(), { type: 'direct', role: 'member', level: 'FRIEND' }],
    ] as ReadonlyArray<[string, string, unknown, Case]>)('%s : tous la reçoivent, et son fichier est marqué pour cette conversation', async (_label, file, sharedBackground, c) => {
      const piece = upload(file);
      const { status, body, written, updated, notices } = await change({ sharedBackground }, { ...c, piece });
      expect(status).toBe(200);
      expect(body.data?.sharedBackground).toEqual(sharedBackground);
      expect(written).toEqual([{ sharedBackground }]);
      expect(updated[0]).toMatchObject({ sharedBackground });
      expect(notices.map((notice: any) => notice.metadata.change)).toEqual(['set']);
      expect(piece.wallpaperConversationId).toBe(CONV_ID);
      if (file.endsWith('.mp4')) expect(soundOf(file)).toBe(false);
    });

    it.each([
      ['une vidéo trop longue', 'longue.mp4', video(), 413, 'BACKGROUND_VIDEO_TOO_LONG'],
      ['un format qui ne convient pas', 'gif.jpg', A_PHOTO, 415, 'BACKGROUND_MEDIA_UNSUPPORTED'],
    ])('%s : la réponse porte son code, et rien ne bouge', async (_label, file, sharedBackground, expected, code) => {
      const piece = upload(file);
      const { status, body, written, updated, notices } = await change({ title: 'Voyage', sharedBackground }, { ...GROUP_ADMIN, piece });
      expect(status).toBe(expected);
      expect(body).toMatchObject({ success: false, code });
      expect(body.message).toBeTruthy();
      expect([written, updated, notices]).toEqual([[], [], []]);
      expect(piece.wallpaperConversationId).toBeUndefined();
    });

    it.each([
      ['qui n’est pas un Ami', { type: 'direct', role: 'creator', level: 'ACQUAINTANCE' }],
      ['dans une conversation chiffrée de bout en bout', { ...GROUP_ADMIN, encryptionMode: 'e2ee' }],
    ] as ReadonlyArray<[string, Case]>)('à quelqu’un %s : le fichier n’est ni lu, ni réécrit, ni marqué', async (_label, c) => {
      const piece = upload('parlee.mp4');
      const { status, prisma } = await change({ sharedBackground: video() }, { ...c, piece });
      expect(status).toBeGreaterThanOrEqual(400);
      expect(prisma.messageAttachment.findUnique).not.toHaveBeenCalled();
      expect(soundOf('parlee.mp4')).toBe(true);
      expect(piece.wallpaperConversationId).toBeUndefined();
    });

    it('un autre administrateur règle le voile du fond commun du moment, sans une ligne de plus', async () => {
      const piece = upload('photo.jpg', { uploadedBy: PEER, wallpaperConversationId: CONV_ID });
      const darker = shared({ kind: 'photo', attachmentId: PHOTO, veil: 0.6, blur: 4 });
      const { status, written, updated, notices } = await change({ sharedBackground: darker }, { ...GROUP_ADMIN, before: A_PHOTO, piece });
      expect(status).toBe(200);
      expect(written).toEqual([{ sharedBackground: darker }]);
      expect(updated[0]).toMatchObject({ sharedBackground: darker });
      expect(notices).toEqual([]);
    });

    it('le fichier d’un autre, qui n’est plus le fond commun, ne se reprend pas', async () => {
      const piece = upload('photo.jpg', { uploadedBy: PEER, wallpaperConversationId: CONV_ID });
      const { status, body, written } = await change({ sharedBackground: A_PHOTO }, { ...GROUP_ADMIN, before: LAGON, piece });
      expect(status).toBe(404);
      expect(body.code).toBe('ATTACHMENT_NOT_AVAILABLE');
      expect(written).toEqual([]);
    });
  });

  describe('le choisir l’applique aussi à moi', () => {
    const MINE = { v: 1, background: { kind: 'solid', color: 'azur' }, accent: 'corail', animate: false };

    it.each([
      ['choisir un fond commun', LAGON, { before: null }],
      ['rendre celui d’origine', null, { before: LAGON }],
      ['rechoisir le même', LAGON, { before: LAGON }],
    ])('%s remet mon fond à « rien de choisi », garde mon accent et prévient mes appareils', async (_label, next, c) => {
      const { status, preferenceWrites, preferences } = await change({ sharedBackground: next }, { ...GROUP_ADMIN, ...c, personal: MINE });
      expect(status).toBe(200);
      expect(preferenceWrites).toEqual([{ appearance: { ...MINE, background: { kind: 'signature' } }, version: { increment: 1 } }]);
      expect(preferences.map((event) => event.rooms)).toEqual([[ROOMS.user(ME)]]);
      expect(preferences[0].payload).toMatchObject({ userId: ME, conversationId: CONV_ID, version: 8, preferences: { appearance: { background: { kind: 'signature' }, accent: 'corail', animate: false } } });
    });

    it.each([
      ['rien de rangé', undefined],
      ['une apparence vide', null],
      ['un accent seul', { v: 1, background: { kind: 'signature' }, accent: 'corail', animate: true }],
    ])('%s : rien à remettre, rien d’écrit', async (_label, personal) => {
      const { preferenceWrites, preferences } = await change({ sharedBackground: LAGON }, { ...GROUP_ADMIN, personal });
      expect(preferenceWrites).toEqual([]);
      expect(preferences).toEqual([]);
    });

    it('un fond personnel d’une passerelle plus récente s’efface aussi', async () => {
      const { preferenceWrites } = await change({ sharedBackground: LAGON }, { ...GROUP_ADMIN, personal: { v: 1, background: { kind: 'hologram' }, accent: 'corail', animate: true } });
      expect(preferenceWrites).toEqual([{ appearance: { v: 1, background: { kind: 'signature' }, accent: 'corail', animate: true }, version: { increment: 1 } }]);
    });

    it('mes préférences indisponibles n’annulent pas le fond que tous viennent de recevoir', async () => {
      const { status, updated, notices } = await change({ sharedBackground: LAGON }, { ...GROUP_ADMIN, personal: MINE, preferencesDown: true });
      expect(status).toBe(200);
      expect(updated[0]).toMatchObject({ sharedBackground: LAGON });
      expect(notices).toHaveLength(1);
    });
  });
});
