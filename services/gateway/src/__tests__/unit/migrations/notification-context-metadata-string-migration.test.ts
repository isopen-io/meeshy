/**
 * #14270 — **les `Notification.context` / `metadata` rangés en CHAÎNE JSON sont comptés et convertis.**
 *
 * Audit de #14254 : une ligne dont `context` ou `metadata` est une chaîne échappe aux filtres bruts
 * (`context.postId`, `metadata.repostId`…) du retrait, avant comme après les index. Le témoin exécute
 * le FICHIER mongosh lui-même, contre des collections simulées : c'est le script qui est jugé, jamais
 * une copie. Par défaut il ne compte rien d'autre qu'en lecture ; `APPLY=1` convertit, `DRY_RUN=1`
 * l'emporte. Modèle : `post-reactions-unset-migration.test.ts` (#7423).
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const SCRIPT = resolve(
  __dirname,
  '../../../../../../packages/shared/prisma/migrations/2026-12-30-notification-context-metadata-string-to-json.mongodb.js',
);

type Doc = Record<string, unknown>;
type Filter = Record<string, unknown>;
type Write = { readonly collection: string; readonly filter: Filter; readonly update: Record<string, unknown> };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const deepEqual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const getPath = (doc: Doc, key: string): { present: boolean; value: unknown } => {
  let current: unknown = doc;
  for (const part of key.split('.')) {
    if (Array.isArray(current)) {
      const index = Number(part);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return { present: false, value: undefined };
      current = current[index];
    } else if (isPlainObject(current)) {
      if (!(part in current)) return { present: false, value: undefined };
      current = current[part];
    } else {
      return { present: false, value: undefined };
    }
  }
  return { present: true, value: current };
};

const setPath = (doc: Doc, key: string, value: unknown): void => {
  const parts = key.split('.');
  let current: Doc = doc;
  for (const part of parts.slice(0, -1)) {
    if (!isPlainObject(current[part])) current[part] = {};
    current = current[part] as Doc;
  }
  current[parts[parts.length - 1]] = value;
};

const deletePath = (doc: Doc, key: string): void => {
  const parts = key.split('.');
  let current: unknown = doc;
  for (const part of parts.slice(0, -1)) {
    if (!isPlainObject(current)) return;
    current = current[part];
  }
  if (isPlainObject(current)) delete current[parts[parts.length - 1]];
};

const compareValues = (a: unknown, b: unknown): number => {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  const left = String(a);
  const right = String(b);
  return left < right ? -1 : left > right ? 1 : 0;
};

const typeMatches = (value: unknown, present: boolean, type: unknown): boolean => {
  if (!present) return false;
  if (type === 'string' || type === 2 || type === '2') return typeof value === 'string';
  if (type === 'object' || type === 3 || type === '3') return isPlainObject(value);
  if (type === 'array' || type === 4 || type === '4') return Array.isArray(value);
  if (type === 'null' || type === 10 || type === '10') return value === null;
  if (type === 'bool' || type === 'boolean' || type === 16 || type === '16') return typeof value === 'boolean';
  if (type === 'number' || type === 'double' || type === 'int' || type === 'long' || type === 'decimal' || type === 1 || type === 18) {
    return typeof value === 'number';
  }
  if (type === 'date' || type === 9 || type === '9') return value instanceof Date;
  throw new Error(`$type non simulé : ${String(type)}`);
};

const matches = (doc: Doc, filter: Filter): boolean =>
  Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return Array.isArray(condition) && condition.some((sub) => matches(doc, sub as Filter));
    if (key === '$and') return Array.isArray(condition) && condition.every((sub) => matches(doc, sub as Filter));
    if (key === '$nor') return Array.isArray(condition) && !condition.some((sub) => matches(doc, sub as Filter));
    const { present, value } = getPath(doc, key);
    if (isPlainObject(condition)) {
      return Object.entries(condition).every(([op, arg]) => {
        switch (op) {
          case '$type':
            return (Array.isArray(arg) ? arg : [arg]).some((type) => typeMatches(value, present, type));
          case '$exists':
            return present === Boolean(arg);
          case '$gt':
            return present && compareValues(value, arg) > 0;
          case '$gte':
            return present && compareValues(value, arg) >= 0;
          case '$lt':
            return present && compareValues(value, arg) < 0;
          case '$lte':
            return present && compareValues(value, arg) <= 0;
          case '$in':
            return Array.isArray(arg) && arg.some((candidate) => deepEqual(value, candidate));
          case '$nin':
            return !present || !Array.isArray(arg) || !arg.some((candidate) => deepEqual(value, candidate));
          case '$ne':
            return !present || !deepEqual(value, arg);
          case '$eq':
            return present && deepEqual(value, arg);
          default:
            throw new Error(`opérateur non simulé : ${op}`);
        }
      });
    }
    return present && deepEqual(value, condition);
  });

const applyUpdate = (doc: Doc, update: Record<string, unknown>): void => {
  for (const [op, fields] of Object.entries(update)) {
    if (!isPlainObject(fields)) throw new Error(`mise à jour non simulée : ${op}`);
    if (op === '$set') Object.entries(fields).forEach(([field, value]) => setPath(doc, field, structuredClone(value)));
    else if (op === '$unset') Object.keys(fields).forEach((field) => deletePath(doc, field));
    else throw new Error(`mise à jour non simulée : ${op}`);
  }
};

type FakeOptions = { readonly unreadable?: boolean; readonly writable?: boolean };

const fakeDatabase = (seed: Readonly<Record<string, readonly Doc[]>>, options: FakeOptions = {}) => {
  const data: Record<string, Doc[]> = Object.fromEntries(
    Object.entries(seed).map(([name, docs]) => [name, docs.map((doc) => structuredClone(doc))]),
  );
  const writes: Write[] = [];

  const cursorFor = (rows: Doc[]) => ({
    sort: (spec: Record<string, number>) =>
      cursorFor(
        [...rows].sort((a, b) => {
          for (const [key, direction] of Object.entries(spec)) {
            const compared = compareValues(getPath(a, key).value, getPath(b, key).value);
            if (compared !== 0) return direction < 0 ? -compared : compared;
          }
          return 0;
        }),
      ),
    limit: (n: number) => cursorFor(rows.slice(0, n)),
    skip: (n: number) => cursorFor(rows.slice(n)),
    toArray: () => rows.map((row) => structuredClone(row)),
    forEach: (fn: (doc: Doc) => void) => rows.map((row) => structuredClone(row)).forEach(fn),
    count: () => rows.length,
  });

  const collection = (name: string) => {
    const docs = data[name];
    if (!docs) throw new Error(`collection inattendue : ${name}`);
    const refuseRead = (): void => {
      if (options.unreadable) throw new Error('accès refusé : lecture');
    };
    const refuseWrite = (): void => {
      if (options.writable === false) throw new Error('accès refusé : écriture');
    };
    return {
      find: (filter: Filter = {}) => {
        refuseRead();
        const found = docs
          .filter((doc) => matches(doc, filter))
          .sort((a, b) => compareValues(getPath(a, '_id').value, getPath(b, '_id').value));
        return cursorFor(found);
      },
      countDocuments: (filter: Filter = {}) => {
        refuseRead();
        return docs.filter((doc) => matches(doc, filter)).length;
      },
      updateOne: (filter: Filter, update: Record<string, unknown>) => {
        refuseWrite();
        writes.push({ collection: name, filter: structuredClone(filter), update: structuredClone(update) });
        const doc = docs.find((candidate) => matches(candidate, filter));
        if (!doc) return { matchedCount: 0, modifiedCount: 0 };
        applyUpdate(doc, update);
        return { matchedCount: 1, modifiedCount: 1 };
      },
      updateMany: (filter: Filter, update: Record<string, unknown>) => {
        refuseWrite();
        writes.push({ collection: name, filter: structuredClone(filter), update: structuredClone(update) });
        const hit = docs.filter((candidate) => matches(candidate, filter));
        hit.forEach((doc) => applyUpdate(doc, update));
        return { matchedCount: hit.length, modifiedCount: hit.length };
      },
    };
  };

  const db = {
    getCollection: collection,
    getCollectionNames: () => Object.keys(data),
    Notification: collection('Notification'),
    getSiblingDB: () => db,
  };
  return { db, data, writes };
};

const run = (database: ReturnType<typeof fakeDatabase>, env: Record<string, string> = {}) => {
  const printed: string[] = [];
  const exits: number[] = [];
  vm.runInContext(
    readFileSync(SCRIPT, 'utf8'),
    vm.createContext({
      db: database.db,
      print: (line: unknown) => printed.push(String(line)),
      quit: (code: number) => exits.push(code),
      process: { env },
    }),
    { filename: SCRIPT },
  );
  return { printed, exits, text: printed.join('\n') };
};

const hex = (n: number): string => n.toString(16).padStart(24, '0');

const setKeysOf = (writes: readonly Write[]): string[] =>
  [...new Set(writes.flatMap((write) => Object.keys((write.update.$set as Record<string, unknown> | undefined) ?? {})))].sort();

describe('#14270 — Notification.context / metadata rangés en chaîne', () => {
  it('convertit une chaîne JSON d’objet en context, metadata intacte, sans citer le contenu', () => {
    const database = fakeDatabase({
      Notification: [
        { _id: hex(1), type: 'post', context: '{"postId":"post-14270-secret"}', metadata: { action: 'like' } },
      ],
    });

    const { exits, text } = run(database, { APPLY: '1' });

    expect(database.data.Notification).toEqual([
      { _id: hex(1), type: 'post', context: { postId: 'post-14270-secret' }, metadata: { action: 'like' } },
    ]);
    expect(setKeysOf(database.writes)).toEqual(['context']);
    expect(exits).toEqual([]);
    expect(text).not.toContain('post-14270-secret');
  });

  it('convertit une chaîne JSON d’objet en metadata, context intacte', () => {
    const database = fakeDatabase({
      Notification: [
        { _id: hex(1), type: 'repost', context: { postId: 'p-1' }, metadata: '{"repostId":"post-14270-secret-metadata"}' },
      ],
    });

    const { exits, text } = run(database, { APPLY: '1' });

    expect(database.data.Notification).toEqual([
      { _id: hex(1), type: 'repost', context: { postId: 'p-1' }, metadata: { repostId: 'post-14270-secret-metadata' } },
    ]);
    expect(setKeysOf(database.writes)).toEqual(['metadata']);
    expect(exits).toEqual([]);
    expect(text).not.toContain('post-14270-secret-metadata');
  });

  it('convertit les deux champs d’une même ligne, indépendamment', () => {
    const database = fakeDatabase({
      Notification: [
        { _id: hex(1), type: 'post', context: '{"postId":"p-1"}', metadata: '{"repostId":"p-2","originalPostId":"p-1"}' },
      ],
    });

    const { exits } = run(database, { APPLY: '1' });

    expect(database.data.Notification).toEqual([
      { _id: hex(1), type: 'post', context: { postId: 'p-1' }, metadata: { repostId: 'p-2', originalPostId: 'p-1' } },
    ]);
    expect(setKeysOf(database.writes)).toEqual(['context', 'metadata']);
    expect(exits).toEqual([]);
  });

  it('laisse sous-document, null et absent inchangés, sans réécriture', () => {
    const seed = {
      Notification: [
        { _id: hex(1), context: { postId: 'p-1' }, metadata: { repostId: 'p-2' } },
        { _id: hex(2), context: null, metadata: null },
        { _id: hex(3), type: 'appel' },
      ],
    };
    const database = fakeDatabase(seed);

    const { exits } = run(database, { APPLY: '1' });

    expect(database.data).toEqual(seed);
    expect(database.writes).toEqual([]);
    expect(exits).toEqual([]);
  });

  it('remplace une chaîne vide ou blanche par {}', () => {
    const database = fakeDatabase({
      Notification: [
        { _id: hex(1), context: '', metadata: { action: 'like' } },
        { _id: hex(2), context: { postId: 'p-1' }, metadata: '   \n\t ' },
      ],
    });

    const { exits } = run(database, { APPLY: '1' });

    expect(database.data.Notification).toEqual([
      { _id: hex(1), context: {}, metadata: { action: 'like' } },
      { _id: hex(2), context: { postId: 'p-1' }, metadata: {} },
    ]);
    expect(exits).toEqual([]);
  });

  it('conserve un JSON invalide, le compte à part et sort en 1', () => {
    const database = fakeDatabase({
      Notification: [{ _id: hex(1), context: '{pas du json', metadata: { action: 'like' } }],
    });

    const { exits, text } = run(database, { APPLY: '1' });

    expect(database.data.Notification).toEqual([
      { _id: hex(1), context: '{pas du json', metadata: { action: 'like' } },
    ]);
    expect(database.writes).toEqual([]);
    expect(exits).toEqual([1]);
    expect(text).toMatch(/invalide/i);
  });

  it('conserve un JSON non-objet (tableau, scalaire, null JSON) et sort en 1', () => {
    const database = fakeDatabase({
      Notification: [
        { _id: hex(1), context: '[1,2]', metadata: { action: 'like' } },
        { _id: hex(2), context: { postId: 'p-1' }, metadata: '42' },
        { _id: hex(3), context: 'null', metadata: { action: 'like' } },
      ],
    });

    const { exits, text } = run(database, { APPLY: '1' });

    expect(database.data.Notification).toEqual([
      { _id: hex(1), context: '[1,2]', metadata: { action: 'like' } },
      { _id: hex(2), context: { postId: 'p-1' }, metadata: '42' },
      { _id: hex(3), context: 'null', metadata: { action: 'like' } },
    ]);
    expect(database.writes).toEqual([]);
    expect(exits).toEqual([1]);
    expect(text).toMatch(/non-objet|non objet|scalaire|tableau/i);
  });

  it('un champ invalide n’empêche pas la conversion de l’autre champ de la même ligne', () => {
    const database = fakeDatabase({
      Notification: [{ _id: hex(1), context: '{cassé', metadata: '{"repostId":"p-2"}' }],
    });

    const { exits } = run(database, { APPLY: '1' });

    expect(database.data.Notification).toEqual([
      { _id: hex(1), context: '{cassé', metadata: { repostId: 'p-2' } },
    ]);
    expect(setKeysOf(database.writes)).toEqual(['metadata']);
    expect(exits).toEqual([1]);
  });

  it('à blanc par défaut : compte context et metadata séparément, sans écrire ni citer le contenu', () => {
    const database = fakeDatabase({
      Notification: [
        { _id: hex(1), context: '{"postId":"post-14270-secret"}', metadata: { action: 'like' } },
        { _id: hex(2), context: '{"postId":"p-2"}', metadata: { action: 'like' } },
        { _id: hex(3), context: { postId: 'p-3' }, metadata: '{"repostId":"p-3"}' },
      ],
    });

    const { exits, text } = run(database);

    expect(database.writes).toEqual([]);
    expect(database.data.Notification[0].context).toBe('{"postId":"post-14270-secret"}');
    expect(exits).toEqual([]);
    expect(text).toContain('context');
    expect(text).toContain('metadata');
    expect(text).not.toContain('post-14270-secret');
  });

  it('DRY_RUN=1 l’emporte sur APPLY=1 : compte sans écrire', () => {
    const database = fakeDatabase({
      Notification: [{ _id: hex(1), context: '{"postId":"p-1"}', metadata: '{"repostId":"p-1"}' }],
    });

    const { exits } = run(database, { APPLY: '1', DRY_RUN: '1' });

    expect(database.writes).toEqual([]);
    expect(database.data.Notification).toEqual([
      { _id: hex(1), context: '{"postId":"p-1"}', metadata: '{"repostId":"p-1"}' },
    ]);
    expect(exits).toEqual([]);
  });

  it('se rejoue sans réécrire les lignes déjà converties', () => {
    const database = fakeDatabase({
      Notification: [{ _id: hex(1), context: '{"postId":"p-1"}', metadata: { action: 'like' } }],
    });
    run(database, { APPLY: '1' });
    expect(database.writes.length).toBeGreaterThan(0);
    const afterFirst = structuredClone(database.data.Notification);
    database.writes.length = 0;

    const { exits } = run(database, { APPLY: '1' });

    expect(database.writes).toEqual([]);
    expect(database.data.Notification).toEqual(afterFirst);
    expect(exits).toEqual([]);
  });

  it('au second passage, ne réécrit que la chaîne valide arrivée entre-temps et laisse l’invalide', () => {
    const database = fakeDatabase({
      Notification: [
        { _id: hex(1), context: '{"postId":"p-1"}', metadata: { action: 'like' } },
        { _id: hex(2), context: '{cassé', metadata: { action: 'like' } },
      ],
    });
    expect(run(database, { APPLY: '1' }).exits).toEqual([1]);
    database.data.Notification.push({ _id: hex(3), context: '{"postId":"p-new"}', metadata: { action: 'like' } });
    database.writes.length = 0;

    const { exits } = run(database, { APPLY: '1' });

    expect(database.data.Notification).toEqual([
      { _id: hex(1), context: { postId: 'p-1' }, metadata: { action: 'like' } },
      { _id: hex(2), context: '{cassé', metadata: { action: 'like' } },
      { _id: hex(3), context: { postId: 'p-new' }, metadata: { action: 'like' } },
    ]);
    expect(database.writes).toHaveLength(1);
    expect(setKeysOf(database.writes)).toEqual(['context']);
    expect(exits).toEqual([1]);
  });

  it('collection vide : sortie 2, jamais un faux « 0 à convertir »', () => {
    const database = fakeDatabase({ Notification: [] });

    const { exits } = run(database, { APPLY: '1' });

    expect(database.writes).toEqual([]);
    expect(exits).toEqual([2]);
  });

  it('base illisible (compte refusé) : sortie 2, sans écriture', () => {
    const seed = {
      Notification: [{ _id: hex(1), context: '{"postId":"p-1"}', metadata: { action: 'like' } }],
    };
    const database = fakeDatabase(seed, { unreadable: true });

    const { exits } = run(database, { APPLY: '1' });

    expect(database.writes).toEqual([]);
    expect(database.data).toEqual(seed);
    expect(exits).toEqual([2]);
  });

  it('APPLY refusé (écriture refusée, ex. compte reader) : sortie 2, données inchangées', () => {
    const seed = {
      Notification: [{ _id: hex(1), context: '{"postId":"p-1"}', metadata: { action: 'like' } }],
    };
    const database = fakeDatabase(seed, { writable: false });

    const { exits } = run(database, { APPLY: '1' });

    expect(database.writes).toEqual([]);
    expect(database.data).toEqual(seed);
    expect(exits).toEqual([2]);
  });

  it('l’en-tête nomme les deux comptes reader, staging puis production', () => {
    const source = readFileSync(SCRIPT, 'utf8').toLowerCase();

    expect(source).toContain('reader');
    expect(source).toContain('staging');
    expect(source).toContain('production');
  });
});
