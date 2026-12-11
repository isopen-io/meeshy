/**
 * #23143 — **la migration des index de la bibliothèque de stickers par référence pose deux unicités
 * PARTIELLES sur `UserSticker` et les index de `UserStickerCitation`, se rejoue sans rien changer, n'écrit
 * rien à blanc, et un doublon la bloque sans rien réécrire.**
 *
 * Les lignes d'avant #23143 n'ont ni `publicId` ni `sourceKey` : la vérification des doublons doit ne juger
 * que les lignes que l'index couvrira, sans quoi toutes ces absences formeraient UN groupe « en double » et
 * la migration ne passerait jamais. Le témoin le prouve en évaluant pour de vrai le pipeline que le script
 * envoie, sur des lignes semées.
 *
 * Le témoin exécute le FICHIER mongosh lui-même (celui qui se joue sur le staging, puis en production après
 * feu vert), dans un contexte isolé : c'est le script qui est jugé, jamais une copie.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const SCRIPT = resolve(
  __dirname,
  '../../../../../../packages/shared/prisma/migrations/2026-12-11-user-sticker-library-identity.mongodb.js',
);

type Doc = Readonly<Record<string, unknown>>;
type Index = {
  readonly name: string;
  readonly key: Record<string, number>;
  readonly unique?: boolean;
  readonly partialFilterExpression?: Record<string, unknown>;
};
type Stage = Readonly<Record<string, unknown>>;

/** Les seules étapes que le script envoie : `$match` (`$exists` ou `$gt`), `$group` par champs, `$count`. */
function aggregate(docs: readonly Doc[], pipeline: readonly Stage[]): Doc[] {
  return pipeline.reduce<Doc[]>((rows, stage) => {
    const [operator, argument] = Object.entries(stage)[0]!;
    if (operator === '$match') {
      return rows.filter((row) =>
        Object.entries(argument as Record<string, Record<string, unknown>>).every(([field, condition]) => {
          if ('$exists' in condition) return condition.$exists === true && row[field] !== undefined;
          if ('$gt' in condition) return typeof row[field] === 'number' && (row[field] as number) > (condition.$gt as number);
          throw new Error(`filtre non pris en charge : ${JSON.stringify(condition)}`);
        }),
      );
    }
    if (operator === '$group') {
      const id = (argument as { _id: Record<string, string> })._id;
      const groups = new Map<string, number>();
      rows.forEach((row) => {
        const key = JSON.stringify(Object.values(id).map((path) => row[path.slice(1)] ?? null));
        groups.set(key, (groups.get(key) ?? 0) + 1);
      });
      return [...groups.entries()].map(([key, n]) => ({ _id: key, n }));
    }
    if (operator === '$count') return rows.length === 0 ? [] : [{ [argument as string]: rows.length }];
    throw new Error(`étape non prise en charge : ${operator}`);
  }, [...docs]);
}

const fakeDatabase = (seed: { readonly indexes: Readonly<Record<string, readonly Index[]>>; readonly docs?: Readonly<Record<string, readonly Doc[]>> }) => {
  const indexes = new Map<string, Index[]>(Object.entries(seed.indexes).map(([collection, list]) => [collection, [...list]]));
  const pipelines: Stage[][] = [];
  const collectionOf = (name: string) => ({
    getIndexes: () => [...(indexes.get(name) ?? [])],
    dropIndex: (indexName: string) => indexes.set(name, (indexes.get(name) ?? []).filter((index) => index.name !== indexName)),
    createIndex: (key: Record<string, number>, options: { name: string; unique?: boolean; partialFilterExpression?: Record<string, unknown> }) =>
      indexes.set(name, [...(indexes.get(name) ?? []), { key, ...options }]),
    aggregate: (pipeline: Stage[]) => {
      pipelines.push(pipeline);
      return { toArray: () => aggregate(seed.docs?.[name] ?? [], pipeline) };
    },
  });
  return { indexes, pipelines, db: { getCollectionNames: () => [...indexes.keys()], getCollection: collectionOf } };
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

const indexesOf = (database: ReturnType<typeof fakeDatabase>, collection: string) =>
  (database.indexes.get(collection) ?? []).map((index) => ({
    name: index.name,
    key: index.key,
    unique: index.unique === true,
    ...(index.partialFilterExpression ? { partial: index.partialFilterExpression } : {}),
  }));

const LIBRARY: readonly Index[] = [
  { name: '_id_', key: { _id: 1 } },
  { name: 'UserSticker_userId_contentHash_key', key: { userId: 1, contentHash: 1 }, unique: true },
  { name: 'UserSticker_userId_lastUsedAt_idx', key: { userId: 1, lastUsedAt: 1 } },
];

const ALICE = '65f0c0ffee0000000000a11c';
const BOB = '65f0c0ffee0000000000b0b0';

/** Quatre lignes d'avant #23143 — ni `publicId`, ni `sourceKey` —, et deux qui en portent. */
const LEGACY_AND_NEW: readonly Doc[] = [
  { userId: ALICE, contentHash: 'h1' },
  { userId: ALICE, contentHash: 'h2' },
  { userId: BOB, contentHash: 'h3', publicId: null },
  { userId: BOB, contentHash: 'h4' },
  { userId: ALICE, contentHash: 'h5', publicId: 'a'.repeat(32), sourceKey: 'genmoji:one' },
  { userId: BOB, contentHash: 'h6', publicId: 'b'.repeat(32), sourceKey: 'genmoji:one' },
];

describe('2026-12-11-user-sticker-library-identity.mongodb.js', () => {
  it('pose les deux unicités PARTIELLES de `UserSticker` sur des lignes d’avant #23143, sans toucher les index déjà là', () => {
    const database = fakeDatabase({ indexes: { UserSticker: LIBRARY }, docs: { UserSticker: LEGACY_AND_NEW } });

    const printed = run(database);

    expect(printed).not.toContain('quit 2');
    expect(indexesOf(database, 'UserSticker')).toEqual([
      { name: '_id_', key: { _id: 1 }, unique: false },
      { name: 'UserSticker_userId_contentHash_key', key: { userId: 1, contentHash: 1 }, unique: true },
      { name: 'UserSticker_userId_lastUsedAt_idx', key: { userId: 1, lastUsedAt: 1 }, unique: false },
      { name: 'UserSticker_publicId_key', key: { publicId: 1 }, unique: true, partial: { publicId: { $exists: true } } },
      {
        name: 'UserSticker_userId_sourceKey_key',
        key: { userId: 1, sourceKey: 1 },
        unique: true,
        partial: { sourceKey: { $exists: true } },
      },
    ]);
  });

  it('ne juge les doublons que parmi les lignes que l’index partiel couvrira', () => {
    const database = fakeDatabase({ indexes: { UserSticker: LIBRARY }, docs: { UserSticker: LEGACY_AND_NEW } });

    run(database);

    expect(database.pipelines[0]?.[0]).toEqual({ $match: { publicId: { $exists: true } } });
    expect(database.pipelines[1]?.[0]).toEqual({ $match: { sourceKey: { $exists: true } } });
  });

  it('crée les index de `UserStickerCitation`, collection neuve', () => {
    const database = fakeDatabase({ indexes: { UserSticker: LIBRARY } });

    run(database);

    expect(indexesOf(database, 'UserStickerCitation')).toEqual([
      { name: 'UserStickerCitation_stickerId_subject_key', key: { stickerId: 1, subject: 1 }, unique: true },
      { name: 'UserStickerCitation_subject_idx', key: { subject: 1 }, unique: false },
      { name: 'UserStickerCitation_conversationId_idx', key: { conversationId: 1 }, unique: false },
      { name: 'UserStickerCitation_postId_idx', key: { postId: 1 }, unique: false },
    ]);
  });

  it('remplace l’index NON unique de même clé qu’un `prisma db push` aurait posé', () => {
    const database = fakeDatabase({
      indexes: { UserSticker: [...LIBRARY, { name: 'UserSticker_publicId_idx', key: { publicId: 1 } }] },
    });

    const printed = run(database);

    const byKey = indexesOf(database, 'UserSticker').filter((index) => JSON.stringify(index.key) === JSON.stringify({ publicId: 1 }));
    expect(byKey).toEqual([
      { name: 'UserSticker_publicId_key', key: { publicId: 1 }, unique: true, partial: { publicId: { $exists: true } } },
    ]);
    expect(printed.some((line) => line.includes('remplace UserSticker_publicId_idx'))).toBe(true);
  });

  it('se rejoue sans rien changer', () => {
    const database = fakeDatabase({ indexes: { UserSticker: LIBRARY }, docs: { UserSticker: LEGACY_AND_NEW } });
    run(database);
    const after = JSON.stringify([...database.indexes.entries()]);

    const printed = run(database);

    expect(JSON.stringify([...database.indexes.entries()])).toBe(after);
    expect(printed).toContain('Créés (0) :');
    expect(printed).toContain('Déjà présents (6)');
  });

  it('DRY_RUN=1 n’écrit rien', () => {
    const database = fakeDatabase({ indexes: { UserSticker: LIBRARY }, docs: { UserSticker: LEGACY_AND_NEW } });

    const printed = run(database, { DRY_RUN: '1' });

    expect(indexesOf(database, 'UserSticker')).toHaveLength(LIBRARY.length);
    expect(database.indexes.get('UserStickerCitation')).toBeUndefined();
    expect(printed[0]).toContain('SIMULATION');
    expect(printed).toContain('Créés (6) :');
  });

  it('un identifiant opaque en double BLOQUE son index et se signale, sans rien réécrire ; les autres se posent', () => {
    const twice = 'c'.repeat(32);
    const database = fakeDatabase({
      indexes: { UserSticker: LIBRARY },
      docs: { UserSticker: [...LEGACY_AND_NEW, { userId: ALICE, contentHash: 'h7', publicId: twice }, { userId: BOB, contentHash: 'h8', publicId: twice }] },
    });

    const printed = run(database);

    expect(indexesOf(database, 'UserSticker').map((index) => index.name)).not.toContain('UserSticker_publicId_key');
    expect(indexesOf(database, 'UserSticker').map((index) => index.name)).toContain('UserSticker_userId_sourceKey_key');
    expect(printed).toContain('  ! UserSticker.UserSticker_publicId_key — 1 groupe(s) en doublon');
    expect(printed[printed.length - 1]).toBe('quit 2');
  });
});
