/**
 * #26474 — la migration des index de mentions et de réactions : le FICHIER mongosh, exécuté contre une base simulée.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const ROOT = resolve(__dirname, '../../../../../../packages/shared/prisma');
const SCRIPT = readFileSync(resolve(ROOT, 'migrations/2026-12-26-mention-and-reaction-indexes.mongodb.js'), 'utf8');
const SCHEMA = readFileSync(resolve(ROOT, 'schema.prisma'), 'utf8');

type Index = { readonly name: string; readonly key: Record<string, number>; readonly unique?: boolean; readonly sparse?: boolean; readonly collation?: { readonly locale: string; readonly strength: number } };
const UNIQUE_USERNAME: Index = { name: 'User_username_key', key: { username: 1 }, unique: true };

const fakeDatabase = (seed: Readonly<Record<string, readonly Index[]>> = { User: [UNIQUE_USERNAME], Reaction: [] }) => {
  const indexes = new Map<string, readonly Index[]>(Object.entries(seed));
  const getCollection = (name: string) => ({
    getIndexes: () => indexes.get(name) ?? [],
    createIndex: (key: Record<string, number>, options: Omit<Index, 'key'>) => {
      indexes.set(name, [...(indexes.get(name) ?? []), { key, ...options }]);
    },
  });
  return { indexes, db: { getCollectionNames: () => [...indexes.keys()], getCollection } };
};

const run = (database: ReturnType<typeof fakeDatabase>, env: Record<string, string> = {}) => {
  const printed: string[] = [];
  vm.runInNewContext(SCRIPT, {
    db: database.db, process: { env },
    print: (line: string) => printed.push(line),
    quit: (code: number) => printed.push(`quit ${code}`),
  });
  return printed;
};

describe('2026-12-26-mention-and-reaction-indexes.mongodb.js', () => {
  it('pose l’index des pseudos à côté de l’unique, et celui des réactions que le schéma déclare', () => {
    const database = fakeDatabase();
    run(database);

    expect(database.indexes.get('User')).toEqual([UNIQUE_USERNAME, { name: 'User_username_ci', key: { username: 1 }, collation: { locale: 'en', strength: 2 } }]);
    expect(database.indexes.get('Reaction')).toEqual([{ name: 'Reaction_updatedAt_id_idx', key: { updatedAt: 1, _id: 1 } }]);
    const reaction = SCHEMA.slice(SCHEMA.indexOf('model Reaction {'));
    expect(reaction.slice(0, reaction.indexOf('\n}'))).toContain('@@index([updatedAt, id], map: "Reaction_updatedAt_id_idx")');
  });

  it('se rejoue sans rien changer, et ne fait que dire sous DRY_RUN=1', () => {
    const database = fakeDatabase();
    expect(run(database, { DRY_RUN: '1' })).toContain('Créés (2) :');
    expect(database.indexes.get('Reaction')).toEqual([]);

    run(database);
    expect(run(database)).toContain('Créés (0) :');
  });

  it('un index équivalent mais épars est signalé (sortie 2), jamais remplacé', () => {
    const sparse: Index = { name: 'epars', key: { updatedAt: 1, _id: 1 }, sparse: true };
    const database = fakeDatabase({ User: [UNIQUE_USERNAME], Reaction: [sparse] });

    expect(run(database)).toContain('quit 2');
    expect(database.indexes.get('Reaction')).toEqual([sparse]);
  });
});
