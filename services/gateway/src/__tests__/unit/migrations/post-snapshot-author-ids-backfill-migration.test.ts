/**
 * #14279 — la migration rattrape `snapshotAuthorIds` sur les copies EXISTANTES
 * d'un contenu éphémère encore reliées à leur source (et à leur racine), ne
 * touche rien d'autre et se rejoue sans effet. Le témoin exécute le FICHIER
 * mongosh, dans un contexte isolé, contre une collection simulée. La date du
 * nom de fichier n'est pas fixée par le plan : le témoin le découvre par motif.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const MIGRATIONS = resolve(__dirname, '../../../../../../packages/shared/prisma/migrations');
const candidates = readdirSync(MIGRATIONS).filter((name) => /snapshot-author-ids.*\.mongodb\.js$/.test(name));
const SCRIPT = candidates.length === 1 ? resolve(MIGRATIONS, candidates[0]) : '';

type Doc = Record<string, unknown> & { _id: string };

const matches = (doc: Doc, filter: Record<string, unknown>): boolean =>
  Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return (cond as Record<string, unknown>[]).some((clause) => matches(doc, clause));
    if (key === '$and') return (cond as Record<string, unknown>[]).every((clause) => matches(doc, clause));
    const value = doc[key];
    if (cond === null) return value === null || value === undefined;
    if (typeof cond !== 'object') return value === cond;
    const op = cond as Record<string, unknown>;
    if ('$exists' in op) return (value !== undefined) === op.$exists;
    if ('$ne' in op) return value !== op.$ne && !(op.$ne === null && value === undefined);
    if ('$gt' in op) return String(value) > String(op.$gt);
    if ('$in' in op) return (op.$in as unknown[]).includes(value);
    return false;
  });

const fakeDatabase = (docs: Doc[]) => {
  const collection = {
    find: (filter: Record<string, unknown>) => {
      const rows = () => docs.filter((doc) => matches(doc, filter)).sort((a, b) => a._id.localeCompare(b._id));
      return {
        toArray: () => rows(),
        sort: () => ({ limit: (n: number) => ({ toArray: () => rows().slice(0, n) }) }),
      };
    },
    updateOne: (filter: Record<string, unknown>, update: { $set: Record<string, unknown> }) => {
      const doc = docs.find((row) => matches(row, filter));
      if (doc) Object.assign(doc, update.$set);
    },
    updateMany: (filter: Record<string, unknown>, update: { $set: Record<string, unknown> }) => {
      for (const doc of docs.filter((row) => matches(row, filter))) Object.assign(doc, update.$set);
    },
  };
  return { docs, db: { getCollection: () => collection } };
};

const run = (database: ReturnType<typeof fakeDatabase>, env: Record<string, string> = {}) => {
  const printed: string[] = [];
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), { db: database.db, process: { env }, print: (line: string) => printed.push(line) });
  return printed.join('\n');
};

/** S1 de O, S2 de R1 cite S1, C copie S2 ; plus une copie détachée et une déjà complète. */
const monde = (): Doc[] => [
  { _id: 's1', type: 'STATUS', authorId: 'origin', repostOfId: null, originalRepostOfId: null },
  { _id: 's2', type: 'STATUS', authorId: 'r1', repostOfId: 's1', originalRepostOfId: 's1', snapshotAuthorId: 'origin' },
  { _id: 'c1', type: 'POST', authorId: 'copieur', repostOfId: 's2', originalRepostOfId: 's1', snapshotAuthorId: 'origin' },
  { _id: 'd1', type: 'POST', authorId: 'copieur', repostOfId: null, originalRepostOfId: null, snapshotAuthorId: 'origin' },
  { _id: 'ok', type: 'POST', authorId: 'copieur', repostOfId: 's2', originalRepostOfId: 's1', snapshotAuthorId: 'origin', snapshotAuthorIds: ['r1', 'origin'] },
];

describe('migration snapshotAuthorIds (#14279)', () => {
  it('le fichier de migration existe', () => {
    expect(candidates).toHaveLength(1);
  });

  it('rattrape la liste de la copie de copie : auteur de S2 et racine, dédupliqués', () => {
    expect(candidates).toHaveLength(1);
    const database = fakeDatabase(monde());
    run(database);
    const list = database.docs.find((doc) => doc._id === 'c1')?.snapshotAuthorIds as string[] | undefined;
    expect(list).toEqual(expect.arrayContaining(['r1', 'origin']));
    expect(list?.length).toBe(2);
    expect(database.docs.find((doc) => doc._id === 'c1')?.snapshotAuthorId).toBe('origin');
  });

  it('une copie détachée, sans source reliée, retombe sur [scalaire]', () => {
    expect(candidates).toHaveLength(1);
    const database = fakeDatabase(monde());
    run(database);
    expect(database.docs.find((doc) => doc._id === 'd1')?.snapshotAuthorIds).toEqual(['origin']);
  });

  it('une ligne déjà complète reste intacte, sources comprises', () => {
    const database = fakeDatabase(monde());
    const before = JSON.stringify(database.docs.filter((doc) => doc._id === 'ok' || doc._id === 's1' || doc._id === 's2'));
    run(database);
    expect(JSON.stringify(database.docs.filter((doc) => doc._id === 'ok' || doc._id === 's1' || doc._id === 's2'))).toBe(before);
  });

  it('se rejoue sans rien changer', () => {
    expect(candidates).toHaveLength(1);
    const database = fakeDatabase(monde());
    run(database);
    const after = JSON.stringify(database.docs);
    run(database);
    expect(JSON.stringify(database.docs)).toBe(after);
  });

  it('en simulation (DRY_RUN=1), n’écrit rien', () => {
    expect(candidates).toHaveLength(1);
    const database = fakeDatabase(monde());
    const before = JSON.stringify(database.docs);
    const printed = run(database, { DRY_RUN: '1' });
    expect(JSON.stringify(database.docs)).toBe(before);
    expect(printed).toContain('SIMULATION');
  });
});
