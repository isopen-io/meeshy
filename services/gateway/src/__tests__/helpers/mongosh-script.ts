/**
 * Un script mongosh de `packages/shared/prisma/migrations/`, exécuté tel quel dans un contexte isolé contre une base en
 * mémoire : la sémantique de MongoDB brut pour les seuls filtres, regroupements et écritures que ces scripts emploient.
 * Un opérateur que rien ne simule lève, il ne passe pas en silence.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

export type Row = Readonly<Record<string, unknown>> & { readonly _id: string };
type Filter = Readonly<Record<string, unknown>>;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const OPERATORS: Readonly<Record<string, (value: unknown, operand: unknown) => boolean>> = {
  $in: (value, operand) => (operand as unknown[]).some((candidate) => same(value, candidate)),
  $nin: (value, operand) => !(operand as unknown[]).some((candidate) => same(value, candidate)),
  $gt: (value, operand) => typeof value === 'number' && value > (operand as number),
  $eq: same,
  $exists: (value, operand) => (value !== undefined) === operand,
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

export const fakeDatabase = (seed: Readonly<Record<string, readonly Row[]>>) => {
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

export type FakeDatabase = ReturnType<typeof fakeDatabase>;

const MIGRATIONS = resolve(__dirname, '../../../../../packages/shared/prisma/migrations');

export type ScriptRun = { readonly env?: Record<string, string>; readonly whileSettling?: () => void };

/** Exécute le script et rend ce qu'il imprime. */
export const runMongoshScript = (script: string, database: FakeDatabase, { env = {}, whileSettling = () => undefined }: ScriptRun = {}): string => {
  const printed: string[] = [];
  vm.runInNewContext(readFileSync(resolve(MIGRATIONS, script), 'utf8'), {
    db: database.db,
    process: { env },
    print: (line: string) => printed.push(line),
    sleep: () => whileSettling(),
    NumberInt: (value: number) => value,
  });
  return printed.join('\n');
};
