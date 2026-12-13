/**
 * Un double EN MÉMOIRE de `UserSticker` et `UserStickerCitation`, fidèle à ce que Mongo et le connecteur
 * Prisma font de ce que la bibliothèque leur demande (#7938, #23143) :
 *
 * - les filtres de Prisma passent par `matchesMongoWhere`, mesuré contre `mongo:8` avec le vrai client : un
 *   champ ABSENT n'est pas `null`, et une négation exige la clé présente. Une ligne d'avant #23143 n'a ni
 *   `deletedAt`, ni `publicId` ; un double qui les confondrait rendrait vert un filtre qui la perd ;
 * - les commandes brutes (`$runCommandRaw`) suivent la loi des filtres de Mongo, qui n'est PAS celle de
 *   Prisma : `null` y retient l'absence comme la valeur nulle, `$ne: null` exige une valeur ;
 * - les unicités sont celles de la base : `(userId, contentHash)` entière, `publicId` et
 *   `(userId, sourceKey)` PARTIELLES (`$exists: true` : une absence n'entre pas dans l'index, un `null`
 *   écrit y entre), `(stickerId, subject)` ;
 * - `select` ne rend que ce qu'il nomme : un champ lu sans être demandé est absent ici comme en production.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';

export type MemoryRow = MongoDocument & { id: string };

type OrderBy = Readonly<Record<string, 'asc' | 'desc'>>;

type UniqueKey = { readonly name: string; readonly fields: readonly string[]; readonly partial: boolean };

const UNIQUE_VIOLATION = 'P2002';
const DUPLICATE_KEY = 11000;

const has = (row: MongoDocument, field: string): boolean => Object.prototype.hasOwnProperty.call(row, field) && row[field] !== undefined;

const same = (left: unknown, right: unknown): boolean =>
  left instanceof Date && right instanceof Date ? left.getTime() === right.getTime() : left === right;

const compare = (left: unknown, right: unknown): number => {
  const a = left instanceof Date ? left.getTime() : left;
  const b = right instanceof Date ? right.getTime() : right;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
};

const project = (row: MemoryRow, select: Readonly<Record<string, boolean>> | undefined): MemoryRow =>
  select === undefined
    ? { ...row }
    : (Object.fromEntries(Object.keys(select).filter((key) => select[key] === true && has(row, key)).map((key) => [key, row[key]])) as MemoryRow);

const withoutUndefined = (data: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));

const violation = (target: string): Error =>
  Object.assign(new Error(`Unique constraint failed on the constraint: \`${target}\``), { code: UNIQUE_VIOLATION, meta: { target } });

/** Une valeur JSON étendue de commande brute, en valeur de la base : `{ $date: iso }` est une date. */
const fromExtendedJson = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && Object.keys(value).join() === '$date' ? new Date((value as { $date: string }).$date) : value;

/** La loi d'un filtre de commande Mongo, réduite à ce que la bibliothèque écrit : `_id`, `null`, `$ne: null`, l'égalité. */
function matchesRawFilter(row: MemoryRow, filter: Readonly<Record<string, unknown>>): boolean {
  return Object.entries(filter).every(([field, condition]) => {
    if (field === '_id') return row.id === (condition as { $oid?: unknown }).$oid;
    if (condition === null) return !has(row, field) || row[field] === null;
    if (typeof condition === 'object' && Object.keys(condition as object).join() === '$ne') {
      if ((condition as { $ne: unknown }).$ne !== null) throw new Error('double Mongo brut : seul `$ne: null` est pris en charge');
      return has(row, field) && row[field] !== null;
    }
    if (typeof condition === 'object') throw new Error(`double Mongo brut : filtre non pris en charge sur « ${field} »`);
    return has(row, field) && row[field] === condition;
  });
}

function table(uniques: readonly UniqueKey[], idPrefix: string) {
  const rows: MemoryRow[] = [];
  let seq = 0;

  const clash = (candidate: MemoryRow): UniqueKey | undefined =>
    uniques.find((unique) => {
      const values = unique.fields.map((field) => candidate[field]);
      if (unique.partial && values.some((value) => value === undefined)) return false;
      return rows.some((row) => row.id !== candidate.id && unique.fields.every((field, index) => has(row, field) && same(row[field], values[index])));
    });

  const ordered = (orderBy: OrderBy | undefined, list: readonly MemoryRow[]): MemoryRow[] => {
    const entry = orderBy === undefined ? undefined : Object.entries(orderBy)[0];
    if (entry === undefined) return [...list];
    const [field, direction] = entry;
    return [...list].sort((a, b) => (direction === 'asc' ? 1 : -1) * compare(a[field], b[field]));
  };

  const matching = (where: MongoDocument | undefined) => rows.filter((row) => matchesMongoWhere(row, where));

  const write = (row: MemoryRow, data: Readonly<Record<string, unknown>>): MemoryRow => {
    const next = { ...row, ...withoutUndefined(data) } as MemoryRow;
    const conflict = clash(next);
    if (conflict) throw violation(conflict.name);
    rows[rows.indexOf(row)] = next;
    return next;
  };

  const delegate = {
    findMany: async (args: { where?: MongoDocument; select?: Record<string, boolean>; orderBy?: OrderBy; take?: number } = {}) =>
      ordered(args.orderBy, matching(args.where))
        .slice(0, args.take ?? rows.length)
        .map((row) => project(row, args.select)),
    findFirst: async (args: { where?: MongoDocument; select?: Record<string, boolean>; orderBy?: OrderBy } = {}) => {
      const found = ordered(args.orderBy, matching(args.where))[0];
      return found === undefined ? null : project(found, args.select);
    },
    findUnique: async (args: { where: MongoDocument; select?: Record<string, boolean> }) => {
      const found = matching(args.where)[0];
      return found === undefined ? null : project(found, args.select);
    },
    count: async (args: { where?: MongoDocument } = {}) => matching(args.where).length,
    create: async (args: { data: Readonly<Record<string, unknown>>; select?: Record<string, boolean> }) => {
      seq += 1;
      const row = { ...withoutUndefined(args.data), id: `${idPrefix}${String(seq).padStart(24 - idPrefix.length, '0')}` } as MemoryRow;
      const conflict = clash(row);
      if (conflict) throw violation(conflict.name);
      rows.push(row);
      return project(row, args.select);
    },
    update: async (args: { where: MongoDocument; data: Readonly<Record<string, unknown>>; select?: Record<string, boolean> }) => {
      const found = matching(args.where)[0];
      if (found === undefined) throw Object.assign(new Error('Record to update not found.'), { code: 'P2025' });
      return project(write(found, args.data), args.select);
    },
    updateMany: async (args: { where: MongoDocument; data: Readonly<Record<string, unknown>> }) => {
      const found = matching(args.where);
      found.forEach((row) => write(row, args.data));
      return { count: found.length };
    },
    delete: async (args: { where: MongoDocument }) => {
      const found = matching(args.where)[0];
      if (found === undefined) throw Object.assign(new Error('Record to delete does not exist.'), { code: 'P2025' });
      rows.splice(rows.indexOf(found), 1);
      return found;
    },
    deleteMany: async (args: { where?: MongoDocument } = {}) => {
      const doomed = matching(args.where);
      doomed.forEach((row) => rows.splice(rows.indexOf(row), 1));
      return { count: doomed.length };
    },
  };

  /** Les commandes `update` (`$set`) et `delete` d'une collection, comme Mongo les rend : `n`, et `writeErrors` pour un doublon. */
  const command = (body: Readonly<Record<string, unknown>>) => {
    if ('update' in body) {
      const statements = body.updates as readonly { q: Record<string, unknown>; u: { $set: Record<string, unknown> } }[];
      const results = statements.map(({ q, u }, index) => {
        const found = rows.find((row) => matchesRawFilter(row, q));
        if (found === undefined) return { n: 0 };
        const next = { ...found, ...Object.fromEntries(Object.entries(u.$set).map(([field, value]) => [field, fromExtendedJson(value)])) } as MemoryRow;
        if (clash(next)) return { n: 0, error: { index, code: DUPLICATE_KEY, errmsg: 'E11000 duplicate key error' } };
        rows[rows.indexOf(found)] = next;
        return { n: 1 };
      });
      const writeErrors = results.flatMap((result) => ('error' in result ? [result.error] : []));
      return { ok: 1, n: results.reduce((sum, result) => sum + result.n, 0), ...(writeErrors.length > 0 ? { writeErrors } : {}) };
    }
    const statements = body.deletes as readonly { q: Record<string, unknown>; limit: number }[];
    const n = statements.reduce((sum, { q, limit }) => {
      const doomed = rows.filter((row) => matchesRawFilter(row, q)).slice(0, limit === 0 ? rows.length : limit);
      doomed.forEach((row) => rows.splice(rows.indexOf(row), 1));
      return sum + doomed.length;
    }, 0);
    return { ok: 1, n };
  };

  return { rows, delegate, command };
}

/** La base des stickers : `rows` (UserSticker) et `citations` (UserStickerCitation), mutables par les témoins. */
export function memoryStickerDb() {
  const stickers = table(
    [
      { name: 'UserSticker_userId_contentHash_key', fields: ['userId', 'contentHash'], partial: false },
      { name: 'UserSticker_publicId_key', fields: ['publicId'], partial: true },
      { name: 'UserSticker_userId_sourceKey_key', fields: ['userId', 'sourceKey'], partial: true },
    ],
    '65f0c0ffee',
  );
  const citations = table([{ name: 'UserStickerCitation_stickerId_subject_key', fields: ['stickerId', 'subject'], partial: false }], '65f0c17e00');
  const $runCommandRaw = async (body: Readonly<Record<string, unknown>>) => {
    const collection = body.update ?? body.delete;
    if (collection !== 'UserSticker') throw new Error(`double Mongo brut : commande non prise en charge ${JSON.stringify(body)}`);
    return stickers.command(body);
  };
  const prisma = { userSticker: stickers.delegate, userStickerCitation: citations.delegate, $runCommandRaw } as unknown as PrismaClient;
  return { prisma, rows: stickers.rows, citations: citations.rows };
}

/** Le disque des stickers, en mémoire. */
export function memoryStickerFiles() {
  const stored = new Map<string, Buffer>();
  return {
    stored,
    files: {
      write: async (path: string, bytes: Buffer) => void stored.set(path, bytes),
      remove: async (path: string) => void stored.delete(path),
    },
  };
}

/** Une horloge qui avance d'une seconde à chaque lecture. */
export function stickerClock(start = Date.parse('2026-12-11T10:00:00Z')): () => Date {
  let t = start;
  return () => new Date((t += 1000));
}
