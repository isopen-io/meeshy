/**
 * #7423 — **le Json legacy `Post.reactions` quitte les documents.**
 *
 * Le témoin exécute le FICHIER mongosh lui-même (celui que le porteur
 * rejouera, staging puis production, avec son feu vert), contre des
 * collections simulées : c'est le script qui est jugé, jamais une copie.
 * Modèle : `session-coordinates-erase-migration.test.ts` (#9609).
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const SCRIPT = resolve(
  __dirname,
  '../../../../../../packages/shared/prisma/migrations/2026-12-28-post-reactions-unset.mongodb.js',
);

type Doc = Record<string, unknown>;
type Filter = Record<string, unknown>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const matches = (doc: Doc, filter: Filter): boolean =>
  Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return (condition as Filter[]).some((sub) => matches(doc, sub));
    if (key === '$and') return (condition as Filter[]).every((sub) => matches(doc, sub));
    const present = key in doc;
    if (!isObject(condition)) return present && doc[key] === condition;
    return Object.entries(condition).every(([op, arg]) => {
      if (op === '$exists') return present === arg;
      if (op === '$gt') return present && String(doc[key]) > String(arg);
      if (op === '$in') return Array.isArray(arg) && arg.includes(doc[key]);
      throw new Error(`opérateur non simulé : ${op}`);
    });
  });

const fakeDatabase = (seed: Readonly<Record<string, readonly Doc[]>>) => {
  const data: Record<string, Doc[]> = Object.fromEntries(
    Object.entries(seed).map(([name, docs]) => [name, docs.map((doc) => structuredClone(doc))]),
  );
  const writes: Array<{ collection: string; update: Record<string, unknown> }> = [];
  const collection = (name: string) => {
    const docs = data[name];
    if (!docs) throw new Error(`collection inattendue : ${name}`);
    return {
      find: (filter: Filter) => {
        const found = docs.filter((doc) => matches(doc, filter)).sort((a, b) => String(a._id).localeCompare(String(b._id)));
        const cursor = (rows: Doc[]) => ({
          sort: () => cursor(rows),
          limit: (n: number) => cursor(rows.slice(0, n)),
          toArray: () => rows.map((row) => ({ _id: row._id })),
        });
        return cursor(found);
      },
      countDocuments: (filter: Filter) => docs.filter((doc) => matches(doc, filter)).length,
      updateMany: (filter: Filter, update: { $unset?: Record<string, unknown>; $set?: unknown }) => {
        writes.push({ collection: name, update });
        if (update.$set) throw new Error('l’effacement ne doit rien POSER');
        const hit = docs.filter((doc) => matches(doc, filter));
        hit.forEach((doc) => Object.keys(update.$unset ?? {}).forEach((field) => { delete doc[field]; }));
        return { matchedCount: hit.length, modifiedCount: hit.length };
      },
    };
  };
  return { db: { getCollection: collection }, data, writes };
};

const run = (database: ReturnType<typeof fakeDatabase>, env: Record<string, string> = {}) => {
  const printed: string[] = [];
  vm.runInContext(readFileSync(SCRIPT, 'utf8'), vm.createContext({
    db: database.db,
    print: (line: unknown) => printed.push(String(line)),
    process: { env },
  }), { filename: SCRIPT });
  return printed;
};

const hex = (n: number) => n.toString(16).padStart(24, '0');

const seed = () => ({
  Post: [
    {
      _id: hex(1),
      content: 'avec réactions gelées',
      reactions: [{ userId: hex(9), emoji: '❤️', createdAt: '2026-01-01T00:00:00.000Z' }],
      reactionSummary: { '❤️': 1 },
      reactionCount: 1,
      storyViews: [{ userId: hex(9), viewedAt: '2026-01-01T00:00:00.000Z' }],
    },
    { _id: hex(2), content: 'liste vide, clé présente', reactions: [], reactionSummary: {}, reactionCount: 0 },
    { _id: hex(3), content: 'sans la clé', reactionSummary: {}, reactionCount: 0 },
    { _id: hex(4), content: 'clé présente à null', reactions: null, reactionSummary: {}, reactionCount: 0 },
  ],
});

describe('#7423 — effacement de Post.reactions', () => {
  it('la colonne a quitté le modèle Post, l’agrégat y reste', () => {
    const schema = readFileSync(resolve(__dirname, '../../../../../../packages/shared/prisma/schema.prisma'), 'utf8');
    const post = /^model Post \{([\s\S]*?)^\}/m.exec(schema)?.[1] ?? '';
    const columns = [...post.matchAll(/^\s+(\w+)\s+[A-Z]/gm)].map(([, name]) => name);

    expect(columns).toEqual(expect.arrayContaining(['reactionSummary', 'reactionCount']));
    expect(columns).not.toContain('reactions');
  });

  it('à blanc par défaut : compte les porteurs, n’écrit rien', () => {
    const database = fakeDatabase(seed());

    const printed = run(database);

    expect(database.writes).toEqual([]);
    expect(database.data).toEqual(seed());
    expect(printed.join('\n')).toContain('À BLANC');
    // Trois documents portent la clé (liste pleine, liste vide, null) ;
    // le document sans la clé n’est pas compté.
    expect(printed.join('\n')).toContain('Post — lots de 500 : 1, à effacer : 3, effacées : 0');
  });

  it('APPLY=1 retire la seule clé `reactions`, et laisse agrégat, vues et contenu', () => {
    const database = fakeDatabase(seed());

    run(database, { APPLY: '1' });

    expect(database.data.Post).toEqual([
      {
        _id: hex(1),
        content: 'avec réactions gelées',
        reactionSummary: { '❤️': 1 },
        reactionCount: 1,
        storyViews: [{ userId: hex(9), viewedAt: '2026-01-01T00:00:00.000Z' }],
      },
      { _id: hex(2), content: 'liste vide, clé présente', reactionSummary: {}, reactionCount: 0 },
      { _id: hex(3), content: 'sans la clé', reactionSummary: {}, reactionCount: 0 },
      { _id: hex(4), content: 'clé présente à null', reactionSummary: {}, reactionCount: 0 },
    ]);
    expect(database.writes.length).toBeGreaterThan(0);
    expect(database.writes.every((write) => write.collection === 'Post')).toBe(true);
    expect(database.writes.every((write) => Object.keys(write.update).join() === '$unset')).toBe(true);
    expect(database.writes.every((write) => Object.keys((write.update.$unset as Record<string, unknown>) ?? {}).join() === 'reactions')).toBe(true);
  });

  it('est idempotent : une seconde exécution ne trouve rien', () => {
    const database = fakeDatabase(seed());
    run(database, { APPLY: '1' });
    database.writes.length = 0;

    const printed = run(database, { APPLY: '1' });

    expect(database.writes).toEqual([]);
    expect(printed.join('\n')).toContain('Post — lots de 500 : 0, à effacer : 0, effacées : 0');
  });

  it('traite par lots bornés : BATCH_SIZE=2 parcourt les trois porteurs en deux lots', () => {
    const database = fakeDatabase(seed());

    const printed = run(database, { APPLY: '1', BATCH_SIZE: '2' });

    expect(database.writes).toHaveLength(2);
    expect(database.data.Post.every((doc) => !('reactions' in doc))).toBe(true);
    expect(printed.join('\n')).toContain('Post — lots de 2 : 2, à effacer : 3, effacées : 3');
  });

  it('le journal compte, et ne cite jamais un réacteur gelé ni un emoji', () => {
    const printed = run(fakeDatabase(seed()), { APPLY: '1' }).join('\n');
    expect(printed).not.toContain('❤️');
    expect(printed).not.toContain(hex(9));
  });
});

describe('#7423 — ce que le script refuse de prendre pour un succès', () => {
  const runToExit = (database: ReturnType<typeof fakeDatabase>, env: Record<string, string> = {}) => {
    const printed: string[] = [];
    const exits: number[] = [];
    vm.runInContext(readFileSync(SCRIPT, 'utf8'), vm.createContext({
      db: database.db, print: (line: unknown) => printed.push(String(line)), quit: (code: number) => exits.push(code), process: { env },
    }), { filename: SCRIPT });
    return { printed: printed.join('\n'), exits };
  };

  it('une collection vide est une base mal nommée ou refusée, jamais « 0 à effacer » : sortie 2', () => {
    const { printed, exits } = runToExit(fakeDatabase({ Post: [] }));
    expect(printed).toContain('ILLISIBLE');
    expect(exits).toEqual([2]);
  });

  it('DRY_RUN=1 l’emporte sur APPLY=1', () => {
    const database = fakeDatabase(seed());
    const { printed, exits } = runToExit(database, { APPLY: '1', DRY_RUN: '1' });
    expect(printed).toContain('À BLANC');
    expect(database.writes).toEqual([]);
    expect(exits).toEqual([]);
  });

  it('une taille de lot illisible s’arrête avant toute écriture', () => {
    const database = fakeDatabase(seed());
    expect(runToExit(database, { APPLY: '1', BATCH_SIZE: 'beaucoup' }).exits).toEqual([2]);
    expect(database.writes).toEqual([]);
  });

  it('aucune ligne ne commence par un point : lue sur l’entrée standard, mongosh y verrait une commande', () => {
    expect(readFileSync(SCRIPT, 'utf8').split('\n').filter((line) => /^\s*\./.test(line))).toEqual([]);
  });
});
