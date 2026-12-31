/**
 * #16696 — **une adhésion à une communauté n'existe qu'en une ligne par personne.**
 *
 * `CommunityMember` n'avait pas d'index unique sur `(communityId, userId)` : deux
 * admissions concurrentes de la même paire créaient deux lignes, et un retrait
 * sur l'une laissait l'autre active. Le témoin exécute le FICHIER mongosh lui-même,
 * dans un contexte isolé, contre une base simulée qui évalue de vrais pipelines
 * d'agrégation et refuse un index unique sur des doublons (E11000) ; et il lit
 * `schema.prisma`, pour que le schéma et la migration déclarent la même unicité.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const ROOT = resolve(__dirname, '../../../../../../packages/shared/prisma');
const SCRIPT = resolve(ROOT, 'migrations/2026-12-30-community-member-unique-pair.mongodb.js');
const SCHEMA = resolve(ROOT, 'schema.prisma');

const UNIQUE_NAME = 'CommunityMember_communityId_userId_key';
const LEGACY_NAME = 'CommunityMember_communityId_userId_idx';
const PAIR_KEY = { communityId: 1, userId: 1 };

type Doc = {
  _id: string;
  communityId: string;
  userId: string;
  joinedAt: Date;
  role: string;
  isActive: boolean;
  leftAt: Date | null;
  joinedVia?: string;
};

type Index = {
  readonly name: string;
  readonly key: Record<string, number>;
  readonly unique?: boolean;
};

const BASE_INDEXES: readonly Index[] = [
  { name: '_id_', key: { _id: 1 } },
  { name: 'CommunityMember_communityId_isActive_joinedAt_idx', key: { communityId: 1, isActive: 1, joinedAt: 1 } },
  { name: 'CommunityMember_userId_isActive_idx', key: { userId: 1, isActive: 1 } },
  { name: LEGACY_NAME, key: PAIR_KEY },
];

const doc = (
  id: string,
  communityId: string,
  userId: string,
  joinedAt: string,
  isActive: boolean,
  role = 'member',
  extra: Partial<Doc> = {},
): Doc => ({
  _id: id,
  communityId,
  userId,
  joinedAt: new Date(joinedAt),
  role,
  isActive,
  leftAt: isActive ? null : new Date('2026-03-01T00:00:00Z'),
  ...extra,
});

const getPath = (value: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((current, part) => (current as Record<string, unknown> | null)?.[part], value);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

const deepEqual = (a: unknown, b: unknown): boolean => {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return JSON.stringify(a) === JSON.stringify(b);
};

const compareValues = (a: unknown, b: unknown): number => {
  const left = a instanceof Date ? a.getTime() : a;
  const right = b instanceof Date ? b.getTime() : b;
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  return String(left) < String(right) ? -1 : String(left) > String(right) ? 1 : 0;
};

function matchValue(actual: unknown, condition: unknown): boolean {
  if (isPlainObject(condition) && Object.keys(condition).some((key) => key.startsWith('$'))) {
    return Object.entries(condition).every(([operator, expected]) => {
      switch (operator) {
        case '$gt':
          return compareValues(actual, expected) > 0;
        case '$gte':
          return compareValues(actual, expected) >= 0;
        case '$lt':
          return compareValues(actual, expected) < 0;
        case '$lte':
          return compareValues(actual, expected) <= 0;
        case '$eq':
          return deepEqual(actual, expected);
        case '$ne':
          return !deepEqual(actual, expected);
        case '$in':
          return Array.isArray(expected) && expected.some((candidate) => deepEqual(actual, candidate));
        case '$nin':
          return Array.isArray(expected) && !expected.some((candidate) => deepEqual(actual, candidate));
        case '$exists':
          return (actual !== undefined) === Boolean(expected);
        default:
          return false;
      }
    });
  }
  return deepEqual(actual, condition);
}

function matchDoc(document: Record<string, unknown>, query: Record<string, unknown>): boolean {
  return Object.entries(query).every(([key, condition]) => {
    if (key === '$and') return Array.isArray(condition) && condition.every((sub) => matchDoc(document, sub as Record<string, unknown>));
    if (key === '$or') return Array.isArray(condition) && condition.some((sub) => matchDoc(document, sub as Record<string, unknown>));
    return matchValue(getPath(document, key), condition);
  });
}

function evaluate(expression: unknown, document: Record<string, unknown>): unknown {
  if (typeof expression === 'string') {
    if (expression === '$$ROOT') return document;
    if (expression.startsWith('$')) return getPath(document, expression.slice(1));
    return expression;
  }
  if (Array.isArray(expression)) return expression.map((item) => evaluate(item, document));
  if (!isPlainObject(expression)) return expression;
  if ('$cond' in expression) {
    const cond = expression.$cond as unknown;
    const [test, whenTrue, whenFalse] = Array.isArray(cond)
      ? cond
      : [cond && (cond as Record<string, unknown>).if, cond && (cond as Record<string, unknown>).then, cond && (cond as Record<string, unknown>).else];
    return evaluate(test, document) ? evaluate(whenTrue, document) : evaluate(whenFalse, document);
  }
  if ('$literal' in expression) return expression.$literal;
  if ('$eq' in expression) {
    const [a, b] = expression.$eq as [unknown, unknown];
    return deepEqual(evaluate(a, document), evaluate(b, document));
  }
  if ('$gt' in expression) {
    const [a, b] = expression.$gt as [unknown, unknown];
    return compareValues(evaluate(a, document), evaluate(b, document)) > 0;
  }
  if ('$sum' in expression) {
    const value = evaluate(expression.$sum, document);
    return typeof value === 'number' ? value : value === true ? 1 : 0;
  }
  if ('$toInt' in expression) return Number(evaluate(expression.$toInt, document));
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(expression)) result[key] = evaluate(value, document);
  return result;
}

function applyGroup(documents: readonly Record<string, unknown>[], spec: Record<string, unknown>): Record<string, unknown>[] {
  const groups = new Map<string, { _id: unknown; accumulators: Record<string, { op: string; arg: unknown; value: unknown }> }>();
  for (const document of documents) {
    const idValue = evaluate(spec._id, document);
    const groupKey = JSON.stringify(idValue);
    let group = groups.get(groupKey);
    if (!group) {
      group = { _id: idValue, accumulators: {} };
      for (const [field, accumulator] of Object.entries(spec)) {
        if (field === '_id') continue;
        const [op, arg] = Object.entries(accumulator as Record<string, unknown>)[0] ?? [];
        group.accumulators[field] = { op, arg, value: op === '$push' ? [] : op === '$sum' ? 0 : undefined };
      }
      groups.set(groupKey, group);
    }
    for (const accumulator of Object.values(group.accumulators)) {
      if (accumulator.op === '$sum') {
        const added = accumulator.arg === 1 ? 1 : evaluate(accumulator.arg, document);
        accumulator.value = (accumulator.value as number) + (typeof added === 'number' ? added : added === true ? 1 : 0);
      } else if (accumulator.op === '$push') {
        (accumulator.value as unknown[]).push(evaluate(accumulator.arg, document));
      } else if (accumulator.op === '$max') {
        const value = evaluate(accumulator.arg, document);
        if (accumulator.value === undefined || compareValues(value, accumulator.value) > 0) accumulator.value = value;
      } else if (accumulator.op === '$min') {
        const value = evaluate(accumulator.arg, document);
        if (accumulator.value === undefined || compareValues(value, accumulator.value) < 0) accumulator.value = value;
      } else if (accumulator.op === '$first') {
        if (accumulator.value === undefined) accumulator.value = evaluate(accumulator.arg, document);
      } else if (accumulator.op === '$last') {
        accumulator.value = evaluate(accumulator.arg, document);
      }
    }
  }
  return [...groups.values()].map((group) => ({
    _id: group._id,
    ...Object.fromEntries(Object.entries(group.accumulators).map(([field, accumulator]) => [field, accumulator.value])),
  }));
}

function applyPipeline(documents: readonly Record<string, unknown>[], pipeline: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  let current: readonly Record<string, unknown>[] = documents;
  for (const stage of pipeline) {
    const [operator, spec] = Object.entries(stage)[0] ?? [];
    if (operator === '$group') {
      current = applyGroup(current, spec as Record<string, unknown>);
    } else if (operator === '$match') {
      current = current.filter((document) => matchDoc(document, spec as Record<string, unknown>));
    } else if (operator === '$sort') {
      const entries = Object.entries(spec as Record<string, number>);
      current = [...current].sort((a, b) => {
        for (const [field, direction] of entries) {
          const compared = compareValues(getPath(a, field), getPath(b, field));
          if (compared !== 0) return direction < 0 ? -compared : compared;
        }
        return 0;
      });
    } else if (operator === '$limit') {
      current = current.slice(0, spec as number);
    } else if (operator === '$skip') {
      current = current.slice(spec as number);
    } else if (operator === '$count') {
      current = [{ [spec as string]: current.length }];
    } else if (operator === '$unwind') {
      const field = typeof spec === 'string' ? spec.replace(/^\$/, '') : ((spec as Record<string, unknown>).path as string).replace(/^\$/, '');
      current = current.flatMap((document) => {
        const values = getPath(document, field);
        return Array.isArray(values) ? values.map((value) => ({ ...document, [field]: value })) : [];
      });
    } else if (operator === '$addFields') {
      current = current.map((document) => ({
        ...document,
        ...Object.fromEntries(Object.entries(spec as Record<string, unknown>).map(([field, expression]) => [field, evaluate(expression, document)])),
      }));
    }
    // $project et autres stages non attendus : laissé tel quel pour ne pas masquer un échec.
  }
  return [...current];
}

const fakeDatabase = (seedDocs: readonly Doc[], seedIndexes: readonly Index[] = BASE_INDEXES) => {
  const state = {
    documents: [...seedDocs],
    indexes: new Map<string, Index[]>([['CommunityMember', [...seedIndexes]]]),
  };
  const journal: string[] = [];
  const collectionOf = (name: string) => ({
    getIndexes: () => [...(state.indexes.get(name) ?? [])],
    createIndex: (key: Record<string, number>, options: { name: string; unique?: boolean }) => {
      journal.push(`create ${name}.${options.name}`);
      if (options.unique) {
        const seen = new Set<string>();
        for (const document of state.documents) {
          const signature = JSON.stringify(Object.keys(key).map((field) => (document as unknown as Record<string, unknown>)[field]));
          if (seen.has(signature)) throw new Error('E11000 duplicate key error collection: meeshy.CommunityMember');
          seen.add(signature);
        }
      }
      state.indexes.set(name, [...(state.indexes.get(name) ?? []), { key, ...options }]);
      return options.name;
    },
    dropIndex: (indexName: string) => {
      journal.push(`drop ${name}.${indexName}`);
      if (!(state.indexes.get(name) ?? []).some((index) => index.name === indexName)) throw new Error(`index not found: ${indexName}`);
      state.indexes.set(name, (state.indexes.get(name) ?? []).filter((index) => index.name !== indexName));
    },
    aggregate: (pipeline: readonly Record<string, unknown>[]) => {
      journal.push(`aggregate ${name}`);
      return { toArray: () => applyPipeline(state.documents as unknown as Record<string, unknown>[], pipeline) };
    },
    find: (query: Record<string, unknown> = {}) => ({
      toArray: () => state.documents.filter((document) => matchDoc(document as unknown as Record<string, unknown>, query)).map((document) => ({ ...document })),
    }),
    findOne: (query: Record<string, unknown> = {}) =>
      state.documents.find((document) => matchDoc(document as unknown as Record<string, unknown>, query)) ?? null,
    countDocuments: (query: Record<string, unknown> = {}) =>
      state.documents.filter((document) => matchDoc(document as unknown as Record<string, unknown>, query)).length,
    deleteMany: (filter: Record<string, unknown>) => {
      journal.push(`deleteMany ${name}`);
      const before = state.documents.length;
      for (let i = state.documents.length - 1; i >= 0; i -= 1) {
        if (matchDoc(state.documents[i] as unknown as Record<string, unknown>, filter)) state.documents.splice(i, 1);
      }
      return { deletedCount: before - state.documents.length };
    },
    deleteOne: (filter: Record<string, unknown>) => {
      journal.push(`deleteOne ${name}`);
      const index = state.documents.findIndex((document) => matchDoc(document as unknown as Record<string, unknown>, filter));
      if (index === -1) return { deletedCount: 0 };
      state.documents.splice(index, 1);
      return { deletedCount: 1 };
    },
    updateOne: (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      journal.push(`updateOne ${name}`);
      const target = state.documents.find((document) => matchDoc(document as unknown as Record<string, unknown>, filter));
      if (!target) return { modifiedCount: 0 };
      Object.assign(target, (update.$set as Record<string, unknown>) ?? update);
      return { modifiedCount: 1 };
    },
    updateMany: (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      journal.push(`updateMany ${name}`);
      let modified = 0;
      for (const target of state.documents) {
        if (matchDoc(target as unknown as Record<string, unknown>, filter)) {
          Object.assign(target, (update.$set as Record<string, unknown>) ?? update);
          modified += 1;
        }
      }
      return { modifiedCount: modified };
    },
  });
  return {
    documents: state.documents,
    indexes: state.indexes,
    journal,
    db: { getCollectionNames: () => [...state.indexes.keys()], getCollection: collectionOf },
  };
};

type Database = ReturnType<typeof fakeDatabase>;

const run = (database: Database, env: Record<string, string> = {}) => {
  const printed: string[] = [];
  const quits: number[] = [];
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), {
    db: database.db,
    process: { env },
    print: (line: string) => printed.push(line),
    quit: (code: number) => quits.push(code),
    use: () => undefined,
  });
  return { printed, quits, text: printed.join('\n') };
};

const writes = (database: Database) => database.journal.filter((entry) => !entry.startsWith('aggregate'));
const pairDocs = (database: Database, communityId: string, userId: string) =>
  database.documents.filter((document) => document.communityId === communityId && document.userId === userId);
const uniqueIndex = (database: Database) =>
  (database.indexes.get('CommunityMember') ?? []).find((index) => JSON.stringify(index.key) === JSON.stringify(PAIR_KEY));

const modelBlock = (model: string) => {
  const schema = readFileSync(SCHEMA, 'utf8');
  const start = schema.indexOf(`model ${model} {`);
  return schema.slice(start, schema.indexOf('\n}', start));
};

describe('2026-12-30-community-member-unique-pair.mongodb.js', () => {
  it('deux lignes ACTIVES : la plus haute garde son rang et ses champs, l’autre est supprimée', () => {
    const database = fakeDatabase([
      doc('a-old', 'comm-1', 'user-secret-1', '2026-01-01T00:00:00Z', true, 'admin', { joinedVia: 'self' }),
      doc('b-new', 'comm-1', 'user-secret-1', '2026-02-01T00:00:00Z', true, 'member', { joinedVia: 'invited' }),
      doc('c-other', 'comm-1', 'user-2', '2026-01-15T00:00:00Z', true),
    ]);

    const { quits } = run(database, { APPLY: '1' });

    expect(quits).toEqual([]);
    expect(pairDocs(database, 'comm-1', 'user-secret-1')).toHaveLength(1);
    const kept = pairDocs(database, 'comm-1', 'user-secret-1')[0];
    expect(kept?._id).toBe('a-old');
    expect(kept?.role).toBe('admin');
    expect(kept?.joinedVia).toBe('self');
    expect(kept?.joinedAt.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(database.documents).toContainEqual(expect.objectContaining({ _id: 'c-other' }));
    // La mesure précède toute suppression.
    expect(database.journal.indexOf('aggregate CommunityMember')).toBeLessThan(database.journal.findIndex((entry) => entry.startsWith('delete')));
  });

  it('deux lignes ACTIVES de rangs différents : la plus HAUTE est gardée, même plus récente, et le rapport le dit', () => {
    const database = fakeDatabase([
      doc('a-old', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', true, 'member'),
      doc('b-new', 'comm-1', 'user-1', '2026-02-01T00:00:00Z', true, 'admin'),
    ]);

    const { quits, text } = run(database, { APPLY: '1' });

    expect(quits).toEqual([]);
    expect(pairDocs(database, 'comm-1', 'user-1').map(({ _id, role }) => [_id, role])).toEqual([['b-new', 'admin']]);
    expect(text).toContain('Rangs différents entre lignes actives, le plus haut est gardé (1)');
    expect(text).toContain('  = b-new : admin');
  });

  it('à rang égal, l’active la plus ancienne ; au même joinedAt, le plus petit _id', () => {
    const database = fakeDatabase([
      doc('b-new', 'comm-1', 'user-1', '2026-02-01T00:00:00Z', true, 'moderator'),
      doc('a-old', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', true, 'moderator'),
      doc('d-later-id', 'comm-1', 'user-2', '2026-01-01T00:00:00Z', true),
      doc('c-earlier-id', 'comm-1', 'user-2', '2026-01-01T00:00:00Z', true),
    ]);

    run(database, { APPLY: '1' });

    expect(database.documents.map(({ _id }) => _id)).toEqual(['a-old', 'c-earlier-id']);
  });

  it.each([['un rang inconnu', 'owner'], ['un rang absent', undefined]])(
    '%s à côté d’un autre rang : le script ne tranche pas, il sort en 2 AVANT toute écriture, même sur les autres paires',
    (_case, role) => {
      const database = fakeDatabase([
        doc('a-first', 'comm-0', 'user-0', '2026-01-01T00:00:00Z', true),
        doc('b-first', 'comm-0', 'user-0', '2026-02-01T00:00:00Z', true),
        doc('a-old', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', true, 'admin'),
        { ...doc('b-new', 'comm-1', 'user-1', '2026-02-01T00:00:00Z', true), role: role as string },
      ]);

      const { quits, text } = run(database, { APPLY: '1' });

      expect(quits).toEqual([2]);
      expect(writes(database)).toEqual([]);
      expect(text).toContain('à trancher à la main');
      expect(text).toContain('b-new');
    },
  );

  it('une ligne ACTIVE plus récente qu’une inactive plus ancienne : l’active garde la ligne', () => {
    const database = fakeDatabase([
      doc('a-old-inactive', 'comm-1', 'user-1', '2025-12-01T00:00:00Z', false, 'admin'),
      doc('b-new-active', 'comm-1', 'user-1', '2026-02-01T00:00:00Z', true, 'member'),
    ]);

    run(database, { APPLY: '1' });

    expect(pairDocs(database, 'comm-1', 'user-1').map((document) => document._id)).toEqual(['b-new-active']);
  });

  it('AUCUNE ligne active : le départ le plus RÉCENT est gardé, il prouve qu’une demande a déjà servi', () => {
    const database = fakeDatabase([
      doc('a-old', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', false, 'moderator', { leftAt: new Date('2026-02-01T00:00:00Z') }),
      doc('b-new', 'comm-1', 'user-1', '2026-02-10T00:00:00Z', false, 'member', { leftAt: new Date('2026-05-01T00:00:00Z') }),
    ]);

    run(database, { APPLY: '1' });

    expect(pairDocs(database, 'comm-1', 'user-1').map((document) => document._id)).toEqual(['b-new']);
    expect(pairDocs(database, 'comm-1', 'user-1')[0]?.leftAt?.toISOString()).toBe('2026-05-01T00:00:00.000Z');
  });

  it('un départ SANS date garde la demande close : il passe devant un départ daté', () => {
    const database = fakeDatabase([
      doc('a-dated', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', false, 'member', { leftAt: new Date('2026-05-01T00:00:00Z') }),
      doc('b-undated', 'comm-1', 'user-1', '2026-02-01T00:00:00Z', false, 'member', { leftAt: null }),
    ]);

    run(database, { APPLY: '1' });

    expect(database.documents.map(({ _id }) => _id)).toEqual(['b-undated']);
  });

  it('sans APPLY=1, la mesure ne supprime rien et ne pose pas d’index unique', () => {
    const seed = [
      doc('a-old', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', true),
      doc('b-new', 'comm-1', 'user-1', '2026-02-01T00:00:00Z', true),
    ];
    const database = fakeDatabase(seed);

    const { quits } = run(database, {});

    expect(database.documents).toHaveLength(2);
    expect(writes(database)).toEqual([]);
    expect(uniqueIndex(database)?.unique).toBeUndefined();
    expect(quits).toEqual([2]);
  });

  it('DRY_RUN=1 n’écrit rien, même avec des doublons', () => {
    const database = fakeDatabase([
      doc('a-old', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', true),
      doc('b-new', 'comm-1', 'user-1', '2026-02-01T00:00:00Z', true),
    ]);

    run(database, { DRY_RUN: '1' });

    expect(database.documents).toHaveLength(2);
    expect(writes(database)).toEqual([]);
    expect(uniqueIndex(database)?.unique).toBeUndefined();
  });

  it('mesure 0 sans doublon : APPLY=1 ne supprime rien et pose l’index unique à la place du non unique', () => {
    const database = fakeDatabase([
      doc('a-only', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', true),
      doc('b-only', 'comm-1', 'user-2', '2026-01-02T00:00:00Z', false),
    ]);

    const { quits } = run(database, { APPLY: '1' });

    expect(quits).toEqual([]);
    expect(database.documents).toHaveLength(2);
    expect(database.journal.filter((entry) => entry.startsWith('delete'))).toEqual([]);
    expect(uniqueIndex(database)).toMatchObject({ name: UNIQUE_NAME, unique: true });
    expect((database.indexes.get('CommunityMember') ?? []).map((index) => index.name)).not.toContain(LEGACY_NAME);
  });

  it('DRY_RUN=1 l’emporte sur APPLY=1', () => {
    const database = fakeDatabase([
      doc('a-old', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', true),
      doc('b-new', 'comm-1', 'user-1', '2026-02-01T00:00:00Z', true),
    ]);

    run(database, { APPLY: '1', DRY_RUN: '1' });

    expect(writes(database)).toEqual([]);
  });

  it('pose l’unique AVANT de retirer l’index simple : aucune lecture ne perd son index', () => {
    const database = fakeDatabase([doc('a-only', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', true)]);

    run(database, { APPLY: '1' });

    expect(writes(database)).toEqual([`create CommunityMember.${UNIQUE_NAME}`, `drop CommunityMember.${LEGACY_NAME}`]);
  });

  it('un doublon arrivé pendant le passage fait refuser l’unique : l’index simple reste, sortie 2', () => {
    const database = fakeDatabase([doc('a-only', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', true)]);
    const refusing = {
      ...database.db.getCollection('CommunityMember'),
      createIndex: (): string => {
        throw new Error('E11000 duplicate key error collection: meeshy.CommunityMember');
      },
    };

    const { quits, text } = run({ ...database, db: { ...database.db, getCollection: () => refusing } }, { APPLY: '1' });

    expect(quits).toEqual([2]);
    expect(text).toContain('E11000');
    expect((database.indexes.get('CommunityMember') ?? []).map((index) => index.name)).toContain(LEGACY_NAME);
  });

  it.each([
    ['une ligne en trop redevenue active', 'b-extra', { isActive: true }],
    ['une ligne en trop promue', 'b-extra', { role: 'admin' }],
    ['une ligne en trop au départ redaté', 'b-extra', { leftAt: new Date('2026-06-01T00:00:00Z') }],
    ['une ligne en trop à l’entrée redatée', 'b-extra', { joinedAt: new Date('2026-06-01T00:00:00Z') }],
    ['la ligne gardée, partie', 'a-kept', { isActive: false }],
    ['la ligne gardée, rétrogradée', 'a-kept', { role: 'member' }],
  ])('%s pendant le passage : rien n’est supprimé, sortie 2, à relancer', (_case, id, change) => {
    const database = fakeDatabase([
      doc('a-kept', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', true, 'moderator'),
      doc('b-extra', 'comm-1', 'user-1', '2026-02-01T00:00:00Z', false),
    ]);
    const members = database.db.getCollection('CommunityMember');
    const racing = {
      ...members,
      find: (query: Record<string, unknown>) => {
        const judged = members.find(query).toArray();
        members.updateOne({ _id: id }, { $set: change });
        return { toArray: () => judged };
      },
    };

    const { quits } = run({ ...database, db: { ...database.db, getCollection: () => racing } }, { APPLY: '1' });

    expect(quits).toEqual([2]);
    expect(database.documents).toHaveLength(2);
    expect(uniqueIndex(database)?.unique).toBeUndefined();
  });

  it('une base qui ne rend AUCUNE collection est illisible : sortie 2, jamais « 0 doublon »', () => {
    const { quits, text } = run({ ...fakeDatabase([]), db: { ...fakeDatabase([]).db, getCollectionNames: () => [] } }, {});

    expect(quits).toEqual([2]);
    expect(text).toContain('ILLISIBLE');
    expect(text).not.toContain('Paires en double');
  });

  it('une lecture refusée est dite, et sort en 2', () => {
    const database = fakeDatabase([]);
    const refused = { ...database.db, getCollectionNames: () => { throw new Error('command listCollections requires authentication'); } };

    const { quits, text } = run({ ...database, db: refused }, { APPLY: '1' });

    expect(quits).toEqual([2]);
    expect(text).toContain('requires authentication');
    expect(text).not.toContain('Paires en double');
  });

  const mongosh = spawnSync('mongosh', ['--version']).status === 0;
  (mongosh ? it : it.skip)('lue en aveugle par le VRAI mongosh, sur l’entrée standard, elle sort en 2', () => {
    const blind = spawnSync('mongosh', ['--nodb', '--quiet'], { input: readFileSync(SCRIPT, 'utf8'), encoding: 'utf8', timeout: 30_000 });

    expect(blind.status).toBe(2);
    expect(blind.stdout).toContain('ILLISIBLE');
    expect(blind.stdout).not.toContain('Paires en double');
    // Le fichier entier a été lu : aucune instruction n'est tombée en route.
    expect(blind.stdout).not.toMatch(/Invalid REPL keyword|SyntaxError/);
  }, 40_000);

  it('l’en-tête donne le lanceur qui ouvre la base, et aucune commande sans accès', () => {
    const text = readFileSync(SCRIPT, 'utf8');

    expect(text).toContain('infrastructure/scripts/jouer-migration-mongo.sh staging packages/shared/prisma/migrations/2026-12-30-community-member-unique-pair.mongodb.js APPLY=1');
    expect(text).not.toMatch(/mongosh meeshy/);
  });

  it('le journal ne nomme jamais un userId', () => {
    const database = fakeDatabase([
      doc('a-old', 'comm-1', 'user-secret-1', '2026-01-01T00:00:00Z', true),
      doc('b-new', 'comm-1', 'user-secret-1', '2026-02-01T00:00:00Z', true),
    ]);

    const { text } = run(database, { APPLY: '1' });

    expect(text).not.toContain('user-secret-1');
  });

  it('se rejoue sans rien changer une fois dédoublonné et indexé', () => {
    const database = fakeDatabase([
      doc('a-old', 'comm-1', 'user-1', '2026-01-01T00:00:00Z', true, 'admin'),
      doc('b-new', 'comm-1', 'user-1', '2026-02-01T00:00:00Z', true, 'member'),
    ]);
    run(database, { APPLY: '1' });
    const documentsAfter = JSON.stringify(database.documents);
    const indexesAfter = JSON.stringify([...database.indexes.entries()]);
    const journalLength = database.journal.length;

    const { quits } = run(database, { APPLY: '1' });

    expect(quits).toEqual([]);
    expect(JSON.stringify(database.documents)).toBe(documentsAfter);
    expect(JSON.stringify([...database.indexes.entries()])).toBe(indexesAfter);
    expect(database.journal.slice(journalLength).filter((entry) => !entry.startsWith('aggregate'))).toEqual([]);
  });

  it('schema.prisma déclare @@unique([communityId, userId]) et plus l’index non unique de la paire', () => {
    expect(modelBlock('CommunityMember')).toMatch(/@@unique\(\[communityId, userId\]\)/);
    expect(modelBlock('CommunityMember')).not.toMatch(/@@index\(\[communityId, userId\]\)/);
  });
});
