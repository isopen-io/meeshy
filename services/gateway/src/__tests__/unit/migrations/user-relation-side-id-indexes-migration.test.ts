/**
 * #20973 — **les liens d'un compte se lisent par index** : `$or` sur les deux côtés de la paire, page par `_id`, tri
 * sur `_id` (`liensStockesAuMoins`, la moitié « liens » de `formerEmittersOf`).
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
const SCRIPT = resolve(ROOT, 'migrations/2026-11-29-user-relation-side-id-indexes.mongodb.js');
const SCHEMA = resolve(ROOT, 'schema.prisma');

type Index = {
  readonly name: string;
  readonly key: Record<string, number>;
  readonly unique?: boolean;
  readonly sparse?: boolean;
  readonly partialFilterExpression?: Record<string, unknown>;
};

const PRESENT: Readonly<Record<string, readonly Index[]>> = {
  UserRelation: [
    { name: '_id_', key: { _id: 1 } },
    { name: 'UserRelation_userLowId_userHighId_key', key: { userLowId: 1, userHighId: 1 }, unique: true },
    { name: 'UserRelation_userHighId_idx', key: { userHighId: 1 } },
  ],
};
const BAS = { name: 'UserRelation_userLowId_id_idx', key: { userLowId: 1, _id: 1 } };
const HAUT = { name: 'UserRelation_userHighId_id_idx', key: { userHighId: 1, _id: 1 } };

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

describe('2026-11-29-user-relation-side-id-indexes.mongodb.js', () => {
  it('pose les index (userLowId, _id) et (userHighId, _id) sous les noms que Prisma leur donne, et rien d’autre', () => {
    const database = fakeDatabase(PRESENT);

    const printed = run(database);

    expect(database.indexes.get('UserRelation')).toEqual(expect.arrayContaining([BAS, HAUT]));
    expect(database.journal).toEqual(['create UserRelation.UserRelation_userLowId_id_idx', 'create UserRelation.UserRelation_userHighId_id_idx']);
    expect(printed).not.toContain('quit 2');
  });

  it('un index de même clé posé à la main est reconnu par sa CLÉ et laissé en place ; l’autre est posé', () => {
    const database = fakeDatabase({ UserRelation: [...PRESENT.UserRelation, { name: 'autre_nom', key: { userLowId: 1, _id: 1 } }] });

    const printed = run(database);

    expect(database.journal).toEqual(['create UserRelation.UserRelation_userHighId_id_idx']);
    expect(printed.join('\n')).toContain('UserRelation.autre_nom');
  });

  it('un index de même clé mais PARTIEL ou ÉPARS est signalé (sortie 2), jamais remplacé', () => {
    const partial = { name: 'partiel', key: { userHighId: 1, _id: 1 }, partialFilterExpression: { origin: 'x' } };
    const database = fakeDatabase({ UserRelation: [...PRESENT.UserRelation, partial] });

    const printed = run(database);

    expect(database.journal).toEqual(['create UserRelation.UserRelation_userLowId_id_idx']);
    expect(database.indexes.get('UserRelation')).toContainEqual(partial);
    expect(printed).toContain('quit 2');
  });

  it('une collection absente n’est pas créée : la migration le dit et n’écrit rien', () => {
    const database = fakeDatabase({});

    const printed = run(database);

    expect(database.journal).toEqual([]);
    expect(database.indexes.has('UserRelation')).toBe(false);
    expect(printed).toContain('Collection absente (2) :');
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

  it('schema.prisma déclare les mêmes index que la migration pose', () => {
    expect(modelBlock('UserRelation')).toMatch(/@@index\(\[userLowId, id\], map: "UserRelation_userLowId_id_idx"\)/);
    expect(modelBlock('UserRelation')).toMatch(/@@index\(\[userHighId, id\], map: "UserRelation_userHighId_id_idx"\)/);
  });
});
