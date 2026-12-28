/**
 * Retrouver un compte par son nom ou son adresse, sur un MongoDB RÉEL et avec le client de la passerelle : le coût
 * ne dépend pas du nombre de comptes, et les lignes rendues sont celles de l'ancienne lecture.
 *
 * @jest-environment node
 */
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../__tests__/helpers/mongod-suite';

// Le harnais remplace le client par un bouchon : ce témoin exige le vrai.
jest.mock('@meeshy/shared/prisma/client', () => jest.requireActual('../../../../../packages/shared/prisma/client'));

import { InitService } from '../../services/InitService';
import { createGatewayPrisma } from '../gateway-prisma';

jest.setTimeout(120_000);

const ACCOUNTS = 2_000;
const caseless = (equals: string) => ({ equals, mode: 'insensitive' as const });

describeWithMongod('retrouver un compte sans tenir compte de la casse, sur un MongoDB réel', () => {
  const configured = { url: process.env.DATABASE_URL, secret: process.env.JWT_SECRET };
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof createGatewayPrisma>;
  let raw: ReturnType<typeof realPrisma>;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    process.env.DATABASE_URL = mongo.url('account_lookup');
    process.env.JWT_SECRET = 'secret-de-test-assez-long-pour-la-garde-0123456789';
    prisma = createGatewayPrisma();
    raw = realPrisma(process.env.DATABASE_URL);
    const at = { $date: new Date(0).toISOString() };
    await raw.$runCommandRaw({
      insert: 'User',
      documents: Array.from({ length: ACCOUNTS }, (_, i) => ({
        username: `${i % 7 === 0 ? 'User_' : 'user_'}${i}`, email: `u${i}@x.fr`, phoneNumber: `+336${i}`,
        firstName: 'A', lastName: 'B', password: 'x', isActive: true, createdAt: at, updatedAt: at, lastActiveAt: at,
      })),
    } as never);
    await new InitService(prisma).ensureAccountLookupIndexes();
  });
  afterAll(async () => {
    await Promise.all([prisma?.$disconnect(), raw?.$disconnect()]);
    await mongo?.stop();
    process.env.DATABASE_URL = configured.url;
    process.env.JWT_SECRET = configured.secret;
  });

  const pseudos = Array.from({ length: 150 }, (_, i) => `USER_${i}`);
  it.each([
    ['un pseudo, autre casse', { username: caseless('USER_7') }, 1],
    ['un pseudo que personne ne porte', { username: caseless('personne') }, 0],
    ['l’identifiant de connexion', { OR: [{ username: caseless('U1500@X.fr') }, { email: caseless('U1500@X.fr') }], isActive: true }, 1],
    ['une adresse prise par un autre', { email: caseless('U55@x.fr'), id: { not: '0'.repeat(24) } }, 1],
    ['cent cinquante mentions', { username: { in: pseudos, mode: 'insensitive' as const } }, 150],
  ])('%s : les mêmes lignes, sans lire les autres comptes', async (_case, where, expected) => {
    const names = async (client: typeof prisma | typeof raw) =>
      (await client.user.findMany({ where, select: { username: true }, orderBy: { username: 'asc' } })).map(({ username }) => username);
    const before = await names(raw);

    let after: readonly string[] = [];
    const examined = await examinedBy(raw, async () => { after = await names(prisma); });

    expect([after.length, after]).toEqual([expected, before]);
    expect(examined.User ?? 0).toBeLessThanOrEqual(expected * 2);
  });

  it('dans une transaction, la recherche voit ce que la transaction vient d’écrire', async () => {
    const found = await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { username: 'user_1' }, data: { username: 'renomme_1' }, select: { id: true } });
      return tx.user.findFirst({ where: { username: caseless('RENOMME_1') }, select: { username: true } });
    });

    expect(found).toEqual({ username: 'renomme_1' });
  });
});
