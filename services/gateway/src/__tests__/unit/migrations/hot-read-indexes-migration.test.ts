/**
 * #26461 — les lectures les plus fréquentes suivent un index, jamais un tri de toute la collection.
 *
 * Le témoin exécute le FICHIER mongosh lui-même dans un contexte isolé, contre une base simulée, puis confronte
 * ses index à ceux que `schema.prisma` déclare.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const ROOT = resolve(__dirname, '../../../../../../packages/shared/prisma');
const SCRIPT = resolve(ROOT, 'migrations/2026-12-26-hot-read-indexes.mongodb.js');
const SCHEMA = readFileSync(resolve(ROOT, 'schema.prisma'), 'utf8');

type Index = { readonly name: string; readonly key: Record<string, number>; readonly sparse?: boolean; readonly partialFilterExpression?: Record<string, unknown> };
type Seed = Readonly<Record<string, readonly Index[]>>;

const OLD_MESSAGE: Index = { name: 'Message_conversationId_deletedAt_createdAt_idx', key: { conversationId: 1, deletedAt: 1, createdAt: 1 } };
const OLD_POST: Index = { name: 'Post_type_createdAt_idx', key: { type: 1, createdAt: 1 } };
const EXISTING: Seed = { Message: [OLD_MESSAGE], Post: [OLD_POST], PostComment: [], TrackingLink: [], TrackingLinkClick: [], AffiliateRelation: [], MessageStatusEntry: [], PostReaction: [], PostMedia: [], Notification: [] };

const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  Message: ['conversationId, deletedAt, createdAt, id'],
  Post: ['type, createdAt, id'],
  PostComment: ['postId, likeCount'],
  TrackingLink: ['conversationId, originalUrl', 'createdBy, originalUrl'],
  TrackingLinkClick: ['trackingLinkId, clickedAt'],
  AffiliateRelation: ['affiliateUserId, createdAt'],
  MessageStatusEntry: ['conversationId, participantId, exactReadAt'],
  PostReaction: ['postId, createdAt'],
  PostMedia: ['filePath'],
};

/** Un chemin de `Json` ne se déclare pas dans Prisma : ces index-là vivent dans la migration seule, et creux. */
const JSON_PATHS = ['context.commentId', 'metadata.commentId'];

const fakeDatabase = (seed: Seed) => {
  const indexes = new Map<string, Index[]>(Object.entries(seed).map(([name, list]) => [name, [...list]]));
  const journal: string[] = [];
  const getCollection = (name: string) => ({
    getIndexes: () => [...(indexes.get(name) ?? [])],
    createIndex: (key: Record<string, number>, options: { name: string; sparse?: boolean }) => {
      journal.push(`create ${options.name}`);
      indexes.set(name, [...(indexes.get(name) ?? []), { key, ...options }]);
    },
    dropIndex: (indexName: string) => {
      journal.push(`drop ${indexName}`);
      indexes.set(name, (indexes.get(name) ?? []).filter((index) => index.name !== indexName));
    },
  });
  return { indexes, journal, db: { getCollectionNames: () => [...indexes.keys()], getCollection } };
};

const run = (database: ReturnType<typeof fakeDatabase>, env: Record<string, string> = {}) => {
  const printed: string[] = [];
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), {
    db: database.db,
    process: { env },
    print: (line: string) => printed.push(line),
    quit: (code: number) => printed.push(`quit ${code}`),
  });
  return printed;
};

const createdKeys = (database: ReturnType<typeof fakeDatabase>, collection: string) =>
  (database.indexes.get(collection) ?? [])
    .filter((index) => index !== OLD_MESSAGE && index !== OLD_POST)
    .map((index) => Object.keys(index.key).join(', ').replace('_id', 'id'));

const modelBlock = (model: string) => {
  const start = SCHEMA.indexOf(`model ${model} {`);
  return SCHEMA.slice(start, SCHEMA.indexOf('\n}', start));
};

describe('2026-12-26-hot-read-indexes.mongodb.js', () => {
  it.each(Object.entries(EXPECTED))('%s : la migration pose ce que le schéma déclare', (collection, keys) => {
    const database = fakeDatabase(EXISTING);
    run(database);

    expect(createdKeys(database, collection)).toEqual(keys);
    for (const key of keys) expect(modelBlock(collection)).toContain(`@@index([${key}]`);
  });

  it('Notification : un message par un index déclaré, un commentaire par un index creux, reconnus au second passage', () => {
    const database = fakeDatabase(EXISTING);
    run(database);

    expect(createdKeys(database, 'Notification')).toEqual(['messageId', ...JSON_PATHS]);
    expect(modelBlock('Notification')).toContain('@@index([messageId]');
    expect((database.indexes.get('Notification') ?? []).filter((index) => index.sparse === true).flatMap((index) => Object.keys(index.key))).toEqual(JSON_PATHS);
    expect(run(database)).not.toContain('quit 2');
  });

  it('garde les anciens index au premier passage, et se rejoue sans rien changer', () => {
    const database = fakeDatabase(EXISTING);
    run(database);
    const after = [...database.journal];

    expect(after.filter((line) => line.startsWith('drop'))).toEqual([]);
    expect(run(database)).toContain('Créés (0) :');
    expect(database.journal).toEqual(after);
  });

  it('ne retire un ancien index que sur demande, et seulement si son remplaçant existe déjà', () => {
    const neuve = fakeDatabase(EXISTING);
    run(neuve, { DROP_REDUNDANT: '1' });
    expect(neuve.journal.filter((line) => line.startsWith('drop'))).toEqual([]);

    run(neuve, { DROP_REDUNDANT: '1' });
    expect(neuve.journal.filter((line) => line.startsWith('drop'))).toEqual([`drop ${OLD_MESSAGE.name}`, `drop ${OLD_POST.name}`]);
  });

  it('DRY_RUN=1 n’écrit rien et annonce chaque index', () => {
    const database = fakeDatabase(EXISTING);
    const printed = run(database, { DRY_RUN: '1' });

    expect(database.journal).toEqual([]);
    expect(printed[0]).toContain('SIMULATION');
    expect(printed).toContain('Créés (13) :');
  });

  it('un index de même clé mais partiel est signalé (sortie 2), jamais remplacé', () => {
    const partial: Index = { name: 'partiel', key: { trackingLinkId: 1, clickedAt: 1 }, partialFilterExpression: { ipAddress: { $exists: true } } };
    const database = fakeDatabase({ ...EXISTING, TrackingLinkClick: [partial] });
    const printed = run(database);

    expect(database.indexes.get('TrackingLinkClick')).toEqual([partial]);
    expect(printed).toContain('quit 2');
  });
});
