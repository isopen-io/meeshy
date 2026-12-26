/**
 * #26557 — **la migration pose les dix index que le schéma déclarait et que rien ne créait, et une base illisible n'est
 * pas un succès.** Le témoin exécute le FICHIER mongosh lui-même contre des index simulés, et confronte ses clés au schéma.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const PRISMA = resolve(__dirname, '../../../../../../packages/shared/prisma');
const SCRIPT = resolve(PRISMA, 'migrations/2026-12-26-forgotten-schema-indexes.mongodb.js');

type Index = { readonly name: string; readonly key: Record<string, number>; readonly unique?: boolean; readonly expireAfterSeconds?: number };

const ID_ONLY: readonly Index[] = [{ name: '_id_', key: { _id: 1 } }];

const fakeDatabase = (seed: Readonly<Record<string, readonly Index[]>>) => {
  const indexes = new Map<string, Index[]>(Object.entries(seed).map(([collection, list]) => [collection, [...list]]));
  const collectionOf = (name: string) => ({
    getIndexes: () => [...(indexes.get(name) ?? [])],
    createIndex: (key: Record<string, number>, options: { name: string }) => indexes.set(name, [...(indexes.get(name) ?? []), { key, ...options }]),
  });
  return { indexes, db: { getCollectionNames: () => [...indexes.keys()], getCollection: collectionOf } };
};

const run = (database: ReturnType<typeof fakeDatabase>, env: Record<string, string> = {}) => {
  const printed: string[] = [];
  const exits: number[] = [];
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), {
    db: database.db,
    process: { env },
    print: (line: string) => printed.push(line),
    quit: (code: number) => exits.push(code),
  });
  return { printed: printed.join('\n'), exits };
};

const created = (database: ReturnType<typeof fakeDatabase>) =>
  [...database.indexes.entries()].flatMap(([collection, list]) => list.filter((index) => index.name !== '_id_').map((index) => ({ collection, ...index })));

describe('2026-12-26-forgotten-schema-indexes.mongodb.js', () => {
  it('pose dix index de lecture, chacun déclaré au schéma, aucun unique ni à expiration', () => {
    const database = fakeDatabase({ Conversation: ID_ONLY });
    const schema = readFileSync(resolve(PRISMA, 'schema.prisma'), 'utf8');

    run(database);

    const posed = created(database);
    expect(posed).toHaveLength(10);
    for (const { collection, key, name, unique, expireAfterSeconds } of posed) {
      const model = schema.match(new RegExp(`^model ${collection} \\{\\n[\\s\\S]*?^\\}`, 'm'))?.[0] ?? '';
      expect(model).toContain(`@@index([${Object.keys(key).join(', ')}])`);
      expect(name).toBe(`${collection}_${Object.keys(key).join('_')}_idx`);
      expect([unique, expireAfterSeconds]).toEqual([undefined, undefined]);
    }
  });

  it("se rejoue sans rien changer, l'index étant reconnu à sa clé quel que soit son nom", () => {
    const database = fakeDatabase({ UserSticker: [...ID_ONLY, { name: 'pose_a_la_main', key: { filePath: 1 } }] });

    run(database);
    const { printed } = run(database);

    expect(database.indexes.get('UserSticker')).toHaveLength(2);
    expect(printed).toContain('Créés (0)');
    expect(printed).toContain('Déjà présents (10)');
  });

  it("en simulation (DRY_RUN=1), n'écrit rien et dit ce qu'elle créerait", () => {
    const database = fakeDatabase({ Report: ID_ONLY });

    const { printed } = run(database, { DRY_RUN: '1' });

    expect(created(database)).toEqual([]);
    expect(printed).toContain('SIMULATION');
    expect(printed).toContain('+ Report.Report_status_priority_createdAt_idx');
  });

  it('une base qui ne rend aucune collection sort en erreur et ne crée rien', () => {
    const database = fakeDatabase({});

    const { printed, exits } = run(database);

    expect(created(database)).toEqual([]);
    expect(exits).toEqual([2]);
    expect(printed).toContain('ILLISIBLE');
  });
});
