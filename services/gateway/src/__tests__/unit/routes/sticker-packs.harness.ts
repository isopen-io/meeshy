/**
 * Le double Prisma PARTAGÉ des suites du moteur de packs (#9141, LP0 #10148).
 *
 *   sticker-packs.test.ts                  le comportement de `/sticker-packs` (assertions d'avant LP0, inchangées)
 *   sticker-packs-frozen-responses.test.ts les réponses de `/sticker-packs` figées à l'octet
 *   packs-engine.test.ts                   le moteur : domaines, compteur atomique, diffusion, cadres
 *
 * Il REFUSE ce que le vrai client refuse : une seconde ligne `UserStickerPack`
 * sous le même `(userId, packSlug)` lève `P2002` (l'index unique posé par
 * `2026-10-01-schema-indexes.mongodb.js`), un slug de pack pris aussi, et un
 * filtre qu'il ne sait pas lire LÈVE au lieu de tout laisser passer — un double
 * qui accepte un argument impossible rend vert le test qu'il sert.
 *
 * Il lit les formes que le moteur écrit : égalité, `null`, `{ in }`,
 * `{ not: null }`, `{ isSet: false }`, l'intervalle de chaînes `{ gt | gte, lt }` (`prefixRange`) et `OR` —
 * l'idiome Mongo d'un champ nullable qui peut aussi être ABSENT
 * (`packages/shared/CLAUDE.md`). Une ligne d'item ne sort que par la projection
 * demandée (`select`) : un `select` qui oublie une colonne la perd ici aussi.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { publisherModels, verifiedAccount, type PublisherUserSeed } from '../services/packs/pack-publishers.fakes';
import { matchesNegation } from '../../helpers/mongo-where';

export type Row = Record<string, unknown> & { id: string };

type Where = Record<string, unknown>;

const isOperator = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !(value instanceof Date) && !Array.isArray(value);

function fieldMatches(row: Row, key: string, expected: unknown): boolean {
  const actual = row[key];
  if (!isOperator(expected)) {
    if (expected === null) return actual === null;
    if (expected instanceof Date) return actual instanceof Date && actual.getTime() === expected.getTime();
    return actual === expected;
  }
  return Object.entries(expected).every(([operator, operand]) => {
    switch (operator) {
      case 'in':
        return (operand as unknown[]).includes(actual);
      case 'notIn':
        return !(operand as unknown[]).includes(actual);
      case 'not':
        if (operand === null) return actual !== null && actual !== undefined;
        return actual !== operand;
      case 'isSet':
        return operand === (key in row && actual !== undefined);
      case 'lte':
        return actual instanceof Date && operand instanceof Date && actual.getTime() <= operand.getTime();
      case 'gt':
        return typeof actual === 'string' && typeof operand === 'string' && actual > operand;
      case 'gte':
        return typeof actual === 'string' && typeof operand === 'string' && actual >= operand;
      case 'lt':
        return typeof actual === 'string' && typeof operand === 'string' && actual < operand;
      default:
        throw new Error(`double Prisma : opérateur « ${operator} » non modélisé sur « ${key} »`);
    }
  });
}

export function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, expected]) =>
    key === 'OR'
      ? (expected as Where[]).some((branch) => matches(row, branch))
      : key === 'NOT'
        ? matchesNegation(row, expected, matches)
        : // #19802 — `AND` est modélisé depuis que `snapshotWhere` compose deux
          // `unsetOrNull` (deux clés `OR`, qui ne peuvent pas cohabiter dans un
          // même objet). Sans cette branche, la clause tombait dans
          // `fieldMatches(row, 'AND', …)` : aucune ligne appariée, `count: 0`,
          // et cinq témoins de vérification rendaient 409 — un ROUGE qui
          // accusait la production pour une lacune du DOUBLE.
          //
          // La direction était la bonne (il a échoué BRUYAMMENT plutôt que
          // d'ignorer la clé, ce que `helpers/mongo-where.ts` exige d'un
          // double), mais un double qui ne connaît pas une famille de clauses
          // que la production emploie est un double qui mentira dès que la
          // forme changera de sens.
          key === 'AND'
          ? (expected as Where[]).every((branch) => matches(row, branch))
          : fieldMatches(row, key, expected),
  );
}

const uniqueViolation = () => Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });

/** `accounts` : les comptes que la suite sème (#16274) ; tout autre compte est inscrit, actif et vérifié. */
export function memoryPrisma(accounts: Readonly<Record<string, PublisherUserSeed>> = {}) {
  const publishers = publisherModels(accounts, [], verifiedAccount);
  const packs: Row[] = [];
  const items: Row[] = [];
  const choices: Row[] = [];
  let seq = 0;
  const nextId = () => `68b00000000000000000${String((seq += 1)).padStart(4, '0')}`;

  const withItems = (pack: Row) => ({
    ...pack,
    items: items.filter((i) => i.packId === pack.id).sort((a, b) => (a.position as number) - (b.position as number)),
  });
  type Order = Record<string, 'asc' | 'desc'>;
  const compare = (a: unknown, b: unknown): number => {
    if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
    if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
    return (a as number) - (b as number);
  };
  /** Un tri sur une clé, ou sur plusieurs dans l'ordre donné (`orderBy: [{ reviewedAt: 'asc' }, { id: 'asc' }]`). */
  const sortBy = (rows: Row[], orderBy?: Order | readonly Order[]) => {
    const orders = (orderBy === undefined ? [] : Array.isArray(orderBy) ? orderBy : [orderBy]).map((order) => Object.entries(order)[0] as [string, 'asc' | 'desc']);
    if (orders.length === 0) return rows;
    return [...rows].sort((a, b) => orders.reduce((verdict, [key, dir]) => (verdict !== 0 ? verdict : (dir === 'asc' ? 1 : -1) * compare(a[key], b[key])), 0));
  };

  /** Une ligne de pack ne sort que par la projection demandée : un `select` qui oublie une colonne la perd ici aussi. */
  const projectPack = (pack: Row, select?: Record<string, unknown>): Row =>
    select === undefined ? withItems(pack) : (Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, withItems(pack)[key as keyof Row]])) as Row);

  const stickerPack = {
    findMany: async ({ where, orderBy, select, take }: { where?: Where; orderBy?: Order | readonly Order[]; select?: Record<string, unknown>; take?: number }) => {
      const sorted = sortBy(packs.filter((p) => matches(p, where)), orderBy);
      return sorted.slice(0, take ?? sorted.length).map((pack) => projectPack(pack, select));
    },
    findUnique: async ({ where }: { where: Where }) => {
      const found = packs.find((p) => matches(p, where));
      return found ? withItems(found) : null;
    },
    count: async ({ where }: { where: Where }) => packs.filter((p) => matches(p, where)).length,
    create: async ({ data }: { data: Record<string, unknown> & { items: { create: Record<string, unknown>[] } } }) => {
      if (packs.some((p) => p.slug === data.slug)) throw uniqueViolation();
      const { items: nested, ...rest } = data;
      const pack: Row = { reviewNote: null, installCount: 0, ...rest, id: nextId() };
      packs.push(pack);
      nested.create.forEach((item) => items.push({ zones: null, ...item, id: nextId(), packId: pack.id }));
      return withItems(pack);
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const i = packs.findIndex((p) => p.id === where.id);
      const patch = Object.fromEntries(
        Object.entries(data).map(([k, v]) =>
          v !== null && typeof v === 'object' && 'increment' in (v as object) ? [k, (packs[i][k] as number) + (v as { increment: number }).increment] : [k, v],
        ),
      );
      packs[i] = { ...packs[i], ...patch } as Row;
      return withItems(packs[i]);
    },
    updateMany: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
      const hit = packs.map((pack, i) => [pack, i] as const).filter(([pack]) => matches(pack, where));
      hit.forEach(([pack, i]) => {
        packs[i] = { ...pack, ...data } as Row;
      });
      return { count: hit.length };
    },
    delete: async ({ where }: { where: { id: string } }) => {
      const i = packs.findIndex((p) => p.id === where.id);
      const [removed] = packs.splice(i, 1);
      items.splice(0, items.length, ...items.filter((it) => it.packId !== where.id));
      return removed;
    },
  };

  const project = (row: Row, select?: Record<string, boolean>): Row =>
    select === undefined ? row : (Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, row[key]])) as Row);

  const stickerPackItem = {
    findMany: async ({ where, select, orderBy, take }: { where?: Where; select?: Record<string, boolean>; orderBy?: Record<string, 'asc' | 'desc'>; take?: number }) => {
      if (orderBy !== undefined && Object.keys(orderBy).join() !== 'id') throw new Error('double Prisma : tri d’items non modélisé');
      const hits = items.filter((i) => matches(i, where));
      const ordered = orderBy === undefined ? hits : [...hits].sort((a, b) => (a.id < b.id ? -1 : 1));
      return ordered.slice(0, take ?? ordered.length).map((row) => project(row, select));
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const i = items.findIndex((it) => it.id === where.id);
      if (i === -1) throw Object.assign(new Error('Record to update not found'), { code: 'P2025' });
      items[i] = { ...items[i], ...data } as Row;
      return items[i];
    },
  };

  const sameKey = (row: Row, userId: unknown, packSlug: unknown) => row.userId === userId && row.packSlug === packSlug;

  const userStickerPack = {
    findMany: async ({ where }: { where: Where }) => choices.filter((c) => matches(c, where)),
    findUnique: async ({ where }: { where: { userId_packSlug: { userId: string; packSlug: string } } }) =>
      choices.find((c) => sameKey(c, where.userId_packSlug.userId, where.userId_packSlug.packSlug)) ?? null,
    upsert: async ({ where, create, update }: { where: { userId_packSlug: { userId: string; packSlug: string } }; create: Row; update: Row }) => {
      const key = where.userId_packSlug;
      const i = choices.findIndex((c) => sameKey(c, key.userId, key.packSlug));
      if (i === -1) {
        const row = { ...create, id: nextId() } as Row;
        choices.push(row);
        return row;
      }
      choices[i] = { ...choices[i], ...update } as Row;
      return choices[i];
    },
    updateMany: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
      const hit = choices.map((c, i) => [c, i] as const).filter(([c]) => matches(c, where));
      hit.forEach(([c, i]) => {
        choices[i] = { ...c, ...data } as Row;
      });
      return { count: hit.length };
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      if (choices.some((c) => sameKey(c, data.userId, data.packSlug))) throw uniqueViolation();
      const row = { ...data, id: nextId() } as Row;
      choices.push(row);
      return row;
    },
  };

  return {
    prisma: { stickerPack, stickerPackItem, userStickerPack, partnerProfile: publishers.partnerProfile, user: publishers.user, adminAuditLog: publishers.adminAuditLog } as unknown as PrismaClient,
    packs,
    items,
    choices,
    profiles: publishers.profiles,
  };
}
