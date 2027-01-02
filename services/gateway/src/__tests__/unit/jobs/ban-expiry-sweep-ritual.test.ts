/**
 * #18016 — la levée automatique d'un bannissement se rejoue si l'extinction
 * des partages du rituel échoue au premier passage.
 *
 * Vrais `BanService`, `UserManagementService` et `BanExpirySweepJob`, sur des
 * doubles en mémoire partagés : un seul état pour le ban, le compte et les
 * partages, lu entre les deux passages. L'extinction échoue une fois, au
 * premier passage : `liftBan` rejette avant `ban.update`, donc ni ban levé,
 * ni compte réactivé, aucun audit. Le second passage, extinction rétablie,
 * solde tout. Le compte n'a pas de numéro : `returnWithOwnNumber` court-circuite
 * le verrou du numéro.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { BanExpirySweepJob } from '../../../jobs/ban-expiry-sweep';
import { BanService, SYSTEM_ACTOR_ID } from '../../../services/admin/ban.service';
import { UserManagementService } from '../../../services/admin/user-management.service';
import type { CreateAuditLogParams } from '../../../services/admin/user-audit.service';
import { UserAuditAction } from '@meeshy/shared/types';
import { ritualSharesStore, SHARES_OFF, SHARES_ON } from '../../helpers/ritual-shares-store';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

const PARTI = '507f1f77bcf86cd799439011';
const AMI = '507f1f77bcf86cd799439022';
const TIERS = '507f1f77bcf86cd799439033';
const ADMIN = '507f1f77bcf86cd799439099';
const DAY = 86_400_000;

const ECHEANCE = new Date(Date.now() - DAY);

type BanRow = {
  id: string;
  userId: string;
  bannedById: string;
  reason: string;
  expiresAt: Date;
  createdAt: Date;
  liftedAt: Date | null;
  liftedById: string | null;
  liftReason: string | null;
};

const p2025 = (): Error & { code: string } => Object.assign(new Error('Record to update not found.'), { code: 'P2025' });

function setup() {
  const ban: BanRow = {
    id: 'ban-1', userId: PARTI, bannedById: ADMIN, reason: 'Spam',
    expiresAt: ECHEANCE, createdAt: new Date(ECHEANCE.getTime() - DAY),
    liftedAt: null, liftedById: null, liftReason: null,
  };
  const bans: BanRow[] = [ban];
  const user: MongoDocument = {
    id: PARTI, isActive: false, deactivatedAt: new Date(ECHEANCE.getTime() - DAY),
    deletedAt: null, phoneNumber: null, phoneVerifiedAt: null, updatedAt: new Date(ECHEANCE.getTime() - DAY),
  };
  const reglages = ritualSharesStore([
    { ownerId: PARTI, otherId: AMI, ...SHARES_ON },
    { ownerId: AMI, otherId: PARTI, ...SHARES_ON },
    { ownerId: AMI, otherId: TIERS, ...SHARES_ON },
  ]);
  const prisma = {
    ban: {
      findMany: jest.fn(async (args: { where?: MongoDocument }) =>
        bans.filter((row) => matchesMongoWhere(row as MongoDocument, args?.where)).map((row) => ({ ...row }))),
      findUniqueOrThrow: jest.fn(async (args: { where: { id: string } }) => {
        const found = bans.find((row) => row.id === args.where.id);
        if (!found) throw p2025();
        return { ...found };
      }),
      update: jest.fn(async (args: { where: { id: string }; data: MongoDocument }) => {
        const found = bans.find((row) => row.id === args.where.id);
        if (!found) throw p2025();
        const mutable = found as unknown as Record<string, unknown>;
        Object.entries(args.data).forEach(([key, value]) => { if (value !== undefined) mutable[key] = value; });
        return { ...found };
      }),
    },
    user: {
      findUnique: jest.fn(async (args: { where: { id: string } }) =>
        user.id === args.where.id ? { ...user } : null),
      update: jest.fn(async (args: { where: MongoDocument; data: MongoDocument }) => {
        if (!matchesMongoWhere(user, args.where)) throw p2025();
        Object.entries(args.data).forEach(([key, value]) => { if (value !== undefined) user[key] = value; });
        return { ...user };
      }),
    },
    relationFeatureSetting: reglages.relationFeatureSetting,
    notification: {
      findRaw: jest.fn(async () => []),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
  };
  const auditLog = jest.fn(async (_params: CreateAuditLogParams) => undefined);
  const job = new BanExpirySweepJob(
    new BanService(prisma as never, new UserManagementService(prisma as never)),
    { createAuditLog: auditLog } as never,
  );
  return { ban, user, reglages, auditLog, job };
}

const de = (rows: Array<Record<string, unknown>>, ownerId: string, otherId: string) =>
  rows.find((row) => row.ownerId === ownerId && row.otherId === otherId);

describe('#18016 — extinction en panne au premier passage, rejeu au second', () => {
  it('ne lève ni ban ni compte tant que l’extinction échoue, puis solde tout au passage suivant', async () => {
    const { ban, user, reglages, auditLog, job } = setup();
    reglages.relationFeatureSetting.updateMany.mockRejectedValueOnce(new Error('mongo down'));

    await expect(job.runNow()).resolves.toBeUndefined();

    expect(ban.liftedAt).toBeNull();
    expect(user.isActive).toBe(false);
    expect(de(reglages.rows(), PARTI, AMI)).toMatchObject(SHARES_ON);
    expect(de(reglages.rows(), AMI, PARTI)).toMatchObject(SHARES_ON);
    expect(auditLog).not.toHaveBeenCalled();

    await expect(job.runNow()).resolves.toBeUndefined();

    expect(ban.liftedAt).toEqual(ECHEANCE);
    expect(ban.liftedById).toBeNull();
    expect(ban.liftReason).toBe('expired');
    expect(user.isActive).toBe(true);
    expect(de(reglages.rows(), PARTI, AMI)).toMatchObject(SHARES_OFF);
    expect(de(reglages.rows(), AMI, PARTI)).toMatchObject(SHARES_OFF);
    expect(de(reglages.rows(), AMI, TIERS)).toMatchObject(SHARES_ON);
    expect(auditLog).toHaveBeenCalledTimes(1);
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({
      userId: PARTI,
      adminId: SYSTEM_ACTOR_ID,
      action: UserAuditAction.UNBAN_USER,
      metadata: expect.objectContaining({ reason: 'expired', banId: ban.id }),
    }));
  });
});
