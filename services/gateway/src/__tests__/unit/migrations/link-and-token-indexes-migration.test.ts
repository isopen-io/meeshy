/**
 * #26461 — les liens de partage et les jetons de parrainage se cherchent par un index, jamais dans toute la collection.
 *
 * Le témoin exécute le FICHIER mongosh lui-même dans un contexte isolé, contre une base simulée, puis confronte ses
 * index à ceux que `schema.prisma` déclare.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const ROOT = resolve(__dirname, '../../../../../../packages/shared/prisma');
const SCRIPT = readFileSync(resolve(ROOT, 'migrations/2026-12-26-link-and-token-indexes.mongodb.js'), 'utf8');
const SCHEMA = readFileSync(resolve(ROOT, 'schema.prisma'), 'utf8');

type Index = { readonly name: string; readonly key: Record<string, number>; readonly partialFilterExpression?: Record<string, unknown> };

const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  ConversationShareLink: ['conversationId, isActive', 'createdBy, createdAt'],
  AffiliateToken: ['createdBy'],
  AffiliateRelation: ['affiliateTokenId, referredUserId'],
};
const EMPTY = Object.fromEntries(Object.keys(EXPECTED).map((name) => [name, [] as readonly Index[]]));

const databaseOf = (seed: Readonly<Record<string, readonly Index[]>>) => {
  const indexes = new Map<string, readonly Index[]>(Object.entries(seed));
  return {
    indexes,
    db: {
      getCollectionNames: () => [...indexes.keys()],
      getCollection: (name: string) => ({
        getIndexes: () => [...(indexes.get(name) ?? [])],
        createIndex: (key: Record<string, number>, options: { readonly name: string }) => indexes.set(name, [...(indexes.get(name) ?? []), { key, ...options }]),
      }),
    },
  };
};

const run = (database: ReturnType<typeof databaseOf>, env: Record<string, string> = {}): readonly string[] => {
  const printed: string[] = [];
  vm.runInNewContext(SCRIPT, { db: database.db, process: { env }, print: (line: string) => printed.push(line), quit: (code: number) => printed.push(`quit ${code}`) });
  return printed;
};

const modelBlock = (model: string) => {
  const start = SCHEMA.indexOf(`model ${model} {`);
  return SCHEMA.slice(start, SCHEMA.indexOf('\n}', start));
};

describe('2026-12-26-link-and-token-indexes.mongodb.js', () => {
  it.each(Object.entries(EXPECTED))('%s : la migration pose ce que le schéma déclare, sous le nom que Prisma lui donne', (collection, keys) => {
    const database = databaseOf(EMPTY);
    run(database);

    const created = database.indexes.get(collection) ?? [];
    expect(created.map((index) => Object.keys(index.key).join(', '))).toEqual(keys);
    expect(created.map((index) => index.name)).toEqual(keys.map((key) => `${collection}_${key.split(', ').join('_')}_idx`));
    for (const key of keys) expect(modelBlock(collection)).toContain(`@@index([${key}])`);
  });

  it('se rejoue sans rien changer', () => {
    const database = databaseOf(EMPTY);
    run(database);
    const after = new Map(database.indexes);

    expect(run(database)).toContain('Créés (0) :');
    expect(database.indexes).toEqual(after);
  });

  it('DRY_RUN=1 n’écrit rien et annonce chaque index', () => {
    const database = databaseOf(EMPTY);
    const printed = run(database, { DRY_RUN: '1' });

    expect([...database.indexes.values()].flat()).toEqual([]);
    expect(printed[0]).toContain('SIMULATION');
    expect(printed).toContain(`Créés (${Object.values(EXPECTED).flat().length}) :`);
  });

  it('un index de même clé mais partiel est signalé (sortie 2), jamais remplacé', () => {
    const partial: Index = { name: 'partiel', key: { createdBy: 1 }, partialFilterExpression: { isActive: true } };
    const database = databaseOf({ ...EMPTY, AffiliateToken: [partial] });

    expect(run(database)).toContain('quit 2');
    expect(database.indexes.get('AffiliateToken')).toEqual([partial]);
  });
});
