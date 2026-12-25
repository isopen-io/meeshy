/**
 * #26455 — la remise d'accord des compteurs de réactions avec les réactions qu'ils comptent.
 *
 * Le témoin exécute le FICHIER mongosh lui-même dans un contexte isolé, contre une base en mémoire qui porte la
 * sémantique de MongoDB brut pour les seuls filtres et regroupements que le script emploie.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const SCRIPT = resolve(
  __dirname,
  '../../../../../../packages/shared/prisma/migrations/2026-12-25-reaction-counters-repair.mongodb.js',
);

type Row = Readonly<Record<string, unknown>> & { readonly _id: string };
type Filter = Readonly<Record<string, unknown>>;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const OPERATORS: Readonly<Record<string, (value: unknown, operand: unknown) => boolean>> = {
  $in: (value, operand) => (operand as unknown[]).some((candidate) => same(value, candidate)),
  $nin: (value, operand) => !(operand as unknown[]).some((candidate) => same(value, candidate)),
  $gt: (value, operand) => typeof value === 'number' && value > (operand as number),
  $eq: same,
  $regex: (value, operand) => new RegExp(operand as string).test(String(value)),
};

const matchesValue = (value: unknown, condition: unknown): boolean => {
  if (condition === null || typeof condition !== 'object') return same(value, condition);
  return Object.entries(condition as Filter).every(([name, operand]) => {
    const operator = OPERATORS[name];
    if (!operator) throw new Error(`opérateur non simulé : ${name}`);
    return operator(value, operand);
  });
};

const matches = (row: Row, filter: Filter): boolean =>
  Object.entries(filter).every(([key, condition]) =>
    key === '$or' ? (condition as Filter[]).some((branch) => matches(row, branch)) : matchesValue(row[key], condition));

type Stage = { readonly $match?: Filter; readonly $group?: { readonly _id: unknown } };

/** `$group` par une clé (`'$postId'`) ou par un document de clés, avec son dénombrement `n`. */
const grouped = (rows: readonly Row[], key: unknown): unknown[] => {
  const read = (row: Row, path: unknown) => row[String(path).slice(1)];
  const idOf = (row: Row) =>
    typeof key === 'string' ? read(row, key) : Object.fromEntries(Object.entries(key as Filter).map(([name, path]) => [name, read(row, path)]));
  const counts = rows.reduce((all, row) => {
    const id = idOf(row);
    const known = all.get(JSON.stringify(id));
    return new Map(all).set(JSON.stringify(id), { _id: id, n: (known?.n ?? 0) + 1 });
  }, new Map<string, { _id: unknown; n: number }>());
  return [...counts.values()];
};

const cursorOf = (rows: readonly unknown[]) => {
  const left = [...rows];
  return { toArray: () => [...rows], hasNext: () => left.length > 0, next: () => left.shift() };
};

const fakeDatabase = (seed: Readonly<Record<string, readonly Row[]>>) => {
  const rows = new Map<string, readonly Row[]>(Object.entries(seed));
  const collectionOf = (name: string) => ({
    find: (filter: Filter) => cursorOf((rows.get(name) ?? []).filter((row) => matches(row, filter))),
    countDocuments: (filter: Filter) => (rows.get(name) ?? []).filter((row) => matches(row, filter)).length,
    aggregate: (stages: readonly Stage[]) => {
      const kept = stages.reduce((all, { $match }) => ($match ? all.filter((row) => matches(row, $match)) : all), rows.get(name) ?? []);
      return cursorOf(grouped(kept, stages.find(({ $group }) => $group)?.$group?._id));
    },
    updateOne: (filter: Filter, { $set }: { readonly $set: Filter }) => {
      const target = (rows.get(name) ?? []).find((row) => matches(row, filter));
      if (!target) return { modifiedCount: 0 };
      rows.set(name, (rows.get(name) ?? []).map((row) => (row === target ? { ...row, ...$set } : row)));
      return { modifiedCount: 1 };
    },
  });
  return { rows, db: { getCollection: collectionOf } };
};

type FakeDatabase = ReturnType<typeof fakeDatabase>;

const run = (database: FakeDatabase, { env = {}, whileSettling = () => undefined }: { env?: Record<string, string>; whileSettling?: () => void } = {}) => {
  const printed: string[] = [];
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), {
    db: database.db,
    process: { env },
    print: (line: string) => printed.push(line),
    sleep: () => whileSettling(),
    NumberInt: (value: number) => value,
  });
  return printed.join('\n');
};

const LONG_AGO = new Date('2026-01-01T00:00:00.000Z');
const reactions = (key: string, content: string, emojis: readonly string[]): Row[] =>
  emojis.map((emoji, n) => ({ _id: `${content}-${n}`, [key]: content, emoji }));

const seed = () => ({
  PostReaction: [...reactions('postId', 'p-juste', ['❤️', '🔥']), ...reactions('postId', 'p-dessous', ['❤️', '❤️', '🔥'])],
  Post: [
    { _id: 'p-juste', reactionSummary: { '🔥': 1, '❤️': 1 }, reactionCount: 2, likeCount: 2, updatedAt: LONG_AGO },
    { _id: 'p-dessous', reactionSummary: { '❤️': 1 }, reactionCount: 1, likeCount: 1, updatedAt: LONG_AGO },
    { _id: 'p-sans-ligne', reactionSummary: { '👍': 3, '❤️': 0 }, reactionCount: 3, likeCount: 7, updatedAt: LONG_AGO },
    { _id: 'p-vierge', reactionSummary: null, reactionCount: 0, likeCount: 0, updatedAt: LONG_AGO },
  ],
  CommentReaction: reactions('commentId', 'c-nom', ['$oid', 'a.b']),
  PostComment: [{ _id: 'c-nom', updatedAt: LONG_AGO }],
  Reaction: reactions('messageId', 'm-dessous', ['🎉', '🎉']),
  Message: [{ _id: 'm-dessous', reactionSummary: { '🎉': 1 }, reactionCount: 1, updatedAt: LONG_AGO }],
});

const contentOf = (database: FakeDatabase, collection: string, id: string) =>
  (database.rows.get(collection) ?? []).find(({ _id }) => _id === id) as Row;

describe('la remise d’accord des compteurs de réactions', () => {
  it('les lignes font foi : résumé, total et likeCount repartent d’elles, y compris quand il n’en reste aucune', () => {
    const database = fakeDatabase(seed());

    run(database);

    expect(contentOf(database, 'Post', 'p-dessous')).toMatchObject({ reactionSummary: { '❤️': 2, '🔥': 1 }, reactionCount: 3, likeCount: 3 });
    expect(contentOf(database, 'Post', 'p-sans-ligne')).toMatchObject({ reactionCount: 0, likeCount: 0 });
    expect(contentOf(database, 'Post', 'p-sans-ligne').reactionSummary).toEqual({});
    expect(contentOf(database, 'Message', 'm-dessous')).toMatchObject({ reactionSummary: { '🎉': 2 }, reactionCount: 2 });
  });

  it('un message ne reçoit pas de likeCount, qu’il ne porte pas', () => {
    const database = fakeDatabase(seed());
    run(database);
    expect(contentOf(database, 'Message', 'm-dessous')).not.toHaveProperty('likeCount');
  });

  it('un nom que Prisma ne relirait pas n’entre dans aucun compte et se dénombre', () => {
    const database = fakeDatabase(seed());

    const report = run(database);

    expect(contentOf(database, 'PostComment', 'c-nom')).toMatchObject({ reactionSummary: { 'a.b': 1 }, reactionCount: 1, likeCount: 1 });
    expect(report).toContain('réactions dont le nom n\'est pas un emoji lisible : 1');
  });

  it('seul un contenu réparé avance sa date : une lecture par date y trouve le compteur juste', () => {
    const database = fakeDatabase(seed());

    run(database);

    expect((contentOf(database, 'Post', 'p-dessous').updatedAt as Date).getTime()).toBeGreaterThan(LONG_AGO.getTime());
    expect(contentOf(database, 'Post', 'p-juste').updatedAt).toBe(LONG_AGO);
    expect(contentOf(database, 'Post', 'p-vierge').updatedAt).toBe(LONG_AGO);
  });

  it('à blanc, compte et cite sans rien écrire', () => {
    const database = fakeDatabase(seed());
    const before = JSON.stringify([...database.rows]);

    const report = run(database, { env: { DRY_RUN: '1' } });

    expect(JSON.stringify([...database.rows])).toBe(before);
    expect(report).toContain('Post — compteurs faux : 2 (p-dessous, p-sans-ligne)');
    expect(report).not.toContain('réparés');
  });

  it('une seconde passe ne trouve plus rien et ne réécrit rien', () => {
    const database = fakeDatabase(seed());
    run(database);
    const after = JSON.stringify([...database.rows]);

    const report = run(database);

    expect(JSON.stringify([...database.rows])).toBe(after);
    expect(report.match(/réparés : 0/g)).toHaveLength(3);
  });

  it('une réaction en cours d’écriture n’est pas un écart : relue après l’attente, elle est laissée', () => {
    const database = fakeDatabase({
      PostReaction: reactions('postId', 'p-vif', ['❤️']),
      Post: [{ _id: 'p-vif', reactionSummary: { '❤️': 2 }, reactionCount: 2, likeCount: 2, updatedAt: LONG_AGO }],
    });

    const report = run(database, {
      whileSettling: () => database.rows.set('PostReaction', [...reactions('postId', 'p-vif', ['❤️']), { _id: 'arrivée', postId: 'p-vif', emoji: '❤️' }]),
    });

    expect(contentOf(database, 'Post', 'p-vif')).toMatchObject({ reactionCount: 2, updatedAt: LONG_AGO });
    expect(report).toContain('en mouvement pendant le relevé, laissés : 1');
  });
});
