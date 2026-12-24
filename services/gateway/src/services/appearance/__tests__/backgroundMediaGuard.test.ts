/**
 * #26356 — le FICHIER d'un fond, pour moi comme pour tous : une pièce de CETTE
 * conversation, que son message gouverne, ou un envoi que je viens de faire, que la
 * passerelle mesure, rend muet, puis marque. Vrais fichiers, vrai ffmpeg, et une base
 * qui distingue un champ absent d'un champ nul.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, jest } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { BACKGROUND_MEDIA_LIMITS } from '@meeshy/shared/types/conversation-appearance';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { imageStreamHashOf, streamKindsOf, TINY_GIF, TINY_JPEG, writeLoopVideo, writeStoredFile } from '../../../__tests__/helpers/background-media-files';
import { matchesMongoWhere } from '../../../__tests__/helpers/mongo-where';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

import { refuseBackgroundFile, type BackgroundFileUse } from '../backgroundMediaGuard';

type Row = Record<string, unknown>;
type Kind = 'photo' | 'video';

const ME = '507f1f77bcf86cd799439011';
const SOMEONE = '507f1f77bcf86cd799439012';
const CONVERSATION = '507f1f77bcf86cd799439abc';
const ELSEWHERE = '507f1f77bcf86cd7994390ff';
const PIECE = '507f1f77bcf86cd799439f01';
const DIR = '2026/12/507f1f77bcf86cd799439011';
const JOINED_AT = new Date('2026-06-01T00:00:00Z');
const PERSONAL: BackgroundFileUse = { kind: 'personal' };
const SHARED: BackgroundFileUse = { kind: 'shared', current: null };
const BOTH: ReadonlyArray<[string, BackgroundFileUse]> = [['pour moi', PERSONAL], ['pour tous', SHARED]];
const UNAVAILABLE = { status: 404, code: 'ATTACHMENT_NOT_AVAILABLE' };

let uploadRoot: string;
const previousUploadPath = process.env.UPLOAD_PATH;
const absolute = (name: string) => path.join(uploadRoot, DIR, name);

beforeAll(async () => {
  uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'background-guard-'));
  process.env.UPLOAD_PATH = uploadRoot;
  await fs.mkdir(path.join(uploadRoot, DIR), { recursive: true });
  await writeStoredFile(uploadRoot, `${DIR}/photo.jpg`, TINY_JPEG);
  await writeStoredFile(uploadRoot, `${DIR}/gif.png`, TINY_GIF);
  await writeStoredFile(uploadRoot, `${DIR}/lourde.jpg`, TINY_JPEG);
  await fs.truncate(absolute('lourde.jpg'), BACKGROUND_MEDIA_LIMITS.imageMaxBytes + 1);
  writeLoopVideo(absolute('muette.mp4'), { seconds: 1, sound: false });
  writeLoopVideo(absolute('longue.mp4'), { seconds: 31, sound: false });
  writeLoopVideo(absolute('lourde.mp4'), { seconds: 1, sound: false });
  await fs.truncate(absolute('lourde.mp4'), BACKGROUND_MEDIA_LIMITS.videoMaxBytes + 1);
});
beforeEach(() => writeLoopVideo(absolute('parlee.mp4'), { seconds: 2, sound: true }));
afterAll(async () => {
  if (previousUploadPath === undefined) delete process.env.UPLOAD_PATH;
  else process.env.UPLOAD_PATH = previousUploadPath;
  await fs.rm(uploadRoot, { recursive: true, force: true });
});

const message = (over: Row = {}): Row => ({
  id: '507f1f77bcf86cd799439e01', createdAt: new Date('2026-07-01T00:00:00Z'), conversationId: CONVERSATION,
  deletedAt: null, expiresAt: null, lifetimeEndsAt: null, ephemeralDuration: null, isViewOnce: false, isBlurred: false, effectFlags: 0, viewOnceBurnedAt: null, ...over,
});
const piece = (file: string, over: Row = {}): Row => ({
  id: PIECE, filePath: `${DIR}/${file}`, mimeType: file.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg', fileSize: 1, uploadedBy: ME, isAnonymous: false,
  isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, ...over,
});
/** Une pièce ENVOYÉE : son message la gouverne. */
const sent = (file: string, over: Row = {}, carrier: Row = {}): Row => piece(file, { messageId: message().id, message: message(carrier), ...over });
/** Un dépôt sans message : la clé `messageId` est là, nulle, comme l'écrivent les portes d'envoi. */
const upload = (file: string, over: Row = {}): Row => piece(file, { messageId: null, message: null, ...over });

function base(row: Row | null, options: { hidden?: readonly string[]; beforeMark?: (row: Row) => void } = {}) {
  const rows = row === null ? [] : [row];
  const prisma = {
    messageAttachment: {
      findUnique: async ({ where }: { where: { id: string } }) => structuredClone(rows.find((candidate) => candidate.id === where.id) ?? null),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        rows.forEach((candidate) => options.beforeMark?.(candidate));
        const hit = rows.filter((candidate) => matchesMongoWhere(candidate, where));
        hit.forEach((candidate) => Object.assign(candidate, data));
        return { count: hit.length };
      },
    },
    participant: { findFirst: async () => ({ id: 'p1', role: 'member', joinedAt: JOINED_AT, shareLinkId: null, historyVisibleFrom: null, permissions: { canViewHistory: false }, anonymousSession: null, user: { role: 'USER' } }) },
    userMessageDeletion: { findMany: async () => (options.hidden ?? []).map((messageId) => ({ messageId })) },
    userConversationPreferences: { findFirst: async () => null },
  };
  return prisma as never;
}

const choose = (prisma: never, kind: Kind, use: BackgroundFileUse, userId = ME) =>
  refuseBackgroundFile(prisma, { userId, conversationId: CONVERSATION, background: { kind, attachmentId: PIECE, veil: 0.3, blur: 0 }, use });

describe('un envoi que je viens de faire', () => {
  it.each(BOTH)('une photo %s : mesurée, puis marquée pour cette conversation', async (_label, use) => {
    const row = upload('photo.jpg');
    expect(await choose(base(row), 'photo', use)).toBeNull();
    expect(row).toMatchObject({ wallpaperConversationId: CONVERSATION, fileSize: TINY_JPEG.length, messageId: null });
  });

  it.each(BOTH)('une vidéo %s : son retiré, image intacte, durée et poids mesurés', async (_label, use) => {
    const before = imageStreamHashOf(absolute('parlee.mp4'));
    const row = upload('parlee.mp4', { duration: 3_600_000 });
    expect(await choose(base(row), 'video', use)).toBeNull();
    expect(streamKindsOf(absolute('parlee.mp4'))).toEqual(['video']);
    expect(imageStreamHashOf(absolute('parlee.mp4'))).toBe(before);
    expect(row).toMatchObject({ wallpaperConversationId: CONVERSATION, fileSize: (await fs.stat(absolute('parlee.mp4'))).size });
    expect(row.duration).toBeLessThan(2_500);
    expect(row.duration).toBeGreaterThan(1_500);
  });

  it('une vidéo déjà muette n’est pas réécrite', async () => {
    const before = await fs.readFile(absolute('muette.mp4'));
    expect(await choose(base(upload('muette.mp4')), 'video', PERSONAL)).toBeNull();
    expect((await fs.readFile(absolute('muette.mp4'))).equals(before)).toBe(true);
  });

  it('la marque écrite à null : admis et marqué pareillement', async () => {
    const row = upload('photo.jpg', { wallpaperConversationId: null });
    expect(await choose(base(row), 'photo', PERSONAL)).toBeNull();
    expect(row.wallpaperConversationId).toBe(CONVERSATION);
  });

  it.each([
    ['déposé par quelqu’un d’autre', () => upload('photo.jpg', { uploadedBy: SOMEONE })],
    ['déposé par un invité', () => upload('photo.jpg', { isAnonymous: true })],
    ['déjà le fond d’une autre conversation', () => upload('photo.jpg', { wallpaperConversationId: ELSEWHERE })],
    ['chiffré', () => upload('photo.jpg', { isEncrypted: true })],
    ['chiffré de bout en bout', () => upload('photo.jpg', { encryptionMode: 'E2EE' })],
    ['à vue unique', () => upload('photo.jpg', { isViewOnce: true })],
    ['flouté', () => upload('photo.jpg', { effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED })],
    ['dont le message a disparu', () => upload('photo.jpg', { messageId: message().id })],
    ['sans la clé messageId (d’avant #19801) : le ménage ne le verrait jamais, il ne s’effacerait pas', () => { const { messageId: _absent, ...row } = upload('photo.jpg'); return row; }],
    ['dont le fichier a disparu', () => upload('absente.jpg')],
  ])('%s : 404, et rien n’est marqué', async (_label, make) => {
    for (const [, use] of BOTH) {
      const row = make();
      const mark = row.wallpaperConversationId;
      expect(await choose(base(row), 'photo', use)).toMatchObject(UNAVAILABLE);
      expect(row.wallpaperConversationId).toBe(mark);
    }
  });

  it('inconnu : la même réponse', async () => {
    expect(await choose(base(null), 'photo', SHARED)).toMatchObject(UNAVAILABLE);
  });

  it.each<[string, string, Kind, Record<string, unknown>]>([
    ['une photo de plus de 10 Mio', 'lourde.jpg', 'photo', { status: 413, code: 'BACKGROUND_MEDIA_TOO_LARGE' }],
    ['une vidéo de plus de 25 Mio', 'lourde.mp4', 'video', { status: 413, code: 'BACKGROUND_MEDIA_TOO_LARGE' }],
    ['une vidéo de 31 secondes', 'longue.mp4', 'video', { status: 413, code: 'BACKGROUND_VIDEO_TOO_LONG' }],
    ['un GIF annoncé comme PNG', 'gif.png', 'photo', { status: 415, code: 'BACKGROUND_MEDIA_UNSUPPORTED' }],
    ['une vidéo choisie comme photo', 'muette.mp4', 'photo', { status: 415, code: 'BACKGROUND_MEDIA_UNSUPPORTED' }],
    ['une photo choisie comme vidéo', 'photo.jpg', 'video', { status: 415, code: 'BACKGROUND_MEDIA_UNSUPPORTED' }],
  ])('%s est refusée, quoi qu’annonce la ligne', async (_label, file, kind, expected) => {
    for (const [, use] of BOTH) {
      const row = upload(file, { fileSize: 10, duration: 1_000 });
      expect(await choose(base(row), kind, use)).toMatchObject(expected);
      expect(row.wallpaperConversationId).toBeUndefined();
    }
  });

  it('parti dans un message pendant qu’on le mesurait : il n’est pas marqué', async () => {
    const row = upload('photo.jpg');
    expect(await choose(base(row, { beforeMark: (candidate) => { candidate.messageId = message().id; } }), 'photo', SHARED)).toMatchObject(UNAVAILABLE);
    expect(row.wallpaperConversationId).toBeUndefined();
  });

  it('pris pour une autre conversation pendant qu’on le mesurait : il lui reste', async () => {
    const row = upload('photo.jpg');
    expect(await choose(base(row, { beforeMark: (candidate) => { candidate.wallpaperConversationId = ELSEWHERE; } }), 'photo', SHARED)).toMatchObject(UNAVAILABLE);
    expect(row.wallpaperConversationId).toBe(ELSEWHERE);
  });

  it('demandé deux fois à la fois, il est admis deux fois', async () => {
    const prisma = base(upload('parlee.mp4'));
    expect(await Promise.all([choose(prisma, 'video', SHARED), choose(prisma, 'video', SHARED)])).toEqual([null, null]);
    expect(streamKindsOf(absolute('parlee.mp4'))).toEqual(['video']);
  });
});

describe('un fichier déjà marqué pour cette conversation', () => {
  const marked = (file: string, over: Row = {}) => upload(file, { wallpaperConversationId: CONVERSATION, ...over });
  const current = (kind: Kind, attachmentId = PIECE): BackgroundFileUse => ({ kind: 'shared', current: { kind, attachmentId, veil: 0.3, blur: 0 } });

  it.each(BOTH)('le mien, %s : le voile et le flou se règlent sans tout remesurer', async (_label, use) => {
    expect(await choose(base(marked('plus-la.jpg')), 'photo', use)).toBeNull();
  });

  it('le mien, choisi sous l’autre genre : ses octets tranchent', async () => {
    expect(await choose(base(marked('photo.jpg')), 'video', PERSONAL)).toMatchObject({ code: 'BACKGROUND_MEDIA_UNSUPPORTED' });
  });

  it('celui d’un autre, quand c’est le fond commun du moment : qui en a le droit en règle le voile', async () => {
    expect(await choose(base(marked('photo.jpg', { uploadedBy: SOMEONE })), 'photo', current('photo'))).toBeNull();
  });

  it.each<[string, BackgroundFileUse, Kind]>([
    ['pour moi seul', PERSONAL, 'photo'],
    ['quand le fond commun en est un autre', current('photo', '507f1f77bcf86cd799439f99'), 'photo'],
    ['quand il n’y a pas de fond commun', SHARED, 'photo'],
    ['sous un autre genre', current('photo'), 'video'],
  ])('celui d’un autre, %s : 404', async (_label, use, kind) => {
    expect(await choose(base(marked('photo.jpg', { uploadedBy: SOMEONE })), kind, use)).toMatchObject(UNAVAILABLE);
  });
});

describe('une pièce déjà envoyée dans cette conversation', () => {
  it('une photo pour moi garde la règle livrée : aucune limite nouvelle, aucune marque', async () => {
    const row = sent('lourde.jpg', { uploadedBy: SOMEONE });
    expect(await choose(base(row), 'photo', PERSONAL)).toBeNull();
    expect(row).not.toHaveProperty('wallpaperConversationId');
  });

  it.each(BOTH)('une vidéo, %s : mesurée, jamais réécrite ni marquée — elle est au message', async (_label, use) => {
    const before = await fs.readFile(absolute('parlee.mp4'));
    const row = sent('parlee.mp4', { uploadedBy: SOMEONE });
    expect(await choose(base(row), 'video', use)).toBeNull();
    expect((await fs.readFile(absolute('parlee.mp4'))).equals(before)).toBe(true);
    expect(row).not.toHaveProperty('wallpaperConversationId');
  });

  it.each<[string, string, Kind, BackgroundFileUse, string]>([
    ['une vidéo trop longue, pour moi', 'longue.mp4', 'video', PERSONAL, 'BACKGROUND_VIDEO_TOO_LONG'],
    ['une vidéo trop longue, pour tous', 'longue.mp4', 'video', SHARED, 'BACKGROUND_VIDEO_TOO_LONG'],
    ['une photo trop lourde, pour tous', 'lourde.jpg', 'photo', SHARED, 'BACKGROUND_MEDIA_TOO_LARGE'],
    ['un GIF, pour tous', 'gif.png', 'photo', SHARED, 'BACKGROUND_MEDIA_UNSUPPORTED'],
  ])('%s est refusée', async (_label, file, kind, use, code) => {
    expect(await choose(base(sent(file)), kind, use)).toMatchObject({ code });
  });

  const CLOSED: ReadonlyArray<[string, Row, Row]> = [
    ['d’une autre conversation', {}, { conversationId: ELSEWHERE }],
    ['d’un message supprimé', {}, { deletedAt: new Date('2026-07-02T00:00:00Z') }],
    ['d’un message dont la durée est passée', {}, { lifetimeEndsAt: new Date('2026-07-02T00:00:00Z') }],
    ['d’un message éphémère', {}, { expiresAt: new Date('2099-01-01T00:00:00Z') }],
    ['d’un message à vue unique', {}, { isViewOnce: true }],
    ['d’un message flouté', {}, { effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED }],
    ['d’un message brûlé', {}, { viewOnceBurnedAt: new Date('2026-07-02T00:00:00Z') }],
    ['envoyée avant mon arrivée', {}, { createdAt: new Date('2026-05-01T00:00:00Z') }],
    ['elle-même à vue unique', { isViewOnce: true }, {}],
    ['elle-même floutée', { isBlurred: true }, {}],
    ['chiffrée', { isEncrypted: true }, {}],
    ['chiffrée de bout en bout', { encryptionMode: 'e2ee' }, {}],
  ];
  it.each(CLOSED)('%s : 404, en photo comme en vidéo, pour moi comme pour tous', async (_label, over, carrier) => {
    for (const [, use] of BOTH) {
      expect(await choose(base(sent('photo.jpg', over, carrier)), 'photo', use)).toMatchObject(UNAVAILABLE);
      expect(await choose(base(sent('muette.mp4', over, carrier)), 'video', use)).toMatchObject(UNAVAILABLE);
    }
  });

  it('d’un message que j’ai retiré de ma vue : 404', async () => {
    expect(await choose(base(sent('photo.jpg'), { hidden: [message().id as string] }), 'photo', SHARED)).toMatchObject(UNAVAILABLE);
  });

  it('d’un autre genre que celui demandé : 404', async () => {
    expect(await choose(base(sent('muette.mp4')), 'photo', SHARED)).toMatchObject(UNAVAILABLE);
    expect(await choose(base(sent('photo.jpg')), 'video', PERSONAL)).toMatchObject(UNAVAILABLE);
  });

  it('marquée puis envoyée : son message la gouverne, la marque ne lui ouvre rien', async () => {
    const row = sent('photo.jpg', { wallpaperConversationId: CONVERSATION }, { conversationId: ELSEWHERE });
    expect(await choose(base(row), 'photo', PERSONAL)).toMatchObject(UNAVAILABLE);
  });
});

it('aucun refus ne parle de ce que le serveur garde ni pour combien de temps (#26346)', async () => {
  const { BACKGROUND_REFUSALS } = await import('../backgroundRefusal');
  const texts = Object.values(BACKGROUND_REFUSALS).map((refusal) => refusal.message);
  expect(texts.length).toBeGreaterThan(5);
  expect(texts.filter((text) => /gard|conserv|supprim|effac|stock|heure|jour|delet|retain/i.test(text))).toEqual([]);
});
