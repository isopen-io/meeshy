/**
 * Le rattrapage des orphelins de relation des comptes DÉJÀ purgés (#14461) :
 * la purge de #14448 efface, à la purge d'un compte, ses consentements de
 * cercle (`RelationFeatureSetting`, `ownerId`/`otherId`) et ses demandes de
 * lien (`FriendRequest`, `senderId`/`receiverId`). Les comptes purgés AVANT
 * ce lot gardent ces lignes : une demande acceptée orpheline refait du compte
 * supprimé un Ami de ses anciens liens, une demande en attente reste dans la
 * boîte du destinataire.
 *
 * Le rattrapage retrouve les comptes par leur identité anonymisée, ne touche
 * à aucun compte vivant, compte à blanc sans rien écrire, et rejoué ne trouve
 * plus rien. Le double évalue les `where` (`OR` inclus) par
 * `matchesMongoWhere` : un double qui rendrait `{ count: n }` à toute requête
 * passerait au vert sur une suppression en un seul sens.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { backfillPurgedRelationOrphans } from '../../../../services/relations/purgedAccountRelationBackfill';
import { matchesMongoWhere, type MongoDocument } from '../../../helpers/mongo-where';

const PARTI = '507f1f77bcf86cd799439011';
const VIVANT = '507f1f77bcf86cd799439022';
const PARTI_2 = '507f1f77bcf86cd799439033';
const PIEGE = '507f1f77bcf86cd799439044';
const TIERS = '507f1f77bcf86cd799439055';
const VIDE = '507f1f77bcf86cd799439066';
const PIEGE_2 = '507f1f77bcf86cd799439077';

type Row = MongoDocument & { readonly id: string };

type FindManyArgs = {
  readonly where?: MongoDocument;
  readonly select?: Record<string, boolean>;
  readonly orderBy?: MongoDocument | readonly MongoDocument[];
  readonly take?: number;
  readonly skip?: number;
};

type FakeModel = {
  findMany: (args?: FindManyArgs) => Promise<Row[]>;
  count: (args?: { readonly where?: MongoDocument }) => Promise<number>;
  deleteMany: (args?: { readonly where?: MongoDocument }) => Promise<{ readonly count: number }>;
};

type TableName = 'user' | 'relationFeatureSetting' | 'friendRequest';

type FakeDb = {
  readonly user: FakeModel;
  readonly relationFeatureSetting: FakeModel;
  readonly friendRequest: FakeModel;
  readonly tables: Record<TableName, { rows: Row[] }>;
  readonly writes: string[];
};

function makeModel(name: TableName, state: { rows: Row[] }, writes: string[], failDeleteMany: boolean): FakeModel {
  return {
    findMany: async (args: FindManyArgs = {}) => {
      const matched = state.rows.filter((row) => matchesMongoWhere(row, args.where));
      const clauses = args.orderBy === undefined ? [] : Array.isArray(args.orderBy) ? args.orderBy : [args.orderBy];
      const sorted = [...matched].sort((left, right) => {
        for (const clause of clauses) {
          for (const [field, direction] of Object.entries(clause)) {
            const a = left[field] as string | number;
            const b = right[field] as string | number;
            if (a === b) continue;
            return direction === 'desc' ? (a < b ? 1 : -1) : a < b ? -1 : 1;
          }
        }
        return 0;
      });
      const skipped = args.skip === undefined ? sorted : sorted.slice(args.skip);
      const taken = args.take === undefined ? skipped : skipped.slice(0, args.take);
      if (!args.select) return taken.map((row) => ({ ...row }));
      return taken.map((row) =>
        Object.fromEntries(
          Object.entries(args.select)
            .filter(([, wanted]) => wanted === true)
            .map(([field]) => [field, row[field] ?? null]),
        ),
      );
    },
    count: async (args: { readonly where?: MongoDocument } = {}) =>
      state.rows.filter((row) => matchesMongoWhere(row, args.where)).length,
    deleteMany: async (args: { readonly where?: MongoDocument } = {}) => {
      if (failDeleteMany) throw new Error(`${name}.deleteMany en panne`);
      writes.push(`${name}.deleteMany`);
      const before = state.rows.length;
      state.rows = state.rows.filter((row) => !matchesMongoWhere(row, args.where));
      return { count: before - state.rows.length };
    },
  };
}

function makeFakeDb(seed: {
  readonly user?: readonly Row[];
  readonly relationFeatureSetting?: readonly Row[];
  readonly friendRequest?: readonly Row[];
  readonly failDeleteManyOn?: 'relationFeatureSetting' | 'friendRequest';
}): FakeDb {
  const tables: Record<TableName, { rows: Row[] }> = {
    user: { rows: [...(seed.user ?? [])] },
    relationFeatureSetting: { rows: [...(seed.relationFeatureSetting ?? [])] },
    friendRequest: { rows: [...(seed.friendRequest ?? [])] },
  };
  const writes: string[] = [];
  return {
    tables,
    writes,
    user: makeModel('user', tables.user, writes, false),
    relationFeatureSetting: makeModel('relationFeatureSetting', tables.relationFeatureSetting, writes, seed.failDeleteManyOn === 'relationFeatureSetting'),
    friendRequest: makeModel('friendRequest', tables.friendRequest, writes, seed.failDeleteManyOn === 'friendRequest'),
  };
}

const anonymized = (id: string): Row => ({ id, username: `compte-supprime-${id}` });

function seed(failDeleteManyOn?: 'relationFeatureSetting' | 'friendRequest'): FakeDb {
  return makeFakeDb({
    failDeleteManyOn,
    user: [
      anonymized(PARTI),
      { id: VIVANT, username: 'marie' },
      anonymized(PARTI_2),
      { id: TIERS, username: 'luc' },
      anonymized(VIDE),
    ],
    relationFeatureSetting: [
      { id: 'r1', ownerId: PARTI, otherId: VIVANT },
      { id: 'r2', ownerId: VIVANT, otherId: PARTI },
      { id: 'r3', ownerId: PARTI_2, otherId: TIERS },
      { id: 'r4', ownerId: TIERS, otherId: PARTI_2 },
      { id: 'r5', ownerId: VIVANT, otherId: TIERS },
    ],
    friendRequest: [
      { id: 'f1', senderId: PARTI, receiverId: VIVANT, status: 'pending' },
      { id: 'f2', senderId: VIVANT, receiverId: PARTI, status: 'accepted' },
      { id: 'f3', senderId: PARTI_2, receiverId: TIERS, status: 'rejected' },
      { id: 'f4', senderId: TIERS, receiverId: PARTI_2, status: 'blocked' },
      { id: 'f6', senderId: PARTI, receiverId: TIERS, status: 'accepted' },
      { id: 'f5', senderId: VIVANT, receiverId: TIERS, status: 'pending' },
    ],
  });
}

describe('backfillPurgedRelationOrphans — les comptes purgés avant #14448 (#14461)', () => {
  it('à blanc, compte les deux sens et tous les statuts sans rien écrire', async () => {
    const db = seed();
    const before = JSON.stringify(db.tables);

    const report = await backfillPurgedRelationOrphans(db as never, { dryRun: true });

    expect(report).toEqual({
      accountsScanned: 3,
      accountsWithData: 2,
      relationConsents: 4,
      friendRequests: 5,
    });
    expect(JSON.stringify(db.tables)).toBe(before);
    expect(db.writes).toEqual([]);
  });

  it('en écriture, efface ownerId/otherId et senderId/receiverId, laisse la paire de tiers', async () => {
    const db = seed();

    const report = await backfillPurgedRelationOrphans(db as never, { dryRun: false });

    expect(report).toEqual({
      accountsScanned: 3,
      accountsWithData: 2,
      relationConsents: 4,
      friendRequests: 5,
    });
    expect(db.tables.relationFeatureSetting.rows.map((row) => row.id)).toEqual(['r5']);
    expect(db.tables.friendRequest.rows.map((row) => row.id)).toEqual(['f5']);
    expect(db.tables.user.rows.map((row) => row.id)).toEqual([PARTI, VIVANT, PARTI_2, TIERS, VIDE]);
    expect(db.writes).toContain('relationFeatureSetting.deleteMany');
    expect(db.writes).toContain('friendRequest.deleteMany');
    expect(db.writes).not.toContain('user.deleteMany');
  });

  it('ne touche pas un compte VIVANT dont le pseudo commence par le préfixe d’anonymisation', async () => {
    const db = makeFakeDb({
      user: [
        { id: PIEGE, username: 'compte-supprime-' },
        { id: PIEGE_2, username: `compte-supprime-${PARTI}` },
        anonymized(PARTI),
        { id: VIVANT, username: 'marie' },
      ],
      relationFeatureSetting: [
        { id: 't1', ownerId: PIEGE, otherId: VIVANT },
        { id: 't2', ownerId: VIVANT, otherId: PIEGE_2 },
        { id: 't3', ownerId: PARTI, otherId: VIVANT },
      ],
      friendRequest: [
        { id: 'g1', senderId: PIEGE, receiverId: VIVANT, status: 'pending' },
        { id: 'g2', senderId: VIVANT, receiverId: PIEGE_2, status: 'accepted' },
        { id: 'g3', senderId: PARTI, receiverId: VIVANT, status: 'accepted' },
      ],
    });

    const report = await backfillPurgedRelationOrphans(db as never, { dryRun: false });

    expect(report).toEqual({
      accountsScanned: 1,
      accountsWithData: 1,
      relationConsents: 1,
      friendRequests: 1,
    });
    expect(db.tables.relationFeatureSetting.rows.map((row) => row.id)).toEqual(['t1', 't2']);
    expect(db.tables.friendRequest.rows.map((row) => row.id)).toEqual(['g1', 'g2']);
  });

  it('rejoué, la seconde passe rapporte 0 et ne change rien', async () => {
    const db = seed();
    await backfillPurgedRelationOrphans(db as never, { dryRun: false });
    const afterFirst = JSON.stringify(db.tables);

    const again = await backfillPurgedRelationOrphans(db as never, { dryRun: false });

    expect(again).toEqual({
      accountsScanned: 3,
      accountsWithData: 0,
      relationConsents: 0,
      friendRequests: 0,
    });
    expect(JSON.stringify(db.tables)).toBe(afterFirst);
    expect(db.tables.relationFeatureSetting.rows.map((row) => row.id)).toEqual(['r5']);
    expect(db.tables.friendRequest.rows.map((row) => row.id)).toEqual(['f5']);
  });

  it('batchSize: 1 balaye tous les comptes', async () => {
    const db = seed();

    const report = await backfillPurgedRelationOrphans(db as never, { dryRun: false, batchSize: 1 });

    expect(report).toEqual({
      accountsScanned: 3,
      accountsWithData: 2,
      relationConsents: 4,
      friendRequests: 5,
    });
    expect(db.tables.relationFeatureSetting.rows.map((row) => row.id)).toEqual(['r5']);
    expect(db.tables.friendRequest.rows.map((row) => row.id)).toEqual(['f5']);
  });

  it('une deleteMany en échec propage', async () => {
    await expect(
      backfillPurgedRelationOrphans(seed('relationFeatureSetting') as never, { dryRun: false }),
    ).rejects.toThrow('relationFeatureSetting.deleteMany en panne');

    await expect(
      backfillPurgedRelationOrphans(seed('friendRequest') as never, { dryRun: false }),
    ).rejects.toThrow('friendRequest.deleteMany en panne');
  });

  it('appelle onAccount par compte anonymisé, y compris sans orphelin', async () => {
    const db = seed();
    const seen: Array<{ readonly id: string; readonly relationConsents: number; readonly friendRequests: number }> = [];

    const report = await backfillPurgedRelationOrphans(db as never, {
      dryRun: false,
      onAccount: (id: string, summary: { readonly relationConsents: number; readonly friendRequests: number }) => {
        seen.push({ id, ...summary });
      },
    });

    expect(report.accountsScanned).toBe(3);
    expect(seen).toEqual([
      { id: PARTI, relationConsents: 2, friendRequests: 3 },
      { id: PARTI_2, relationConsents: 2, friendRequests: 2 },
      { id: VIDE, relationConsents: 0, friendRequests: 0 },
    ]);
  });
});
