/**
 * Prendre et rendre un second facteur, sur un MongoDB RÉEL : la liste des codes
 * de secours se compare et s'écrit telle que la base la range, colonne absente
 * comprise.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { getCacheStore } from '../../../services/CacheStore';
import { giveBackSecondFactor, hashBackupCode, takeSecondFactor } from '../../../services/auth/second-factor';

jest.setTimeout(120_000);

const A = 'ABCD1234';
const B = 'WXYZ5678';

describeWithMongod('un code de secours pris puis rendu, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let accounts = 0;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('second_factor'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const account = async (columns: Record<string, unknown>) => {
    const id = (accounts += 1).toString(16).padStart(24, 'c');
    const at = { $date: new Date().toISOString() };
    await prisma.$runCommandRaw({
      insert: 'User',
      documents: [{
        _id: { $oid: id }, username: `compte-${accounts}`, email: `compte-${accounts}@example.com`, firstName: 'Se', lastName: 'Cours',
        role: 'USER', isActive: true, isOnline: false, systemLanguage: 'fr', createdAt: at, updatedAt: at, lastActiveAt: at, twoFactorEnabledAt: at,
        ...columns,
      }],
    } as never);
    const stores = { prisma: prisma as never, store: getCacheStore() };
    return {
      id,
      stores,
      take: (code: string) => takeSecondFactor(stores, { userId: id, secret: null, code, acceptsBackupCode: true }),
      codes: async () => (await prisma.user.findUniqueOrThrow({ where: { id }, select: { twoFactorBackupCodes: true } })).twoFactorBackupCodes,
    };
  };

  it('dix prises ensemble du même code : une seule passe, et le code rendu ressert', async () => {
    const { stores, take, codes } = await account({ twoFactorBackupCodes: [hashBackupCode(A), hashBackupCode(B)] });

    const taken = (await Promise.all(Array.from({ length: 10 }, () => take(A)))).filter((one) => one !== null);
    expect(taken).toHaveLength(1);
    expect(await codes()).toEqual([hashBackupCode(B)]);

    await giveBackSecondFactor(stores, taken[0]!);
    expect(await codes()).toEqual([hashBackupCode(B), hashBackupCode(A)]);
    expect(await take('abcd-1234')).toMatchObject({ kind: 'backup' });
  });

  it('le dernier code de la liste se rend aussi', async () => {
    const { stores, take, codes } = await account({ twoFactorBackupCodes: [hashBackupCode(A)] });

    await giveBackSecondFactor(stores, (await take(A))!);

    expect(await codes()).toEqual([hashBackupCode(A)]);
  });

  it('rendu deux fois, il n’est dans la liste qu’une fois', async () => {
    const { stores, take, codes } = await account({ twoFactorBackupCodes: [hashBackupCode(A), hashBackupCode(B)] });
    const taken = (await take(A))!;

    await Promise.all([giveBackSecondFactor(stores, taken), giveBackSecondFactor(stores, taken)]);

    expect(await codes()).toEqual([hashBackupCode(B), hashBackupCode(A)]);
  });

  it('une liste régénérée, ou un second facteur éteint, ne reprend pas l’ancien code', async () => {
    const renewed = await account({ twoFactorBackupCodes: [hashBackupCode(A), hashBackupCode(B)] });
    const takenBefore = (await renewed.take(A))!;
    await prisma.user.update({ where: { id: renewed.id }, data: { twoFactorBackupCodes: [hashBackupCode('NEUF2345')] } });
    await giveBackSecondFactor(renewed.stores, takenBefore);
    expect(await renewed.codes()).toEqual([hashBackupCode('NEUF2345')]);

    const disarmed = await account({ twoFactorBackupCodes: [hashBackupCode(A)] });
    const takenThere = (await disarmed.take(A))!;
    await prisma.user.update({ where: { id: disarmed.id }, data: { twoFactorEnabledAt: null, twoFactorBackupCodes: [] } });
    await giveBackSecondFactor(disarmed.stores, takenThere);
    expect(await disarmed.codes()).toEqual([]);
  });

  it('un compte sans colonne de codes de secours refuse, sans erreur', async () => {
    const { take } = await account({});

    expect(await take(A)).toBeNull();
  });
});
