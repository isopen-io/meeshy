/**
 * #23143 — **les versions publiées des packs de tiers sont uniques par `(slug, rev)` et par proposition,
 * dans la base et pas seulement dans le schéma.** La migration pose les deux index uniques de
 * `StickerPackRevision`, relève les doublons AVANT d'écrire, se rejoue sans rien changer et n'écrit rien à
 * blanc.
 *
 * Le témoin exécute le FICHIER mongosh lui-même (celui qui se joue sur le staging, puis en production après
 * feu vert et sauvegarde vérifiée), dans un contexte isolé, contre des index simulés : c'est le script qui
 * est jugé, jamais une copie.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const SCRIPT = resolve(
  __dirname,
  '../../../../../../packages/shared/prisma/migrations/2026-12-11-sticker-pack-revision-indexes.mongodb.js',
);

type Index = { readonly name: string; readonly key: Record<string, number>; readonly unique?: boolean };

const fakeDatabase = (seed: Readonly<Record<string, readonly Index[]>>, duplicateGroups = 0) => {
  const indexes = new Map<string, Index[]>(Object.entries(seed).map(([collection, list]) => [collection, [...list]]));
  const collectionOf = (name: string) => ({
    getIndexes: () => [...(indexes.get(name) ?? [])],
    dropIndex: (indexName: string) => indexes.set(name, (indexes.get(name) ?? []).filter((index) => index.name !== indexName)),
    createIndex: (key: Record<string, number>, options: { name: string; unique?: boolean }) =>
      indexes.set(name, [...(indexes.get(name) ?? []), { key, ...options }]),
    aggregate: () => ({ toArray: () => (duplicateGroups > 0 ? [{ groups: duplicateGroups }] : []) }),
  });
  return { indexes, db: { getCollectionNames: () => [...indexes.keys()], getCollection: collectionOf } };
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

const shapeOf = (database: ReturnType<typeof fakeDatabase>) =>
  (database.indexes.get('StickerPackRevision') ?? []).filter((index) => index.name !== '_id_').map((index) => ({ key: index.key, unique: index.unique === true }));

const ID: readonly Index[] = [{ name: '_id_', key: { _id: 1 } }];

describe('2026-12-11-sticker-pack-revision-indexes.mongodb.js', () => {
  it('pose les deux index uniques, collection neuve comprise', () => {
    const database = fakeDatabase({});
    const printed = run(database);
    expect(shapeOf(database)).toEqual([
      { key: { slug: 1, rev: 1 }, unique: true },
      { key: { packId: 1 }, unique: true },
    ]);
    expect(printed).not.toContain('quit 2');
  });

  it('se rejoue sans rien changer', () => {
    const database = fakeDatabase({ StickerPackRevision: ID });
    run(database);
    const after = JSON.stringify([...database.indexes.entries()]);
    const printed = run(database);
    expect(JSON.stringify([...database.indexes.entries()])).toBe(after);
    expect(printed).toContain('Créés (0) :');
  });

  it('remplace l’index NON unique d’un ancien `db push`', () => {
    const database = fakeDatabase({ StickerPackRevision: [...ID, { name: 'slug_1_rev_1', key: { slug: 1, rev: 1 } }] });
    run(database);
    expect(shapeOf(database)).toEqual([
      { key: { slug: 1, rev: 1 }, unique: true },
      { key: { packId: 1 }, unique: true },
    ]);
  });

  it('DRY_RUN=1 n’écrit rien', () => {
    const database = fakeDatabase({ StickerPackRevision: ID });
    const printed = run(database, { DRY_RUN: '1' });
    expect(shapeOf(database)).toEqual([]);
    expect(printed[0]).toContain('SIMULATION');
  });

  it('relève les doublons, ne pose pas l’index qu’ils bloquent, et sort en code 2', () => {
    const database = fakeDatabase({ StickerPackRevision: ID }, 1);
    const printed = run(database);
    expect(shapeOf(database)).toEqual([]);
    expect(printed).toContain('quit 2');
  });
});
