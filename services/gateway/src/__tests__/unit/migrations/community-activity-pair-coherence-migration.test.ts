/**
 * #21104 — la migration de cohérence de la paire `isActive` + date (`Community`, `CommunityMember`).
 *
 * Le témoin exécute le FICHIER mongosh lui-même dans un contexte isolé, contre une base en mémoire dont le filtre
 * suit la sémantique de MongoDB BRUT (pas celle de Prisma) : `{ champ: null }` apparie le champ nul ET absent,
 * `{ $ne: null }` n'apparie ni l'un ni l'autre, `{ $nin: [...] }` apparie l'absent.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const SCRIPT = resolve(
  __dirname,
  '../../../../../../packages/shared/prisma/migrations/2026-11-30-community-activity-pair-coherence.mongodb.js',
);

type Row = Readonly<Record<string, unknown>> & { readonly _id: string };
type Condition = unknown;

const matchesValue = (value: unknown, condition: Condition): boolean => {
  if (condition !== null && typeof condition === 'object' && !(condition instanceof Date)) {
    const operators = condition as Record<string, unknown>;
    if ('$ne' in operators) return !matchesValue(value, operators.$ne);
    if ('$nin' in operators) return !(operators.$nin as unknown[]).some((v) => matchesValue(value, v));
    throw new Error(`opérateur non simulé : ${JSON.stringify(condition)}`);
  }
  if (condition === null) return value === null || value === undefined;
  return value instanceof Date && condition instanceof Date ? value.getTime() === condition.getTime() : value === condition;
};

const matches = (row: Row, filter: Record<string, Condition>) =>
  Object.entries(filter).every(([key, condition]) => matchesValue(row[key], condition));

type AfterRead = (rows: Map<string, Row[]>, collection: string, filter: Record<string, Condition>) => void;

const fakeDatabase = (seed: Readonly<Record<string, readonly Row[]>>, afterRead: AfterRead = () => undefined) => {
  const rows = new Map<string, Row[]>(Object.entries(seed).map(([name, list]) => [name, list.map((r) => ({ ...r }))]));
  const collectionOf = (name: string) => ({
    find: (filter: Record<string, Condition>) => ({
      toArray: () => {
        const read = (rows.get(name) ?? []).filter((r) => matches(r, filter));
        afterRead(rows, name, filter);
        return read;
      },
    }),
    countDocuments: (filter: Record<string, Condition>) => (rows.get(name) ?? []).filter((r) => matches(r, filter)).length,
    updateOne: (filter: Record<string, Condition>, update: { $set: Record<string, unknown> }) => {
      const list = rows.get(name) ?? [];
      const index = list.findIndex((r) => matches(r, filter));
      if (index < 0) return { modifiedCount: 0 };
      list[index] = { ...list[index], ...update.$set };
      return { modifiedCount: 1 };
    },
  });
  return { rows, db: { getCollection: collectionOf } };
};

const run = (database: ReturnType<typeof fakeDatabase>, env: Record<string, string> = {}) => {
  const printed: string[] = [];
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), {
    db: database.db,
    process: { env },
    print: (line: string) => printed.push(line),
  });
  return printed;
};

const JOINED = new Date('2026-01-10T00:00:00.000Z');
const LEFT = new Date('2026-03-01T00:00:00.000Z');
const UPDATED = new Date('2026-04-02T00:00:00.000Z');

const seed = () => ({
  CommunityMember: [
    { _id: 'm-sain-actif', isActive: true, joinedAt: JOINED },
    { _id: 'm-sain-parti', isActive: false, joinedAt: JOINED, leftAt: LEFT },
    { _id: 'm-parti-sans-date', isActive: false, joinedAt: JOINED },
    { _id: 'm-parti-date-nulle', isActive: false, joinedAt: JOINED, leftAt: null },
    { _id: 'm-actif-date', isActive: true, joinedAt: JOINED, leftAt: LEFT },
    { _id: 'm-parti-sans-entree', isActive: false },
    { _id: 'm-indecis', joinedAt: JOINED, leftAt: LEFT },
  ],
  Community: [
    { _id: 'c-saine', isActive: true, updatedAt: UPDATED },
    { _id: 'c-inactive-sans-date', isActive: false, updatedAt: UPDATED },
    { _id: 'c-active-datee', isActive: true, updatedAt: UPDATED, deletedAt: LEFT },
  ],
});

const byId = (database: ReturnType<typeof fakeDatabase>, collection: string, id: string) =>
  database.rows.get(collection)?.find((r) => r._id === id);

describe('2026-11-30-community-activity-pair-coherence.mongodb.js', () => {
  it('à blanc par défaut : compte et cite chaque contradiction, n’écrit rien', () => {
    const database = fakeDatabase(seed());

    const printed = run(database);

    expect(database.rows).toEqual(fakeDatabase(seed()).rows);
    expect(printed).toContain(
      'CommunityMember — membre inactif sans date de départ : 3 (m-parti-sans-date, m-parti-date-nulle, m-parti-sans-entree)',
    );
    expect(printed).toContain('CommunityMember — membre actif avec une date de départ : 1 (m-actif-date)');
    expect(printed).toContain('Community — communauté inactive sans date de suppression : 1 (c-inactive-sans-date)');
    expect(printed).toContain('Community — communauté active avec une date de suppression : 1 (c-active-datee)');
    expect(printed).toContain('CommunityMember — sans isActive (comptées, jamais réécrites) : 1');
  });

  it('APPLY=1 répare la date sur ce que dit isActive, sans jamais réécrire isActive', () => {
    const database = fakeDatabase(seed());

    const before = Date.now();
    const printed = run(database, { APPLY: '1' });
    const after = Date.now();

    const datedAt = (id: string) => (byId(database, 'CommunityMember', id)?.leftAt as Date | undefined)?.getTime() ?? NaN;
    ['m-parti-sans-date', 'm-parti-date-nulle', 'm-parti-sans-entree'].forEach((id) => {
      expect(datedAt(id)).toBeGreaterThanOrEqual(before);
      expect(datedAt(id)).toBeLessThanOrEqual(after);
      expect(byId(database, 'CommunityMember', id)?.isActive).toBe(false);
    });
    expect(byId(database, 'CommunityMember', 'm-actif-date')).toEqual({ _id: 'm-actif-date', isActive: true, joinedAt: JOINED, leftAt: null });
    expect(byId(database, 'Community', 'c-inactive-sans-date')).toEqual({ _id: 'c-inactive-sans-date', isActive: false, updatedAt: UPDATED, deletedAt: UPDATED });
    expect(printed).toContain('Restant à réparer après application : 0 (attendu : 0)');
  });

  it('un départ sans date reçoit une borne HAUTE, jamais sa date d’entrée : aucune fausse preuve « pas entré depuis »', () => {
    const database = fakeDatabase(seed());

    run(database, { APPLY: '1' });

    expect((byId(database, 'CommunityMember', 'm-parti-sans-date')?.leftAt as Date).getTime()).toBeGreaterThan(JOINED.getTime());
  });

  it('une communauté active ET datée est comptée, jamais réparée : effacer sa date la rendrait visible sur les profils', () => {
    const database = fakeDatabase(seed());

    const printed = run(database, { APPLY: '1' });

    expect(byId(database, 'Community', 'c-active-datee')).toEqual(seed().Community[2]);
    expect(printed).toContain('Community — communauté active avec une date de suppression : 1 (c-active-datee)');
    expect(printed).toContain('  comptées, jamais réparées (décision à prendre) : 1');
  });

  it('ne touche ni les lignes saines, ni une ligne sans isActive', () => {
    const database = fakeDatabase(seed());

    run(database, { APPLY: '1' });

    expect(byId(database, 'CommunityMember', 'm-sain-parti')).toEqual(seed().CommunityMember[1]);
    expect(byId(database, 'CommunityMember', 'm-sain-actif')).toEqual(seed().CommunityMember[0]);
    expect(byId(database, 'CommunityMember', 'm-indecis')).toEqual(seed().CommunityMember[6]);
    expect(byId(database, 'Community', 'c-saine')).toEqual(seed().Community[0]);
  });

  it('une ligne réécrite entre la lecture et la réparation n’est pas touchée : le filtre se répète à l’écriture', () => {
    const LEFT_AGAIN = new Date('2026-11-30T07:00:00.000Z');
    const database = fakeDatabase(seed(), (rows, collection, filter) => {
      if (collection !== 'CommunityMember' || filter.isActive !== true) return;
      rows.set(
        collection,
        (rows.get(collection) ?? []).map((r) => (r._id === 'm-actif-date' ? { ...r, isActive: false, leftAt: LEFT_AGAIN } : r)),
      );
    });

    run(database, { APPLY: '1' });

    expect(byId(database, 'CommunityMember', 'm-actif-date')).toEqual({ _id: 'm-actif-date', isActive: false, joinedAt: JOINED, leftAt: LEFT_AGAIN });
  });

  it('est idempotente : une seconde application ne trouve plus rien à réparer', () => {
    const database = fakeDatabase(seed());
    run(database, { APPLY: '1' });

    const printed = run(database, { APPLY: '1' });

    expect(printed).toContain('CommunityMember — membre actif avec une date de départ : 0');
    expect(printed).toContain('Community — communauté inactive sans date de suppression : 0');
    expect(printed).toContain('  réparées : 0');
  });
});
