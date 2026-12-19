/**
 * #20930 — **les salons d’une communauté se lisent par index** : `conversation.findMany({ where: { communityId } })`.
 *
 * Le témoin exécute le FICHIER mongosh lui-même (celui qui se joue sur le staging, puis en production après feu vert
 * et sauvegarde vérifiée), dans un contexte isolé, contre une base simulée ; et il lit `schema.prisma`, pour que le
 * schéma et la migration ne déclarent pas deux index différents.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const ROOT = resolve(__dirname, '../../../../../../packages/shared/prisma');
const SCRIPT = resolve(ROOT, 'migrations/2026-11-30-conversation-community-id-index.mongodb.js');
const SCHEMA = resolve(ROOT, 'schema.prisma');

type Index = {
  readonly name: string;
  readonly key: Record<string, number>;
  readonly unique?: boolean;
  readonly sparse?: boolean;
  readonly partialFilterExpression?: Record<string, unknown>;
};

const PRESENT: Readonly<Record<string, readonly Index[]>> = {
  Conversation: [
    { name: '_id_', key: { _id: 1 } },
    { name: 'Conversation_identifier_key', key: { identifier: 1 }, unique: true },
    { name: 'Conversation_isActive_lastMessageAt_idx', key: { isActive: 1, lastMessageAt: 1 } },
  ],
};

const fakeDatabase = (seed: Readonly<Record<string, readonly Index[]>>) => {
  const indexes = new Map<string, Index[]>(Object.entries(seed).map(([collection, list]) => [collection, [...list]]));
  const journal: string[] = [];
  const collectionOf = (name: string) => ({
    getIndexes: () => [...(indexes.get(name) ?? [])],
    dropIndex: (indexName: string) => {
      journal.push(`drop ${name}.${indexName}`);
      indexes.set(name, (indexes.get(name) ?? []).filter((index) => index.name !== indexName));
    },
    createIndex: (key: Record<string, number>, options: { name: string; unique?: boolean }) => {
      journal.push(`create ${name}.${options.name}`);
      indexes.set(name, [...(indexes.get(name) ?? []), { key, ...options }]);
    },
  });
  return { indexes, journal, db: { getCollectionNames: () => [...indexes.keys()], getCollection: collectionOf } };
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

const modelBlock = (model: string) => {
  const schema = readFileSync(SCHEMA, 'utf8');
  const start = schema.indexOf(`model ${model} {`);
  return schema.slice(start, schema.indexOf('\n}', start));
};

describe('2026-11-30-conversation-community-id-index.mongodb.js', () => {
  it('pose l’index (communityId) sous le nom que Prisma lui donne, et rien d’autre', () => {
    const database = fakeDatabase(PRESENT);

    const printed = run(database);

    expect(database.indexes.get('Conversation')).toContainEqual({ name: 'Conversation_communityId_idx', key: { communityId: 1 } });
    expect(database.journal).toEqual(['create Conversation.Conversation_communityId_idx']);
    expect(printed).not.toContain('quit 2');
  });

  it('un index de même clé posé à la main est reconnu par sa CLÉ et laissé en place', () => {
    const database = fakeDatabase({ Conversation: [...PRESENT.Conversation, { name: 'autre_nom', key: { communityId: 1 } }] });

    const printed = run(database);

    expect(database.journal).toEqual([]);
    expect(printed.join('\n')).toContain('Conversation.autre_nom');
  });

  it('un index de même clé mais PARTIEL ou ÉPARS est signalé (sortie 2), jamais remplacé', () => {
    const partial = { name: 'partiel', key: { communityId: 1 }, partialFilterExpression: { communityId: { $exists: true } } };
    const database = fakeDatabase({ Conversation: [...PRESENT.Conversation, partial] });

    const printed = run(database);

    expect(database.journal).toEqual([]);
    expect(database.indexes.get('Conversation')).toContainEqual(partial);
    expect(printed).toContain('quit 2');
  });

  it('se rejoue sans rien changer, et DRY_RUN=1 n’écrit rien', () => {
    const database = fakeDatabase(PRESENT);
    run(database);
    expect(run(database)).toContain('Créés (0) :');

    const dry = fakeDatabase(PRESENT);
    const printed = run(dry, { DRY_RUN: '1' });
    expect(dry.journal).toEqual([]);
    expect(printed[0]).toContain('SIMULATION');
  });

  it('schema.prisma déclare le même index que la migration pose', () => {
    expect(modelBlock('Conversation')).toMatch(/@@index\(\[communityId\], map: "Conversation_communityId_idx"\)/);
  });
});
