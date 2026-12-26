/**
 * Un Prisma en mémoire, juste assez pour `KernelVaultService` : égalité,
 * `null`, `isSet`, `lt`/`lte`/`gt`, `in`, `startsWith`, `NOT`, `AND`/`OR`, `increment`,
 * `count`, `groupBy` par une colonne, `aggregate` (nombre et sommes), un tableau par égalité entière.
 *
 * Fidèle à Prisma sur MongoDB (#22267) : un champ optionnel que `create` ne
 * nomme pas n'est PAS écrit (il est absent, pas `null`), et `{ champ: null }`
 * ne trouve que les `null` explicites — un champ absent ne se trouve que par
 * `{ champ: { isSet: false } }`. Un faux qui confondait les deux a caché que
 * le premier coffre ne pouvait jamais être créé sur le staging. Il n'émule pas l'atomicité de Mongo : les tests de
 * concurrence s'appuient sur l'écriture conditionnelle, qui est séquentielle ici.
 */

import { matchesNegation } from '../../../__tests__/helpers/mongo-where';
/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

let seq = 0;
function objectId(): string {
  seq += 1;
  return (Date.now().toString(16).slice(-8) + seq.toString(16).padStart(16, '0')).slice(0, 24);
}

function cmp(a: any, b: any): number {
  const x = a instanceof Date ? a.getTime() : a;
  const y = b instanceof Date ? b.getTime() : b;
  return x < y ? -1 : x > y ? 1 : 0;
}

export function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'AND') return (cond as Row[]).every((w) => matches(row, w));
    if (key === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (key === 'NOT') return matchesNegation(row, cond, matches);
    const value = row[key];
    if (cond === null) return value === null;
    // Sans cette garde, `cmp(null, 'x')` vaut 0 : un champ vide « égalait » toute chaîne.
    if (cond instanceof Date || typeof cond !== 'object') return value !== null && value !== undefined && cmp(value, cond) === 0;
    return Object.entries(cond as Row).every(([op, arg]) => {
      if (op === 'isSet') return (value !== undefined) === arg;
      if (value === null || value === undefined) return op === 'equals' ? arg === null && value === null : false;
      switch (op) {
        case 'lt': return cmp(value, arg) < 0;
        case 'lte': return cmp(value, arg) <= 0;
        case 'gt': return cmp(value, arg) > 0;
        case 'gte': return cmp(value, arg) >= 0;
        case 'in': return (arg as any[]).includes(value);
        case 'startsWith': return String(value).startsWith(arg as string);
        case 'equals': return Array.isArray(arg) ? JSON.stringify(value) === JSON.stringify(arg) : cmp(value, arg) === 0;
        default: throw new Error(`op ${op}`);
      }
    });
  });
}

function apply(row: Row, data: Row): Row {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) && 'increment' in v) row[k] = (row[k] ?? 0) + v.increment;
    else row[k] = v;
  }
  if ('updatedAt' in row) row.updatedAt = new Date();
  return row;
}

function pick(row: Row, select?: Row): Row {
  if (!select) return { ...row };
  return Object.fromEntries(Object.keys(select).map((k) => [k, row[k] ?? null]));
}

/** `_id` est toujours unique ; `unique` nomme les index ajoutés par une migration, qu'un témoin peut retirer. */
function table(defaults: Row = {}, unique: string[][] = []) {
  const rows: Row[] = [];
  const api = {
    rows,
    async findUnique({ where, select }: any) { const r = rows.find((x) => matches(x, where)); return r ? pick(r, select) : null; },
    async findFirst(args: any): Promise<Row | null> { return (await api.findMany({ ...args, take: 1 }))[0] ?? null; },
    async findMany({ where, orderBy, take, select }: any = {}) {
      let out = rows.filter((x) => matches(x, where));
      if (orderBy) {
        const [[k, dir]] = Object.entries(orderBy) as [string, string][];
        out = [...out].sort((a, b) => (dir === 'desc' ? -1 : 1) * cmp(a[k], b[k]));
      }
      if (take) out = out.slice(0, take);
      return out.map((r) => pick(r, select));
    },
    async count({ where }: any = {}) { return rows.filter((x) => matches(x, where)).length; },
    async create({ data }: any) {
      for (const keys of [...unique, ...('id' in data ? [['id']] : [])]) {
        if (rows.some((r) => keys.every((k) => r[k] === data[k]))) throw new Error('Unique constraint');
      }
      const row = { id: objectId(), createdAt: new Date(), updatedAt: new Date(), ...defaults, ...data };
      rows.push(row);
      return { ...row };
    },
    async createMany({ data }: any) {
      for (const one of data) await api.create({ data: one });
      return { count: data.length };
    },
    async update({ where, data }: any) {
      const r = rows.find((x) => matches(x, where));
      if (!r) throw new Error('Record not found');
      return { ...apply(r, data) };
    },
    async updateMany({ where, data }: any) {
      const hit = rows.filter((x) => matches(x, where));
      await new Promise((resolve) => setImmediate(resolve));
      hit.forEach((r) => apply(r, data));
      return { count: hit.length };
    },
    async delete({ where }: any) {
      const i = rows.findIndex((x) => matches(x, where));
      if (i < 0) throw new Error('Record not found');
      return rows.splice(i, 1)[0];
    },
    async deleteMany({ where }: any = {}) {
      const keep = rows.filter((x) => !matches(x, where));
      const count = rows.length - keep.length;
      rows.splice(0, rows.length, ...keep);
      return { count };
    },
    async groupBy({ by, where }: any) {
      const groups = new Map<string, number>();
      rows.filter((x) => matches(x, where)).forEach((r) => groups.set(r[by[0]], (groups.get(r[by[0]]) ?? 0) + 1));
      return [...groups.entries()].map(([k, n]) => ({ [by[0]]: k, _count: { _all: n } }));
    },
    async aggregate({ where, _sum }: any) {
      const hit = rows.filter((x) => matches(x, where));
      const sum = (column: string) => (hit.length ? hit.reduce((total, row) => total + row[column], 0) : null);
      return { _count: { _all: hit.length }, _sum: Object.fromEntries(Object.keys(_sum).map((column) => [column, sum(column)])) };
    },
  };
  return api;
}

export function fakeKernelPrisma({ categoryKeyIndex = true } = {}) {
  const tables = {
    kernelVault: table({ state: 'ACTIVE', epoch: 1 }, [['userId']]),
    kernelCategoryKey: table({ mode: 'INHERITED', epoch: 1 }, categoryKeyIndex ? [['vaultId', 'category']] : []),
    kernelItem: table({ state: 'PENDING', partCount: 0 }, [['vaultId', 'clientItemId']]),
    kernelAttemptLedger: table({ consecutiveFailures: 0 }, [['vaultId']]),
    kernelDestroyToken: table({}),
    kernelSession: table({ openedCategories: [] }),
    kernelErasureNotice: table({ tries: 0 }),
    kernelRefusedFile: table({ tries: 1 }),
  };
  const uniques: Record<string, string[][]> = { KernelItem: [['vaultId', 'clientItemId']], KernelCategoryKey: categoryKeyIndex ? [['vaultId', 'category']] : [] };
  let queue: Promise<unknown> = Promise.resolve();
  const client = {
    ...tables,
    /** Seule commande brute du Kernel : lire les index d'une collection. */
    async $runCommandRaw({ listIndexes }: Record<string, unknown>): Promise<unknown> {
      const firstBatch = (uniques[String(listIndexes)] ?? []).map((fields) => ({ key: Object.fromEntries(fields.map((field) => [field, 1])), unique: true }));
      return { cursor: { firstBatch }, ok: 1 };
    },
    async $transaction<T>(run: (tx: typeof tables) => Promise<T>): Promise<T> {
      const turn = queue.then(() => run(tables));
      queue = turn.catch(() => undefined);
      return turn;
    },
  };
  return client;
}
