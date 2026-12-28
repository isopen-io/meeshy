/**
 * #13100 — le rattrapage scelle les pièces des conversations `server` /
 * `hybrid` déposées en clair, par le site de l'envoi. À blanc, il ne fait que
 * compter : ni base ni disque ne changent. Rejoué, il ne rescelle rien.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import * as crypto from 'crypto';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

import { backfillAtRestAttachments } from '../atRest/atRestBackfill';
import type { AtRestFileAccess, AtRestFileRecord } from '../atRest/atRestFiles';

const SERVER_CONV = 'dddddddddddddddddddddd01';
const PLAIN_CONV = 'dddddddddddddddddddddd02';
const E2EE_CONV = 'dddddddddddddddddddddd03';
const DIR = '2026/09/68f2a81417a557e8ce4ddfc1';

type Row = Record<string, unknown> & { id: string };

const piece = (id: string, messageId: string, name: string): Row => ({
  id, messageId, filePath: `${DIR}/${name}`, fileUrl: `${DIR}/${name}`, thumbnailPath: null, thumbnailUrl: null,
  imageVariants: null, avifVariants: null, renditions: null, translations: null, isEncrypted: false, encryptionMode: null, processingState: null,
});

type Extra = { readonly conversations?: Row[]; readonly messages?: Row[]; readonly attachments?: Row[] };

function world(uploadRoot: string, extra: Extra = {}) {
  const writes: string[] = [];
  const reads: string[] = [];
  const records = new Map<string, AtRestFileRecord>();
  const conversations: Row[] = [
    { id: SERVER_CONV, encryptionMode: 'server', encryptionEnabledAt: new Date() },
    { id: 'dddddddddddddddddddddd04', encryptionMode: 'hybrid', encryptionEnabledAt: null },
    { id: E2EE_CONV, encryptionMode: 'e2ee', encryptionEnabledAt: new Date() },
    { id: PLAIN_CONV, encryptionMode: null, encryptionEnabledAt: null },
    ...(extra.conversations ?? []),
  ];
  const messages: Row[] = [
    { id: 'bbbbbbbbbbbbbbbbbbbbbbb1', conversationId: SERVER_CONV },
    { id: 'bbbbbbbbbbbbbbbbbbbbbbb2', conversationId: PLAIN_CONV },
    ...(extra.messages ?? []),
  ];
  const attachments: Row[] = [
    piece('aaaaaaaaaaaaaaaaaaaaaaa1', 'bbbbbbbbbbbbbbbbbbbbbbb1', 'photo_0f8fad5b-d9cb-469f-a165-70867728950e.png'),
    piece('aaaaaaaaaaaaaaaaaaaaaaa2', 'bbbbbbbbbbbbbbbbbbbbbbb2', 'autre_1b9d4c3e-8a7b-4f5e-9d3c-2b1a5f0c2e7a.png'),
    ...(extra.attachments ?? []),
  ];
  const matches = (row: Row, where: Record<string, unknown>) => Object.entries(where).every(([key, value]) => {
    if (value === null || typeof value !== 'object' || value instanceof Date) return row[key] === value;
    const { in: among, notIn, gte } = value as { in?: unknown[]; notIn?: unknown[]; gte?: string | Date };
    const cell = row[key] as string | Date;
    return (among === undefined || among.includes(cell)) && !notIn?.includes(cell) && (gte === undefined || (cell !== null && cell >= gte));
  });
  const by = (column: string) => (a: Row, b: Row) => (String(a[column]) < String(b[column]) ? -1 : 1);
  const table = (rows: Row[], name: string) => ({
    findUnique: async ({ where }: { where: Record<string, unknown> }) => rows.find((row) => matches(row, where)) ?? null,
    findMany: async ({ where, take, orderBy = {} }: { where: Record<string, unknown>; take?: number; orderBy?: Record<string, 'asc'> }) => {
      reads.push(name);
      const found = rows.filter((row) => matches(row, where));
      return Object.keys(orderBy).reduce((sorted, column) => sorted.sort(by(column)), found).slice(0, take ?? rows.length).map((row) => ({ ...row }));
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      writes.push(name);
      const hit = rows.filter((row) => matches(row, where));
      hit.forEach((row) => Object.assign(row, data));
      return { count: hit.length };
    },
  });
  const access: AtRestFileAccess = {
    store: {
      find: async (key) => records.get(key) ?? null,
      save: async (record) => { writes.push('AttachmentFileAtRest'); records.set(record.storageKey, record); },
      remove: async (key) => { records.delete(key); },
      ofAttachment: async (attachmentId) => [...records.values()].filter((record) => record.attachmentId === attachmentId),
      replacingSince: async () => [],
    },
    keyring: { fileSealingKey: async () => ({ keyId: 'k1', key: crypto.randomBytes(32) }), fileOpeningKey: async () => Buffer.alloc(32) },
  };
  return {
    writes,
    reads,
    records,
    attachments,
    deps: {
      prisma: { conversation: table(conversations, 'Conversation'), message: table(messages, 'Message'), messageAttachment: table(attachments, 'MessageAttachment') } as never,
      uploadRoot,
      access,
    },
  };
}

let uploadRoot: string;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from('PHOTO-DE-FAMILLE'), crypto.randomBytes(500)]);

beforeEach(async () => {
  uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'at-rest-backfill-'));
  await fs.mkdir(path.join(uploadRoot, DIR), { recursive: true });
  await fs.writeFile(path.join(uploadRoot, DIR, 'photo_0f8fad5b-d9cb-469f-a165-70867728950e.png'), PNG);
  await fs.writeFile(path.join(uploadRoot, DIR, 'autre_1b9d4c3e-8a7b-4f5e-9d3c-2b1a5f0c2e7a.png'), PNG);
});
afterEach(async () => { await fs.rm(uploadRoot, { recursive: true, force: true }); });

describe('le rattrapage du scellement au repos', () => {
  it('à blanc, il compte et n’écrit rien, ni en base ni sur le disque', async () => {
    const { deps, writes } = world(uploadRoot);
    const before = (await fs.readdir(path.join(uploadRoot, DIR))).sort();
    const report = await backfillAtRestAttachments(deps, { dryRun: true, log: () => undefined });
    expect(report).toMatchObject({ conversations: 1, pieces: 1, toSeal: 1, filesToSeal: 1, sealed: 0 });
    expect(writes).toEqual([]);
    expect((await fs.readdir(path.join(uploadRoot, DIR))).sort()).toEqual(before);
  });

  it('avec --apply, seule la pièce de la conversation server activée est scellée', async () => {
    const { deps, attachments } = world(uploadRoot);
    const report = await backfillAtRestAttachments(deps, { dryRun: false, log: () => undefined });
    expect(report).toMatchObject({ sealed: 1, failed: 0 });
    const names = await fs.readdir(path.join(uploadRoot, DIR));
    const bytes = await Promise.all(names.map((name) => fs.readFile(path.join(uploadRoot, DIR, name))));
    expect(bytes.filter((b) => b.includes(Buffer.from('PHOTO-DE-FAMILLE'))).length).toBe(1);
    expect(attachments[0].filePath).toMatch(/\/[0-9a-f]{32}\.png$/);
    expect(attachments[1].filePath).toContain('autre_');
  });

  it('rejoué, il ne rescelle rien', async () => {
    const { deps } = world(uploadRoot);
    await backfillAtRestAttachments(deps, { dryRun: false, log: () => undefined });
    const again = await backfillAtRestAttachments(deps, { dryRun: false, log: () => undefined });
    expect(again).toMatchObject({ toSeal: 0, alreadySealed: 1, sealed: 0 });
  });

  it('ne journalise ni nom de fichier ni chemin', async () => {
    const { deps } = world(uploadRoot);
    const lines: string[] = [];
    await backfillAtRestAttachments(deps, { dryRun: false, log: (line) => lines.push(line) });
    expect(lines.join('\n')).not.toMatch(/photo|\.png|2026\//);
  });
});

describe('le balayage des pièces récentes (#26476)', () => {
  const HOUR = 60 * 60 * 1000;
  const NOW = new Date('2026-12-20T12:00:00Z');
  const SINCE = new Date(NOW.getTime() - 48 * HOUR);
  const idAt = (at: Date, tail: string) => `${Math.floor(at.getTime() / 1000).toString(16).padStart(8, '0')}${tail.padStart(16, '0')}`;
  const PHOTO = 'photo_0f8fad5b-d9cb-469f-a165-70867728950e.png';
  const deposited = (at: Date, sentAt: Date) => ({
    messages: [{ id: idAt(sentAt, 'b1'), conversationId: SERVER_CONV, createdAt: sentAt }],
    attachments: [piece(idAt(at, 'a1'), idAt(sentAt, 'b1'), PHOTO)],
  });

  it('sans pièce récente, son coût ne suit pas le nombre de conversations', async () => {
    const conversations = Array.from({ length: 300 }, (_, index) => ({ id: idAt(SINCE, `c${index}`), encryptionMode: 'server', encryptionEnabledAt: SINCE }));
    const { deps, reads } = world(uploadRoot, { conversations });

    const report = await backfillAtRestAttachments(deps, { dryRun: false, log: () => undefined, since: SINCE });

    expect(report).toMatchObject({ pieces: 0, sealed: 0 });
    expect(reads.length).toBeLessThan(5);
  });

  it.each([
    ['récente', NOW],
    ['déposée cinq jours avant l’envoi de son message', new Date(SINCE.getTime() - 120 * HOUR)],
  ])('une pièce en clair %s est scellée', async (_, depositedAt) => {
    const sentAt = depositedAt < SINCE ? SINCE : depositedAt;
    const { deps, attachments } = world(uploadRoot, deposited(depositedAt, sentAt));

    const report = await backfillAtRestAttachments(deps, { dryRun: false, log: () => undefined, since: SINCE });

    expect(report).toMatchObject({ pieces: 1, sealed: 1 });
    expect(attachments.at(-1)!.filePath).toMatch(/\/[0-9a-f]{32}\.png$/);
  });

  it('au-delà d’une page, aucune pièce n’est oubliée ni comptée deux fois, même celles d’un message à cheval', async () => {
    const messages = [90, 70, 540].map((count, index) => ({ count, id: idAt(NOW, `b${index}`), conversationId: SERVER_CONV, createdAt: NOW }));
    const attachments = messages.flatMap(({ id, count }, m) =>
      Array.from({ length: count }, (_, n) => ({ ...piece(idAt(NOW, `a${m}${n.toString(16).padStart(4, '0')}`), id, `chiffre_${m}_${n}.bin`), isEncrypted: true })));
    const { deps } = world(uploadRoot, { messages, attachments });

    const report = await backfillAtRestAttachments(deps, { dryRun: true, log: () => undefined, since: SINCE });

    expect(report).toMatchObject({ conversations: 1, pieces: 700, skipped: { 'end-to-end': 700 } });
  });

  it('un message d’avant la fenêtre garde sa pièce telle quelle : elle relève de la migration', async () => {
    const before = new Date(SINCE.getTime() - HOUR);
    const { deps, writes } = world(uploadRoot, deposited(before, before));

    const report = await backfillAtRestAttachments(deps, { dryRun: false, log: () => undefined, since: SINCE });

    expect(report).toMatchObject({ pieces: 0, sealed: 0 });
    expect(writes).toEqual([]);
  });

  it('une pièce hors d’une conversation chiffrée au repos, ou sans message, ne compte pas', async () => {
    const { deps, writes } = world(uploadRoot, {
      messages: [{ id: idAt(NOW, 'b2'), conversationId: PLAIN_CONV, createdAt: NOW }],
      attachments: [piece(idAt(NOW, 'a2'), idAt(NOW, 'b2'), PHOTO), { ...piece(idAt(NOW, 'a3'), 'x', PHOTO), messageId: null }],
    });

    expect(await backfillAtRestAttachments(deps, { dryRun: false, log: () => undefined, since: SINCE })).toMatchObject({ pieces: 0, sealed: 0 });
    expect(writes).toEqual([]);
  });
});
