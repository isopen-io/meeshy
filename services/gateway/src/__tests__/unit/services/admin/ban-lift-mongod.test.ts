/**
 * La fin d'un bannissement sur un MongoDB RÉEL, avec le vrai service de comptes :
 * un membre parti entre-temps ne revient pas, un membre banni revient.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { AccountRemovedError } from '../../../../services/admin/admin-account-removed';
import { BanService } from '../../../../services/admin/ban.service';
import { UserManagementService } from '../../../../services/admin/user-management.service';

jest.setTimeout(120_000);

const PAST = { $date: '2026-09-01T00:00:00.000Z' };
const MEMBER = 'a'.repeat(24);

describeWithMongod('la fin d’un bannissement, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let accounts: UserManagementService;
  let bans: BanService;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('ban_lift'));
    accounts = new UserManagementService(prisma);
    bans = new BanService(prisma, accounts);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const seedBannedMember = async (columns: Record<string, unknown>) => {
    await prisma.$runCommandRaw({ delete: 'User', deletes: [{ q: {}, limit: 0 }] });
    await prisma.$runCommandRaw({ delete: 'Ban', deletes: [{ q: {}, limit: 0 }] });
    await prisma.$runCommandRaw({
      insert: 'User',
      documents: [{
        _id: { $oid: MEMBER }, username: 'membre', email: 'membre@example.com', firstName: 'A', lastName: 'B', role: 'USER',
        isActive: false, isOnline: false, systemLanguage: 'fr', createdAt: PAST, updatedAt: PAST, lastActiveAt: PAST, deactivatedAt: PAST, ...columns,
      }],
    } as never);
    await prisma.ban.create({ data: { userId: MEMBER, bannedById: 'b'.repeat(24), reason: 'Spam', expiresAt: new Date(PAST.$date) } });
  };
  const member = () => prisma.user.findUniqueOrThrow({ where: { id: MEMBER }, select: { isActive: true, deactivatedAt: true, deletedAt: true } });
  const remaining = async () => (await bans.listActiveBans(MEMBER)).length + (await bans.sweepExpiredBans()).length;

  it.each([['absente', {}], ['nulle', { deletedAt: null }]])('rend son compte au membre dont la colonne de suppression est %s', async (_state, columns) => {
    await seedBannedMember(columns);

    await bans.sweepExpiredBans();

    expect(await member()).toEqual({ isActive: true, deactivatedAt: null, deletedAt: null });
    expect(await remaining()).toBe(0);
  });

  it('lève le bannissement d’un compte supprimé sans le rendre actif', async () => {
    await seedBannedMember({ deletedAt: PAST });

    const lifted = await bans.sweepExpiredBans();

    expect(lifted).toHaveLength(1);
    expect(await member()).toEqual({ isActive: false, deactivatedAt: new Date(PAST.$date), deletedAt: new Date(PAST.$date) });
    expect(await remaining()).toBe(0);
  });

  it('un compte supprimé pendant sa réactivation reste supprimé', async () => {
    await seedBannedMember({});
    const attempts = Array.from({ length: 10 }, () => [
      accounts.updateStatus(MEMBER, { isActive: true }),
      accounts.deleteUser(MEMBER, 'b'.repeat(24)),
    ]).flat();

    await Promise.allSettled(attempts);

    const state = await member();
    expect(state.deletedAt).not.toBeNull();
    expect(state.isActive).toBe(false);
  });

  it('seule la restauration rend un compte supprimé', async () => {
    await seedBannedMember({ deletedAt: PAST });

    await expect(accounts.updateStatus(MEMBER, { isActive: true })).rejects.toBeInstanceOf(AccountRemovedError);
    expect((await member()).isActive).toBe(false);

    await accounts.restoreUser(MEMBER);
    expect(await member()).toEqual({ isActive: true, deactivatedAt: null, deletedAt: null });
  });
});
