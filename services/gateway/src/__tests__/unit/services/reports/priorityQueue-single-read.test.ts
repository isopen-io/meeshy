/**
 * #14538 — une page de la file de modération tient en UN aller-retour.
 *
 * `priorityFirst` faisait deux `count` en parallèle puis deux `findMany` en
 * série (trois allers-retours). La page passe à un seul `aggregateRaw` :
 * `$match` traduit depuis le `where` Prisma, `$addFields` qui calcule le
 * palier et la clé de tri unifiée, `$facet` dont une branche sert la page
 * (tri palier/clé/`_id`, `$skip`/`$limit`, garde de la clé `priority`
 * présente) et l'autre compte le total (`$count`).
 *
 * Le double `aggregateRaw` ÉVALUE le pipeline reçu sur des lignes en mémoire
 * et rend l'Extended JSON de Mongo (`_id`, ids et dates en `$oid`/`$date`) :
 * un faux qui rendrait des lignes posées verdirait sur l'ordre, les filtres
 * ou le repli des identifiants. `findMany`/`count` sont espionnés et ne
 * doivent jamais être appelés. L'ordre servi est celui de #14110, inchangé.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { priorityFirst } from '../../../../services/reports/priorityQueue';

type Doc = Record<string, unknown>;

// ─── Lignes ──────────────────────────────────────────────────────────────────

const ENTITY = '507f1f77bcf86cd7994390e1';
const REPORTER = '507f1f77bcf86cd7994390e2';
const MODERATOR = '507f1f77bcf86cd7994390e3';
const ID = (suffix: string): string => `507f1f77bcf86cd799439${suffix}`;
const at = (hour: number): Date => new Date(Date.UTC(2026, 10, 2, hour));

type Fixture = Doc & { readonly id: string; readonly createdAt: Date };

function make(suffix: string, hour: number, extra: Doc = {}): Fixture {
  const row: Doc = {
    id: ID(suffix),
    createdAt: at(hour),
    updatedAt: at(hour),
    resolvedAt: null,
    status: 'pending',
    reportType: 'spam',
    reportedType: 'user',
    reportedEntityId: ENTITY,
    reporterId: REPORTER,
    moderatorId: null,
    priority: 0,
    priorityReasons: [],
    ...extra,
  };
  if (extra.priority === undefined) delete row.priority;
  return row as Fixture;
}

/** Deux urgents ouverts, trois ordinaires : l'ordre par défaut de la file. */
const FILE: readonly Fixture[] = [
  make('0a2', 11, { priority: 1 }),
  make('0b1', 12),
  make('0a1', 10, { priority: 1, status: 'under_review' }),
  make('0b2', 13),
  make('0b3', 9),
];
const [P2, O1, P1, O2, O3] = FILE.map((row) => row.id);

// ─── Double `aggregateRaw` : il évalue le pipeline, il ne le devine pas ─────

const OID_FIELDS = new Set(['_id', 'id', 'reportedEntityId', 'reporterId', 'moderatorId']);
const DATE_FIELDS = new Set(['createdAt', 'updatedAt', 'resolvedAt']);
const isDoc = (value: unknown): value is Doc =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

const hasPath = (doc: Doc, path: string): boolean =>
  path.split('.').reduce<unknown>((at, key) => (isDoc(at) ? at[key === 'id' ? '_id' : key] : undefined), doc) !== undefined;

function getPath(doc: Doc, path: string): unknown {
  return path.split('.').reduce<unknown>((at, key) => {
    if (!isDoc(at)) return undefined;
    const field = key === 'id' && !('id' in at) ? '_id' : key;
    return at[field];
  }, doc);
}

function setPath(doc: Doc, path: string, value: unknown): Doc {
  const [head, ...rest] = path.split('.');
  if (rest.length === 0) return { ...doc, [head]: value };
  return { ...doc, [head]: setPath(isDoc(doc[head]) ? doc[head] : {}, rest.join('.'), value) };
}

/** Extended JSON vers valeur comparable : `$oid`/`$date`/Date deviennent leur contenu. */
const plain = (value: unknown): unknown => {
  if (value instanceof Date) return value.getTime();
  if (isDoc(value) && '$oid' in value) return value.$oid;
  if (isDoc(value) && '$date' in value) return Date.parse(String(value.$date));
  return value;
};

const rank = (value: unknown): number => {
  const valueUnwrapped = plain(value);
  if (value === undefined || valueUnwrapped === null) return 0;
  if (typeof valueUnwrapped === 'number') return 1;
  if (typeof valueUnwrapped === 'string') return 2;
  return 3;
};

/** Ordre BSON : null/absent d'abord, puis nombres (dates en ms), puis chaînes. */
function comparePlain(left: unknown, right: unknown): number {
  const [leftRank, rightRank] = [rank(left), rank(right)];
  if (leftRank !== rightRank) return leftRank < rightRank ? -1 : 1;
  const [a, b] = [plain(left), plain(right)];
  if (a === b) return 0;
  return (a as number | string) < (b as number | string) ? -1 : 1;
}

const typeOf = (value: unknown): string => {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'date';
  if (typeof value === 'number') return 'int';
  return typeof value === 'boolean' ? 'bool' : typeof value;
};

function evaluate(expression: unknown, doc: Doc): unknown {
  if (typeof expression === 'string') {
    if (expression === '$$ROOT' || expression === '$$CURRENT') return doc;
    return expression.startsWith('$') ? getPath(doc, expression.slice(1)) : expression;
  }
  if (Array.isArray(expression)) return expression.map((item) => evaluate(item, doc));
  if (!isDoc(expression)) return expression;
  const [name] = Object.keys(expression);
  if (name?.startsWith('$')) {
    const operand = expression[name];
    switch (name) {
      case '$literal': return operand;
      case '$cond': {
        const parts = Array.isArray(operand)
          ? operand
          : [operand.if, operand.then, operand.else];
        return evaluate(parts[0], doc) ? evaluate(parts[1], doc) : evaluate(parts[2], doc);
      }
      case '$ifNull':
        for (const candidate of operand as readonly unknown[]) {
          const value = evaluate(candidate, doc);
          if (value !== null && value !== undefined) return value;
        }
        return undefined;
      case '$switch': {
        const spec = operand as Doc;
        const branch = (spec.branches as readonly Doc[]).find((candidate) => evaluate(candidate.case, doc));
        return evaluate(branch?.then ?? spec.default, doc);
      }
      case '$and': return (operand as readonly unknown[]).every((item) => Boolean(evaluate(item, doc)));
      case '$or': return (operand as readonly unknown[]).some((item) => Boolean(evaluate(item, doc)));
      case '$not': return !evaluate(Array.isArray(operand) ? operand[0] : operand, doc);
      case '$eq': return comparePlain(evaluate((operand as readonly unknown[])[0], doc), evaluate((operand as readonly unknown[])[1], doc)) === 0;
      case '$ne': return comparePlain(evaluate((operand as readonly unknown[])[0], doc), evaluate((operand as readonly unknown[])[1], doc)) !== 0;
      case '$gt': return comparePlain(evaluate((operand as readonly unknown[])[0], doc), evaluate((operand as readonly unknown[])[1], doc)) > 0;
      case '$gte': return comparePlain(evaluate((operand as readonly unknown[])[0], doc), evaluate((operand as readonly unknown[])[1], doc)) >= 0;
      case '$lt': return comparePlain(evaluate((operand as readonly unknown[])[0], doc), evaluate((operand as readonly unknown[])[1], doc)) < 0;
      case '$lte': return comparePlain(evaluate((operand as readonly unknown[])[0], doc), evaluate((operand as readonly unknown[])[1], doc)) <= 0;
      case '$in': return (operand as readonly unknown[])[1] instanceof Array
        ? ((operand as readonly unknown[])[1] as readonly unknown[]).some((candidate) => comparePlain(evaluate((operand as readonly unknown[])[0], doc), evaluate(candidate, doc)) === 0)
        : false;
      case '$exists': {
        // Premier argument : un CHEMIN de champ littéral, pas une valeur à évaluer.
        const [path, wanted] = operand as readonly unknown[];
        return hasPath(doc, String(path).replace(/^\$/, '')) === Boolean(wanted);
      }
      case '$type': return typeOf(evaluate(operand, doc));
      case '$dateToLong': {
        const value = evaluate(operand, doc);
        return value instanceof Date ? value.getTime() : typeof value === 'number' ? value : null;
      }
      case '$toLong': {
        const value = evaluate(operand, doc);
        return value instanceof Date ? value.getTime() : typeof value === 'number' ? value : null;
      }
      case '$toString': {
        const value = evaluate(operand, doc);
        return value instanceof Date ? value.toISOString() : String(value);
      }
      case '$multiply': return (operand as readonly unknown[]).reduce<number>((acc, item) => acc * Number(evaluate(item, doc)), 1);
      case '$add': return (operand as readonly unknown[]).reduce<number>((acc, item) => acc + Number(evaluate(item, doc)), 0);
      case '$subtract': return Number(evaluate((operand as readonly unknown[])[0], doc)) - Number(evaluate((operand as readonly unknown[])[1], doc));
      default: throw new Error(`expression non évaluée : ${name}`);
    }
  }
  return Object.fromEntries(
    Object.entries(expression).flatMap(([key, value]) => {
      const evaluated = evaluate(value, doc);
      return evaluated === undefined ? [] : [[key, evaluated]];
    }),
  );
}

function matchesField(doc: Doc, field: string, condition: unknown): boolean {
  if (isDoc(condition) && Object.keys(condition).some((key) => key.startsWith('$'))) {
    return Object.entries(condition).every(([operator, operand]) => {
      const value = getPath(doc, field);
      switch (operator) {
        case '$eq': return operand === null ? value === null || value === undefined : comparePlain(value, operand) === 0;
        case '$ne': return operand === null ? value !== null && value !== undefined : comparePlain(value, operand) !== 0;
        case '$gt': return comparePlain(value, operand) > 0;
        case '$gte': return comparePlain(value, operand) >= 0;
        case '$lt': return comparePlain(value, operand) < 0;
        case '$lte': return comparePlain(value, operand) <= 0;
        case '$in': return (operand as readonly unknown[]).some((candidate) => candidate === null ? value === null || value === undefined : comparePlain(value, candidate) === 0);
        case '$nin': return !(operand as readonly unknown[]).some((candidate) => candidate === null ? value === null || value === undefined : comparePlain(value, candidate) === 0);
        case '$exists': return hasPath(doc, field) === Boolean(operand);
        case '$type': return Array.isArray(operand) ? operand.includes(typeOf(value)) : typeOf(value) === operand;
        case '$not': return !matchesField(doc, field, operand);
        default: throw new Error(`opérateur $match non évalué : ${operator}`);
      }
    });
  }
  const value = getPath(doc, field);
  if (condition === null) return value === null || value === undefined;
  return comparePlain(value, condition) === 0;
}

function matchesFilter(doc: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([field, condition]) => {
    if (field === '$and') return (condition as readonly Doc[]).every((branch) => matchesFilter(doc, branch));
    if (field === '$or') return (condition as readonly Doc[]).some((branch) => matchesFilter(doc, branch));
    if (field === '$nor') return !(condition as readonly Doc[]).some((branch) => matchesFilter(doc, branch));
    if (field === '$expr') return Boolean(evaluate(condition, doc));
    return matchesField(doc, field, condition);
  });
}

function projectRow(row: Doc, spec: Doc): Doc {
  const inclusions = Object.entries(spec).filter(([key]) => key !== '_id' && spec[key] !== 0 && spec[key] !== false);
  if (inclusions.length > 0) {
    const out: Doc = {};
    if (spec._id !== 0 && spec._id !== false) out._id = row._id;
    for (const [key, wanted] of inclusions) {
      const value = wanted === 1 || wanted === true ? getPath(row, key) : evaluate(wanted, row);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  const out: Doc = { ...row };
  for (const [key, wanted] of Object.entries(spec)) {
    if (wanted === 0 || wanted === false) delete out[key];
  }
  return out;
}

function groupRows(rows: readonly Doc[], spec: Doc): Doc[] {
  if (spec._id !== null) throw new Error('seul un $group sur _id: null est évalué');
  if (rows.length === 0) return [];
  const out: Doc = { _id: null };
  for (const [name, accumulator] of Object.entries(spec)) {
    if (name === '_id') continue;
    if (isDoc(accumulator) && '$sum' in accumulator) {
      out[name] = rows.reduce<number>((acc, row) => acc + (accumulator.$sum === 1 ? 1 : Number(evaluate(accumulator.$sum, row))), 0);
    } else if (isDoc(accumulator) && '$first' in accumulator) {
      out[name] = evaluate(accumulator.$first, rows[0]);
    } else {
      throw new Error(`accumulateur non évalué : ${name}`);
    }
  }
  return [out];
}

function runStages(rows: readonly Doc[], pipeline: readonly Doc[]): Doc[] {
  return pipeline.reduce<Doc[]>((docs, stage) => {
    const [name, operand] = Object.entries(stage)[0] as [string, unknown];
    switch (name) {
      case '$match': return docs.filter((doc) => matchesFilter(doc, operand as Doc));
      case '$addFields':
      case '$set':
        return docs.map((doc) => Object.entries(operand as Doc).reduce<Doc>((next, [key, expression]) => setPath(next, key, evaluate(expression, doc)), { ...doc }));
      case '$project': return docs.map((doc) => projectRow(doc, operand as Doc));
      case '$sort':
        return [...docs].sort((left, right) =>
          Object.entries(operand as Doc).reduce<number>((verdict, [field, direction]) =>
            verdict !== 0 ? verdict : comparePlain(getPath(left, field), getPath(right, field)) * (direction as number), 0));
      case '$skip': return docs.slice(operand as number);
      case '$limit': return docs.slice(0, operand as number);
      case '$facet':
        return [Object.fromEntries(Object.entries(operand as Record<string, readonly Doc[]>).map(([branch, branchStages]) => [branch, runStages(docs, branchStages)]))];
      case '$count': return docs.length === 0 ? [] : [{ [String(operand)]: docs.length }];
      case '$group': return groupRows(docs, operand as Doc);
      case '$replaceRoot': return docs.map((doc) => evaluate((operand as Doc).newRoot, doc) as Doc);
      case '$unwind': {
        const path = String(operand).replace(/^\$/, '');
        return docs.flatMap((doc) => {
          const value = getPath(doc, path);
          return Array.isArray(value) ? value.map((item) => setPath(doc, path, item)) : [doc];
        });
      }
      default: throw new Error(`étape non évaluée : ${name}`);
    }
  }, [...rows]);
}

/** Ce que Prisma rend : `_id` et ids en `$oid`, dates en `$date`. */
function toExtended(value: unknown, key?: string): unknown {
  if (value instanceof Date) return { $date: value.toISOString() };
  if (Array.isArray(value)) return value.map((item) => toExtended(item));
  if (isDoc(value)) {
    if (key !== undefined && OID_FIELDS.has(key) && typeof value === 'string') return { $oid: value };
    if (key !== undefined && DATE_FIELDS.has(key) && value instanceof Date) return { $date: value.toISOString() };
    return Object.fromEntries(Object.entries(value).map(([child, childValue]) => [child, toExtended(childValue, child)]));
  }
  if (key !== undefined && OID_FIELDS.has(key) && typeof value === 'string') return { $oid: value };
  if (key !== undefined && DATE_FIELDS.has(key) && value instanceof Date) return { $date: value.toISOString() };
  return value;
}

const toMongoDoc = (row: Fixture): Doc => {
  const { id, ...rest } = row;
  return { _id: id, ...rest };
};

function queueFor(rows: readonly Fixture[]) {
  const aggregateRaw = jest.fn(async ({ pipeline }: { readonly pipeline: readonly Doc[] }) =>
    runStages(rows.map(toMongoDoc), pipeline).map((doc) => toExtended(doc)));
  return {
    aggregateRaw,
    findMany: jest.fn(async () => []),
    count: jest.fn(async () => 0),
  };
}

type PageArgs = { readonly where?: Doc; readonly orderBy: Doc; readonly skip?: number; readonly take?: number };

async function serve(rows: readonly Fixture[], args: PageArgs) {
  const db = queueFor(rows);
  const result = await priorityFirst(db as never, args as never);
  return { ...result, db };
}

const idsOf = (rows: readonly Doc[]): string[] => rows.map((row) => row.id as string);

function expectSingleRead(db: ReturnType<typeof queueFor>): void {
  expect(db.aggregateRaw).toHaveBeenCalledTimes(1);
  expect(db.findMany).not.toHaveBeenCalled();
  expect(db.count).not.toHaveBeenCalled();
}

// ─── Ordre ───────────────────────────────────────────────────────────────────

describe('priorityFirst — une page, un aller-retour (#14538)', () => {
  it('lit la page en un seul aggregateRaw, urgents anciens d’abord', async () => {
    const { rows, total, db } = await serve(FILE, { orderBy: { createdAt: 'desc' } });
    expect(idsOf(rows)).toEqual([P1, P2, O2, O1, O3]);
    expect(total).toBe(5);
    expectSingleRead(db);
  });

  it.each([
    [{ createdAt: 'desc' }, [P1, P2, O2, O1, O3]],
    [{ createdAt: 'asc' }, [P1, P2, O3, O1, O2]],
    [{ updatedAt: 'asc' }, [P1, P2, O3, O1, O2]],
    [{ resolvedAt: 'desc' }, [P1, P2, O2, O1, O3]],
  ] as const)('le palier prioritaire reste la première clé, tri demandé %j', async (orderBy, expected) => {
    const { rows, db } = await serve(FILE, { orderBy: { ...orderBy } });
    expect(idsOf(rows)).toEqual([...expected]);
    expectSingleRead(db);
  });

  it('un prioritaire CLOS suit le tri demandé, il ne passe pas en tête', async () => {
    const closed = make('0c1', 12, { priority: 1, status: 'resolved', resolvedAt: at(14) });
    const { rows, total, db } = await serve(
      [make('0a1', 10, { priority: 1 }), closed, make('0b1', 13), make('0b3', 9)],
      { orderBy: { createdAt: 'desc' } },
    );
    expect(idsOf(rows)).toEqual([ID('0a1'), ID('0b1'), ID('0c1'), ID('0b3')]);
    expect(total).toBe(4);
    expectSingleRead(db);
  });

  it('priority 2 est urgent, priority 0 est ordinaire', async () => {
    const { rows } = await serve(
      [make('0b1', 12), make('0a1', 10, { priority: 2 }), make('0b2', 13, { priority: 0 })],
      { orderBy: { createdAt: 'desc' } },
    );
    expect(idsOf(rows)).toEqual([ID('0a1'), ID('0b2'), ID('0b1')]);
  });

  it('les ordinaires suivent updatedAt, dans les deux sens', async () => {
    const rows = [
      make('0b1', 12, { updatedAt: at(20) }),
      make('0b2', 13, { updatedAt: at(8) }),
      make('0b3', 9, { updatedAt: at(15) }),
      make('0a1', 10, { priority: 1, updatedAt: at(23) }),
    ];
    const asc = await serve(rows, { orderBy: { updatedAt: 'asc' } });
    expect(idsOf(asc.rows)).toEqual([ID('0a1'), ID('0b2'), ID('0b3'), ID('0b1')]);
    const desc = await serve(rows, { orderBy: { updatedAt: 'desc' } });
    expect(idsOf(desc.rows)).toEqual([ID('0a1'), ID('0b1'), ID('0b3'), ID('0b2')]);
  });

  it('resolvedAt desc : les non-nuls décroissants, les nulls en dernier', async () => {
    const rows = [
      make('0b1', 12, { status: 'resolved', resolvedAt: at(18) }),
      make('0b2', 13, { resolvedAt: null }),
      make('0b3', 9, { status: 'resolved', resolvedAt: at(21) }),
      make('0a1', 10, { priority: 1 }),
    ];
    const { rows: served, db } = await serve(rows, { orderBy: { resolvedAt: 'desc' } });
    expect(idsOf(served)).toEqual([ID('0a1'), ID('0b3'), ID('0b1'), ID('0b2')]);
    expectSingleRead(db);
  });

  it('resolvedAt asc : les nulls d’abord, puis les dates croissantes', async () => {
    const rows = [
      make('0b1', 12, { status: 'resolved', resolvedAt: at(18) }),
      make('0b2', 13, { resolvedAt: null }),
      make('0b3', 9, { status: 'resolved', resolvedAt: at(21) }),
    ];
    const { rows: served } = await serve(rows, { orderBy: { resolvedAt: 'asc' } });
    expect(idsOf(served)).toEqual([ID('0b2'), ID('0b1'), ID('0b3')]);
  });

  it('l’id départage les égalités, y compris en desc', async () => {
    const rows = [
      make('0b2', 12),
      make('0a2', 10, { priority: 1 }),
      make('0b1', 12),
      make('0a1', 10, { priority: 1 }),
    ];
    const { rows: served } = await serve(rows, { orderBy: { createdAt: 'desc' } });
    expect(idsOf(served)).toEqual([ID('0a1'), ID('0a2'), ID('0b1'), ID('0b2')]);
  });
});

// ─── Pagination ──────────────────────────────────────────────────────────────

describe('priorityFirst — pagination sur l’ordre unifié', () => {
  it('une page qui chevauche les deux paliers ne perd ni ne double personne', async () => {
    const first = await serve(FILE, { orderBy: { createdAt: 'desc' }, skip: 1, take: 2 });
    expect(idsOf(first.rows)).toEqual([P2, O2]);
    expect(first.total).toBe(5);
    const second = await serve(FILE, { orderBy: { createdAt: 'desc' }, skip: 3, take: 2 });
    expect(idsOf(second.rows)).toEqual([O1, O3]);
    const all = [...idsOf(first.rows), ...idsOf(second.rows)];
    expect(new Set(all).size).toBe(4);
    expectSingleRead(first.db);
  });

  it('skip au-delà du total : page vide, total intact', async () => {
    const { rows, total, db } = await serve(FILE, { orderBy: { createdAt: 'desc' }, skip: 99, take: 20 });
    expect(rows).toEqual([]);
    expect(total).toBe(5);
    expectSingleRead(db);
  });

  it('sans skip ni take, toute la file filtrée est servie', async () => {
    const { rows, total } = await serve(FILE, { orderBy: { createdAt: 'desc' } });
    expect(rows).toHaveLength(5);
    expect(total).toBe(5);
  });

  it('la borne vit dans le pipeline : $skip et $limit portent skip et take', async () => {
    const { db } = await serve(FILE, { orderBy: { createdAt: 'desc' }, skip: 1, take: 2 });
    const [[{ pipeline }]] = db.aggregateRaw.mock.calls as unknown as Array<[{ pipeline: Doc[] }]>;
    const seen: Doc[] = [];
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (isDoc(value)) {
        seen.push(value);
        Object.values(value).forEach(walk);
      }
    };
    walk(pipeline);
    expect(seen).toContainEqual({ $skip: 1 });
    expect(seen).toContainEqual({ $limit: 2 });
  });

  it('une seule $facet : une branche $count pour le total, une branche triée pour la page', async () => {
    const { db } = await serve(FILE, { orderBy: { createdAt: 'desc' }, skip: 0, take: 20 });
    const [[{ pipeline }]] = db.aggregateRaw.mock.calls as unknown as Array<[{ pipeline: Doc[] }]>;
    const facets = pipeline.filter((stage) => '$facet' in stage);
    expect(facets).toHaveLength(1);
    const branches = Object.values(facets[0].$facet as Record<string, readonly Doc[]>);
    expect(branches.some((stages) => stages.some((stage) => '$count' in stage))).toBe(true);
    expect(branches.some((stages) => stages.some((stage) => '$sort' in stage))).toBe(true);
  });
});

// ─── Filtres ─────────────────────────────────────────────────────────────────

describe('priorityFirst — les filtres existants, traduits', () => {
  it('status seul : seules les lignes de ce statut, urgents ouverts en tête', async () => {
    const rows = [
      make('0a1', 10, { priority: 1, status: 'pending' }),
      make('0a2', 11, { priority: 1, status: 'under_review' }),
      make('0b1', 12, { status: 'pending' }),
      make('0c1', 13, { status: 'resolved', resolvedAt: at(14) }),
    ];
    const { rows: served, total } = await serve(rows, { where: { status: 'pending' }, orderBy: { createdAt: 'desc' } });
    expect(idsOf(served)).toEqual([ID('0a1'), ID('0b1')]);
    expect(total).toBe(2);
  });

  it('status in [under_review, pending] : la forme du modérateur', async () => {
    const rows = [
      make('0a1', 10, { priority: 1, status: 'pending', moderatorId: MODERATOR }),
      make('0b1', 12, { status: 'under_review', moderatorId: MODERATOR }),
      make('0b2', 13, { status: 'pending', moderatorId: null }),
      make('0c1', 14, { status: 'resolved', moderatorId: MODERATOR, resolvedAt: at(15) }),
    ];
    const { rows: served, total } = await serve(rows, {
      where: { moderatorId: MODERATOR, status: { in: ['under_review', 'pending'] } },
      orderBy: { createdAt: 'desc' },
    });
    expect(idsOf(served)).toEqual([ID('0a1'), ID('0b1')]);
    expect(total).toBe(2);
  });

  it('types, entité et signalant : égalités simples', async () => {
    const rows = [
      make('0a1', 10, { priority: 1, reportType: 'spam', reportedType: 'user', reportedEntityId: ENTITY, reporterId: REPORTER }),
      make('0b1', 12, { reportType: 'spam', reportedType: 'message', reportedEntityId: ENTITY }),
      make('0b2', 13, { reportType: 'harassment', reportedType: 'user', reportedEntityId: ENTITY }),
    ];
    const byType = await serve(rows, {
      where: { reportedType: 'user', reportType: 'spam', reportedEntityId: ENTITY, reporterId: REPORTER },
      orderBy: { createdAt: 'desc' },
    });
    expect(idsOf(byType.rows)).toEqual([ID('0a1')]);
    expect(byType.total).toBe(1);
  });

  it('moderatorId null : les non-assignés seulement', async () => {
    const rows = [
      make('0a1', 10, { priority: 1, moderatorId: null }),
      make('0b1', 12, { moderatorId: MODERATOR }),
      make('0b2', 13, { moderatorId: null }),
    ];
    const { rows: served, total } = await serve(rows, { where: { moderatorId: null }, orderBy: { createdAt: 'desc' } });
    expect(idsOf(served)).toEqual([ID('0a1'), ID('0b2')]);
    expect(total).toBe(2);
  });

  it('bornes createdAt gte/lte, bornes incluses', async () => {
    const rows = [make('0a1', 10, { priority: 1 }), make('0b1', 12), make('0b2', 13), make('0b3', 9)];
    const { rows: served, total } = await serve(rows, {
      where: { createdAt: { gte: at(10), lte: at(12) } },
      orderBy: { createdAt: 'desc' },
    });
    expect(idsOf(served)).toEqual([ID('0a1'), ID('0b1')]);
    expect(total).toBe(2);
  });
});

// ─── Clé `priority` absente (#23683) et forme rendue ────────────────────────

describe('priorityFirst — la ligne sans la clé `priority` (#23683)', () => {
  it('absente des deux paliers, mais comptée dans le total', async () => {
    const rows = [
      make('0a1', 10, { priority: 1 }),
      make('0b1', 12),
      make('0b2', 8, { priority: undefined }),
    ];
    const { rows: served, total, db } = await serve(rows, { orderBy: { createdAt: 'desc' } });
    expect(idsOf(served)).toEqual([ID('0a1'), ID('0b1')]);
    expect(total).toBe(3);
    expectSingleRead(db);
  });

  it('la clé posée à 0 la range parmi les ordinaires', async () => {
    const { rows: served } = await serve(
      [make('0a1', 10, { priority: 1 }), make('0b1', 12), make('0b2', 8, { priority: 0 })],
      { orderBy: { createdAt: 'desc' } },
    );
    expect(idsOf(served)).toEqual([ID('0a1'), ID('0b1'), ID('0b2')]);
  });

  it('rend les lignes en forme Prisma : id, dates et ids en clair, sans champ calculé', async () => {
    const rows = [make('0a1', 10, { priority: 1, status: 'under_review', moderatorId: MODERATOR })];
    const { rows: served, db } = await serve(rows, { orderBy: { createdAt: 'desc' } });
    expect(served).toEqual(rows);
    expect(served[0]).not.toHaveProperty('_id');
    expectSingleRead(db);
  });
});

// ─── Erreurs et refus ────────────────────────────────────────────────────────

describe('priorityFirst — erreurs et formes inconnues', () => {
  it('un aggregateRaw en échec se propage, sans repli findMany/count', async () => {
    const db = {
      aggregateRaw: jest.fn(async () => { throw new Error('boom'); }),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
    };
    await expect(priorityFirst(db as never, { orderBy: { createdAt: 'desc' } } as never)).rejects.toThrow('boom');
    expect(db.aggregateRaw).toHaveBeenCalledTimes(1);
    expect(db.findMany).not.toHaveBeenCalled();
    expect(db.count).not.toHaveBeenCalled();
  });

  it('file vide : page vide et total 0, en un aller-retour', async () => {
    const { rows, total, db } = await serve([], { orderBy: { createdAt: 'desc' } });
    expect(rows).toEqual([]);
    expect(total).toBe(0);
    expectSingleRead(db);
  });

  it.each([
    ['opérateur gt sur priority', { priority: { gt: 1 } }],
    ['status not', { status: { not: 'pending' } }],
    ['connecteur OR', { OR: [{ status: 'pending' }] }],
    ['createdAt gt', { createdAt: { gt: at(10) } }],
    ['reporterId in', { reporterId: { in: [REPORTER] } }],
    ['champ hors whitelist', { secretField: 'x' }],
    ['status in non-tableau', { status: { in: 'pending' } }],
  ])('un where inconnu est refusé, pas traduit à l’aveugle : %s', async (_label, where) => {
    const db = queueFor(FILE);
    await expect(priorityFirst(db as never, { where, orderBy: { createdAt: 'desc' } } as never)).rejects.toThrow();
    expect(db.aggregateRaw).not.toHaveBeenCalled();
  });

  it.each([
    ['clé de tri hors whitelist', { reporterId: 'asc' }],
    ['tri sur priority', { priority: 'desc' }],
    ['sens de tri inconnu', { createdAt: 'ascending' }],
  ])('un orderBy inconnu est refusé : %s', async (_label, orderBy) => {
    const db = queueFor(FILE);
    await expect(priorityFirst(db as never, { orderBy } as never)).rejects.toThrow();
    expect(db.aggregateRaw).not.toHaveBeenCalled();
  });
});
