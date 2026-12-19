/**
 * #18462 — **les index de la position du Sang se posent sur une base où personne n'a encore écrit de position.**
 *
 * À la bascule du 2026-11-14 (#18353), le script lisait `getIndexes()` d'une collection qui n'existait pas encore :
 * `NamespaceNotFound`, puis `created: [], present: []`, et à blanc le même rapport — « rien à faire » et « ne pourra
 * pas faire » se ressemblaient. `BloodLocationPoint` et `BloodLocationConsultation` seraient nées sans leur TTL de
 * 30 jours ni leurs index de lecture.
 *
 * Le témoin exécute le FICHIER mongosh lui-même dans un contexte isolé, contre une base simulée qui se comporte comme
 * MongoDB : `getIndexes()` sur une collection absente LÈVE, `createIndex` la crée.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const ROOT = resolve(__dirname, '../../../../../../packages/shared/prisma');
const SCRIPT = resolve(ROOT, 'migrations/2026-11-09-blood-location-indexes.mongodb.js');

type Index = { readonly name: string; readonly key: Record<string, number>; readonly expireAfterSeconds?: number };

const ID = { name: '_id_', key: { _id: 1 } };
const POINT_TTL = { name: 'BloodLocationPoint_expiresAt_ttl', key: { expiresAt: 1 }, expireAfterSeconds: 0 };
const POINT_OWNER = { name: 'BloodLocationPoint_ownerId_recordedAt', key: { ownerId: 1, recordedAt: -1 } };
const CONSULT_TTL = { name: 'BloodLocationConsultation_expiresAt_ttl', key: { expiresAt: 1 }, expireAfterSeconds: 0 };
const CONSULT_OBSERVED = {
  name: 'BloodLocationConsultation_observedId_consultedAt',
  key: { observedId: 1, consultedAt: -1 },
};

const fakeDatabase = (seed: Readonly<Record<string, readonly Index[]>>) => {
  const indexes = new Map<string, Index[]>(Object.entries(seed).map(([collection, list]) => [collection, [...list]]));
  const journal: string[] = [];
  const collectionOf = (name: string) => ({
    getIndexes: () => {
      const list = indexes.get(name);
      if (!list) throw new Error(`MongoServerError[NamespaceNotFound]: ns does not exist: meeshy.${name}`);
      return [...list];
    },
    createIndex: (key: Record<string, number>, options: { name: string; expireAfterSeconds?: number }) => {
      journal.push(`create ${name}.${options.name}`);
      indexes.set(name, [...(indexes.get(name) ?? [ID]), { key, ...options }]);
    },
  });
  return { indexes, journal, db: { getCollectionNames: () => [...indexes.keys()], getCollection: collectionOf } };
};

type Report = {
  readonly dryRun: boolean;
  readonly created: readonly string[];
  readonly present: readonly string[];
  readonly mismatched: readonly string[];
  readonly collectionsCreated: readonly string[];
};

const run = (database: ReturnType<typeof fakeDatabase>, env: Record<string, string> = {}): Report => {
  const printed: unknown[] = [];
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), {
    db: database.db,
    process: { env },
    printjson: (value: unknown) => printed.push(value),
    print: (value: unknown) => printed.push(value),
  });
  return printed[printed.length - 1] as Report;
};

describe('2026-11-09-blood-location-indexes.mongodb.js', () => {
  it('sur une base vide, crée les deux collections par leurs index : TTL de 30 jours et lectures par compte', () => {
    const database = fakeDatabase({});

    const report = run(database);

    expect(database.indexes.get('BloodLocationPoint')).toEqual(expect.arrayContaining([POINT_TTL, POINT_OWNER]));
    expect(database.indexes.get('BloodLocationConsultation')).toEqual(
      expect.arrayContaining([CONSULT_TTL, CONSULT_OBSERVED]),
    );
    expect(report.created).toEqual([POINT_TTL.name, POINT_OWNER.name, CONSULT_TTL.name, CONSULT_OBSERVED.name]);
    expect(report.collectionsCreated).toEqual(['BloodLocationPoint', 'BloodLocationConsultation']);
  });

  it('à blanc sur une base vide, dit ce qu’il poserait et quelles collections il créerait, sans rien écrire', () => {
    const database = fakeDatabase({});

    const report = run(database, { DRY_RUN: '1' });

    expect(database.journal).toEqual([]);
    expect(database.indexes.size).toBe(0);
    expect(report).toEqual({
      dryRun: true,
      created: [POINT_TTL.name, POINT_OWNER.name, CONSULT_TTL.name, CONSULT_OBSERVED.name],
      present: [],
      mismatched: [],
      collectionsCreated: ['BloodLocationPoint', 'BloodLocationConsultation'],
    });
  });

  it('une collection déjà née garde ses index : seul ce qui manque est posé, reconnu par sa CLÉ', () => {
    const database = fakeDatabase({ BloodLocationPoint: [ID, { ...POINT_TTL, name: 'posé_à_la_main' }] });

    const report = run(database);

    expect(database.journal).toEqual([
      `create BloodLocationPoint.${POINT_OWNER.name}`,
      `create BloodLocationConsultation.${CONSULT_TTL.name}`,
      `create BloodLocationConsultation.${CONSULT_OBSERVED.name}`,
    ]);
    expect(report.present).toEqual([POINT_TTL.name]);
    expect(report.collectionsCreated).toEqual(['BloodLocationConsultation']);
  });

  it('un index expiresAt SANS durée de vie n’est jamais compté présent : il est nommé, ni remplacé ni doublé', () => {
    const sansTtl = { name: 'expiresAt_1', key: { expiresAt: 1 } };
    const database = fakeDatabase({ BloodLocationPoint: [ID, sansTtl, POINT_OWNER] });

    const report = run(database);

    expect(report.present).not.toContain(POINT_TTL.name);
    expect(report.mismatched).toEqual(['BloodLocationPoint.expiresAt_1']);
    expect(database.indexes.get('BloodLocationPoint')).toContainEqual(sansTtl);
    expect(database.journal).not.toContain(`create BloodLocationPoint.${POINT_TTL.name}`);
  });

  it('se rejoue sans rien changer', () => {
    const database = fakeDatabase({});
    run(database);

    const report = run(database);

    expect(report.created).toEqual([]);
    expect(report.collectionsCreated).toEqual([]);
    expect(report.present).toHaveLength(4);
  });
});
