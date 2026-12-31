/**
 * #14506 — **l'index de la file de modération par priorité est posé par un script idempotent.**
 *
 * `Report` déclare `@@index([status, priority, createdAt])` au schéma, mais aucune migration
 * de `scripts/migrations/mongodb/` ne le crée : `priorityFirst` (`priorityQueue.ts`) lit deux
 * paliers par page et, sans index, parcourt la collection. Le script attendu est donc un
 * balayage idempotent, en simulation par défaut, qui mesure par `explain('executionStats')`
 * les quatre lectures de la file avant et après sa pose.
 *
 * Le témoin exécute le FICHIER mongosh lui-même, dans un contexte isolé, contre une base
 * simulée qui rend un plan `COLLSCAN` tant que la clé cible est absente et un plan
 * `SORT > IXSCAN` dès qu'elle est présente — sans jamais toucher de données réelles.
 * Il ne prouve pas le plan d'un mongod réel (staging, à joindre à l'issue) : il prouve
 * que le script pose la bonne clé, se rejoue à vide, refuse une base illisible et sonde
 * bien les quatre lectures.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const SCRIPT = resolve(__dirname, '../../../../../../scripts/migrations/mongodb/report_priority_queue_index_14506.js');
const SCHEMA = resolve(__dirname, '../../../../../../packages/shared/prisma/schema.prisma');

const TARGET_NAME = 'Report_status_priority_createdAt_idx';
const TARGET_KEY: Readonly<Record<string, number>> = { status: 1, priority: 1, createdAt: 1 };
const ID_ONLY: readonly Index[] = [{ name: '_id_', key: { _id: 1 } }];

type Index = { readonly name: string; readonly key: Record<string, number>; readonly unique?: boolean };

type CreateOptions = { readonly name: string; readonly unique?: boolean; readonly [key: string]: unknown };

type CreateCall = { readonly collection: string; readonly key: Record<string, number>; readonly options: CreateOptions };

type ExplainCall = {
  readonly filter: unknown;
  readonly sort: unknown;
  readonly mode: unknown;
  readonly targetPresentAtCall: boolean;
};

type FindCursor = {
  sort: (spec: unknown) => FindCursor;
  skip: () => FindCursor;
  limit: () => FindCursor;
  explain: (mode: unknown) => Record<string, unknown>;
  toArray: () => unknown[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const walk = (value: unknown, visit: (value: unknown) => void): void => {
  visit(value);
  if (Array.isArray(value)) {
    value.forEach((item) => walk(item, visit));
    return;
  }
  if (isRecord(value)) {
    Object.values(value).forEach((item) => walk(item, visit));
  }
};

const deepSome = (value: unknown, predicate: (value: unknown) => boolean): boolean => {
  let found = false;
  walk(value, (candidate) => {
    if (predicate(candidate)) found = true;
  });
  return found;
};

const fakeDatabase = (seed: Readonly<Record<string, readonly Index[]>>, options: { failCreateIndex?: boolean } = {}) => {
  const failCreateIndex = options.failCreateIndex === true;
  const indexes = new Map<string, Index[]>(Object.entries(seed).map(([collection, list]) => [collection, [...list]]));
  const createCalls: CreateCall[] = [];
  const destructiveCalls: string[] = [];
  const explainCalls: ExplainCall[] = [];
  const siblingCalls: string[] = [];

  const targetPresent = (): boolean =>
    (indexes.get('Report') ?? []).some((index) => JSON.stringify(index.key) === JSON.stringify(TARGET_KEY));

  const planOf = (): Record<string, unknown> =>
    targetPresent()
      ? {
          queryPlanner: {
            winningPlan: { stage: 'SORT', inputStage: { stage: 'IXSCAN', indexName: TARGET_NAME, keyPattern: TARGET_KEY } },
          },
          executionStats: { totalDocsExamined: 1, nReturned: 1, executionTimeMillis: 0 },
        }
      : {
          queryPlanner: { winningPlan: { stage: 'COLLSCAN' } },
          executionStats: { totalDocsExamined: 0, nReturned: 0, executionTimeMillis: 0 },
        };

  const collectionOf = (name: string) => ({
    getIndexes: () => [...(indexes.get(name) ?? [])],
    createIndex: (key: Record<string, number>, createOptions: CreateOptions) => {
      createCalls.push({ collection: name, key, options: createOptions });
      if (failCreateIndex) throw new Error('createIndex failed');
      const existing = indexes.get(name) ?? [];
      if (existing.some((index) => index.name === createOptions.name && JSON.stringify(index.key) !== JSON.stringify(key))) {
        throw new Error('IndexOptionsConflict: name already exists with a different key');
      }
      indexes.set(name, [...existing, { name: createOptions.name, key, unique: createOptions.unique }]);
      return createOptions.name;
    },
    dropIndex: (indexName: string) => {
      destructiveCalls.push(`dropIndex:${indexName}`);
      indexes.set(
        name,
        (indexes.get(name) ?? []).filter((index) => index.name !== indexName),
      );
      return indexName;
    },
    drop: () => {
      destructiveCalls.push('drop');
      return true;
    },
    updateMany: () => {
      destructiveCalls.push('updateMany');
      return { matchedCount: 0, modifiedCount: 0 };
    },
    updateOne: () => {
      destructiveCalls.push('updateOne');
      return { matchedCount: 0, modifiedCount: 0 };
    },
    deleteMany: () => {
      destructiveCalls.push('deleteMany');
      return { deletedCount: 0 };
    },
    deleteOne: () => {
      destructiveCalls.push('deleteOne');
      return { deletedCount: 0 };
    },
    insertOne: () => {
      destructiveCalls.push('insertOne');
      return { insertedId: 'x' };
    },
    insertMany: () => {
      destructiveCalls.push('insertMany');
      return { insertedIds: [] };
    },
    find: (filter: unknown): FindCursor => {
      let currentSort: unknown;
      let cursor: FindCursor;
      cursor = {
        sort: (spec: unknown) => {
          currentSort = spec;
          return cursor;
        },
        skip: () => cursor,
        limit: () => cursor,
        explain: (mode: unknown) => {
          explainCalls.push({ filter, sort: currentSort, mode, targetPresentAtCall: targetPresent() });
          return planOf();
        },
        toArray: () => [],
      };
      return cursor;
    },
  });

  const makeDb = (dbName: string): Record<string, unknown> => ({
    getName: () => dbName,
    getCollectionNames: () => [...indexes.keys()],
    getCollection: collectionOf,
    getSiblingDB: (siblingName: string) => {
      siblingCalls.push(siblingName);
      return makeDb(siblingName);
    },
    Report: collectionOf('Report'),
  });

  return { indexes, createCalls, destructiveCalls, explainCalls, siblingCalls, db: makeDb('meeshy') };
};

type Globals = { APPLIQUER?: boolean; DB_NAME?: string };

const run = (database: ReturnType<typeof fakeDatabase>, globals: Globals = {}) => {
  const printed: string[] = [];
  const exits: number[] = [];
  let thrown: unknown;
  class QuitSignal extends Error {}
  const context: Record<string, unknown> = {
    db: database.db,
    process: { env: {} },
    print: (line: unknown) => printed.push(String(line)),
    printjson: (value: unknown) => printed.push(typeof value === 'string' ? value : JSON.stringify(value)),
    // `quit` mongosh termine le script : on lève un signal que le témoin seul absorbe.
    quit: (code: number) => {
      exits.push(code);
      throw new QuitSignal(`quit ${code}`);
    },
  };
  if ('APPLIQUER' in globals) context.APPLIQUER = globals.APPLIQUER;
  if ('DB_NAME' in globals) context.DB_NAME = globals.DB_NAME;
  try {
    vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), context, { timeout: 10_000 });
  } catch (error) {
    if (!(error instanceof QuitSignal)) thrown = error;
  }
  return { printed: printed.join('\n'), printedLines: printed, exits, thrown };
};

const createdIndexes = (database: ReturnType<typeof fakeDatabase>): readonly Index[] =>
  (database.indexes.get('Report') ?? []).filter((index) => index.name !== '_id_');

const modelBlock = (schema: string, model: string): string => {
  const start = schema.indexOf(`model ${model} {`);
  return start < 0 ? '' : schema.slice(start, schema.indexOf('\n}', start));
};

describe('report_priority_queue_index_14506.js', () => {
  it('avec APPLIQUER=true et l’index absent, pose exactement la clé du schéma, non unique, et mesure avant puis après', () => {
    const database = fakeDatabase({ Report: ID_ONLY });

    const { printed, exits, thrown } = run(database, { APPLIQUER: true });

    expect(thrown).toBeUndefined();
    expect(exits).toEqual([]);
    expect(database.destructiveCalls).toEqual([]);
    expect(database.createCalls).toHaveLength(1);
    expect(database.createCalls[0]?.collection).toBe('Report');
    expect(Object.keys(database.createCalls[0]?.key ?? {})).toEqual(['status', 'priority', 'createdAt']);
    expect(database.createCalls[0]?.key).toEqual(TARGET_KEY);
    expect(database.createCalls[0]?.options.name).toBe(TARGET_NAME);
    expect(database.createCalls[0]?.options.unique).not.toBe(true);

    const posed = createdIndexes(database);
    expect(posed).toHaveLength(1);
    expect(posed[0]?.name).toBe(TARGET_NAME);
    expect(posed[0]?.key).toEqual(TARGET_KEY);
    expect(posed[0]?.unique).not.toBe(true);

    const schema = readFileSync(SCHEMA, 'utf8');
    expect(modelBlock(schema, 'Report')).toContain('@@index([status, priority, createdAt])');

    // La base visée est imprimée avant toute écriture (ici la base de connexion).
    expect(printed).toContain('meeshy');
    if (/cré/i.test(printed)) expect(printed.indexOf('meeshy')).toBeLessThan(printed.search(/cré/i));

    // Avant : COLLSCAN (la clé est absente). Après : IXSCAN sur la cible, SORT résiduel
    // rapporté et non masqué, et plus aucun COLLSCAN.
    expect(printed).toMatch(/avant/i);
    expect(printed).toMatch(/après/i);
    expect(printed.indexOf('COLLSCAN')).toBeGreaterThanOrEqual(0);
    expect(printed.indexOf('IXSCAN')).toBeGreaterThan(printed.indexOf('COLLSCAN'));
    expect(printed.lastIndexOf('COLLSCAN')).toBeLessThan(printed.indexOf('IXSCAN'));
    expect(printed).toContain('SORT');
  });

  it('reconnaît la même clé sous un autre nom : aucun createIndex, « déjà présent », et le rejeu ne change rien', () => {
    const database = fakeDatabase({ Report: [...ID_ONLY, { name: 'pose_a_la_main', key: { ...TARGET_KEY } }] });

    const first = run(database, { APPLIQUER: true });
    const second = run(database, { APPLIQUER: true });

    expect(first.thrown).toBeUndefined();
    expect(second.thrown).toBeUndefined();
    expect(database.createCalls).toEqual([]);
    expect(database.destructiveCalls).toEqual([]);
    expect(database.indexes.get('Report')).toHaveLength(2);
    expect(first.printed).toMatch(/déjà présent/i);
    expect(second.printed).toMatch(/déjà présent/i);
  });

  it('se rejoue à vide après une première pose : un seul createIndex, puis « déjà présent », avec ou sans APPLIQUER', () => {
    const database = fakeDatabase({ Report: ID_ONLY });

    run(database, { APPLIQUER: true });
    const replay = run(database, { APPLIQUER: true });
    const replaySimulation = run(database);

    expect(replay.thrown).toBeUndefined();
    expect(database.createCalls).toHaveLength(1);
    expect(database.indexes.get('Report')).toHaveLength(2);
    expect(replay.printed).toMatch(/déjà présent/i);
    expect(replaySimulation.printed).toMatch(/déjà présent/i);
    expect(database.createCalls).toHaveLength(1);
  });

  it('sans APPLIQUER, simule : rien n’est créé, SIMULATION est imprimée et aucun plan « après »', () => {
    const database = fakeDatabase({ Report: ID_ONLY });

    const { printed, exits, thrown } = run(database);
    const explicitFalse = run(database, { APPLIQUER: false });

    expect(thrown).toBeUndefined();
    expect(exits).toEqual([]);
    expect(database.createCalls).toEqual([]);
    expect(database.destructiveCalls).toEqual([]);
    expect(database.indexes.get('Report')).toHaveLength(1);
    expect(printed).toContain('SIMULATION');
    expect(printed).not.toMatch(/Plan après/i);
    expect(printed).toContain('COLLSCAN');
    expect(database.explainCalls.length).toBeGreaterThanOrEqual(4);
    expect(database.explainCalls.every((call) => call.mode === 'executionStats')).toBe(true);
    expect(database.explainCalls.every((call) => call.targetPresentAtCall === false)).toBe(true);
    expect(explicitFalse.printed).toContain('SIMULATION');
    expect(database.createCalls).toEqual([]);
  });

  it('une base sans collection Report sort en 2, ne crée rien et ne prétend pas au succès', () => {
    const database = fakeDatabase({});

    const { printed, exits, thrown } = run(database, { APPLIQUER: true });

    expect(thrown).toBeUndefined();
    expect(exits).toEqual([2]);
    expect(database.createCalls).toEqual([]);
    expect(database.destructiveCalls).toEqual([]);
    expect(printed).not.toMatch(/tout va bien/i);
    expect(printed).not.toContain('Créés (1)');
  });

  it('sonde les quatre lectures de la file, avant puis après : palier prioritaire et ordinaire, avec et sans statut', () => {
    const database = fakeDatabase({ Report: ID_ONLY });

    const { printed, thrown } = run(database, { APPLIQUER: true });

    expect(thrown).toBeUndefined();
    expect(database.explainCalls.length).toBeGreaterThanOrEqual(8);
    expect(database.explainCalls.every((call) => call.mode === 'executionStats')).toBe(true);
    // Les quatre premières mesures précèdent la pose, les quatre suivantes la suivent.
    expect(database.explainCalls.slice(0, 4).every((call) => call.targetPresentAtCall === false)).toBe(true);
    expect(database.explainCalls.slice(4, 8).every((call) => call.targetPresentAtCall === true)).toBe(true);
    expect((printed.match(/COLLSCAN/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect((printed.match(/IXSCAN/g) ?? []).length).toBeGreaterThanOrEqual(4);

    const filters = database.explainCalls.map((call) => call.filter);
    // Palier prioritaire : priority >= 1, statuts ouverts en $in ou égalité pending.
    expect(deepSome(filters, (candidate) => isRecord(candidate) && isRecord(candidate.priority) && (candidate.priority.$gte === 1 || candidate.priority.gte === 1))).toBe(true);
    expect(
      deepSome(
        filters,
        (candidate) =>
          isRecord(candidate) &&
          isRecord(candidate.status) &&
          Array.isArray(candidate.status.$in) &&
          candidate.status.$in.includes('pending') &&
          candidate.status.$in.includes('under_review'),
      ),
    ).toBe(true);
    expect(deepSome(filters, (candidate) => isRecord(candidate) && candidate.status === 'pending')).toBe(true);
    // Palier ordinaire : négation du palier prioritaire.
    expect(
      deepSome(
        filters,
        (candidate) => isRecord(candidate) && ('$nor' in candidate || '$not' in candidate || 'NOT' in candidate),
      ),
    ).toBe(true);

    // Tri : prioritaire le plus ancien d'abord (createdAt asc), ordinaire dans le tri
    // demandé (createdAt desc), _id départage dans les deux cas.
    const hasSort = (createdAt: number): boolean =>
      database.explainCalls.some((call) => isRecord(call.sort) && call.sort.createdAt === createdAt && call.sort._id === 1);
    expect(hasSort(1)).toBe(true);
    expect(hasSort(-1)).toBe(true);
  });

  it('si createIndex échoue, sort en 1 et ne supprime rien', () => {
    const database = fakeDatabase({ Report: ID_ONLY }, { failCreateIndex: true });

    const { exits, thrown } = run(database, { APPLIQUER: true });

    expect(thrown).toBeUndefined();
    expect(exits).toEqual([1]);
    expect(database.createCalls).toHaveLength(1);
    expect(database.destructiveCalls).toEqual([]);
    expect(database.indexes.get('Report')).toEqual(ID_ONLY);
  });

  it('si le nom canonique porte une autre clé, sort en 1 sans effacer ni doubler', () => {
    const database = fakeDatabase({ Report: [...ID_ONLY, { name: TARGET_NAME, key: { status: 1 } }] });

    const { exits, thrown } = run(database, { APPLIQUER: true });

    expect(thrown).toBeUndefined();
    expect(exits).toEqual([1]);
    expect(database.destructiveCalls).toEqual([]);
    expect(database.indexes.get('Report')).toHaveLength(2);
    expect(database.indexes.get('Report')?.some((index) => index.name === TARGET_NAME && JSON.stringify(index.key) === JSON.stringify(TARGET_KEY))).toBe(false);
  });

  it('avec DB_NAME, vise la base nommée et l’imprime avant de créer', () => {
    const database = fakeDatabase({ Report: ID_ONLY });

    const { printed, thrown } = run(database, { DB_NAME: 'meeshy_staging', APPLIQUER: true });

    expect(thrown).toBeUndefined();
    expect(database.siblingCalls).toEqual(['meeshy_staging']);
    expect(database.createCalls).toHaveLength(1);
    expect(printed).toContain('meeshy_staging');
    if (/cré/i.test(printed)) expect(printed.indexOf('meeshy_staging')).toBeLessThan(printed.search(/cré/i));
  });
});
