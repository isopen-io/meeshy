/**
 * Retrouver les comptes que nomment des mentions ne parcourt pas tous les comptes (#26474).
 *
 * @jest-environment node
 */
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { MentionService, resolveMentionedUsers, resolveUsernamesToIds } from '../../../../services/MentionService';

jest.setTimeout(180_000);

const id = (n: number): string => `a${n.toString(16).padStart(23, '0')}`;
const ACCOUNTS = 600;
const NAMED = 130;
const username = (n: number): string => (n % 7 === 0 ? `Alice_${n}` : `alice-${n}`);
const range = (from: number, count: number) => Array.from({ length: count }, (_, n) => from + n);
const DELETED = 3;
const INACTIVE = 5;
const TWIN = ACCOUNTS + 1;

describeWithMongod('les comptes que nomment des mentions', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('mentions'));
    const account = (n: number, name = username(n)) => ({
      id: id(n), username: name, displayName: `Compte ${n}`, firstName: 'A', lastName: 'B', email: `c${n}@exemple.test`, password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr',
      isActive: n !== INACTIVE, ...(n === DELETED ? { deletedAt: new Date() } : {}),
    });
    await prisma.user.createMany({ data: [...range(1, ACCOUNTS).map((n) => account(n)), account(TWIN, 'ALICE_7')] as never });
    await prisma.$runCommandRaw({ createIndexes: 'User', indexes: [
      { key: { username: 1 }, name: 'User_username_key', unique: true },
      { key: { username: 1 }, name: 'User_username_ci', collation: { locale: 'en', strength: 2 } },
    ] });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const handles = range(1, NAMED).map((n) => username(n).toLowerCase());
  const named = [...range(1, NAMED), TWIN].map(id);

  it('rend chaque compte nommé, quelle que soit la casse écrite ou demandée, sans limite de nombre', async () => {
    expect([...(await resolveUsernamesToIds(prisma, handles))].sort()).toEqual([...named].sort());
    expect(await resolveUsernamesToIds(prisma, ['ALICE-1'])).toEqual([id(1)]);
    expect(await resolveUsernamesToIds(prisma, ['alice-1', 'alíce-2', 'alice', 'personne'])).toEqual([id(1)]);
  });

  it('garde la règle de chaque lecture : l’envoi écarte un compte supprimé, l’affichage un compte inactif', async () => {
    const written = await new MentionService(prisma as never).resolveUsernames(handles);
    const shown = await resolveMentionedUsers(prisma as never, handles.map((handle) => `bonjour @${handle}`), { validated: handles });

    expect([...written.keys()].sort()).toEqual(handles.filter((handle) => handle !== username(DELETED)).sort());
    expect(shown.map(({ userId }) => userId).sort()).toEqual(named.filter((account) => account !== id(INACTIVE)).sort());
  });

  it.each([
    ['à l’envoi', () => new MentionService(prisma as never).resolveUsernames(['alice-1', 'alice_7'])],
    ['à l’affichage', () => resolveMentionedUsers(prisma as never, ['@alice-1 @alice_7'], { validated: ['alice-1', 'alice_7'] })],
    ['au temps réel', () => resolveUsernamesToIds(prisma, ['alice-1', 'alice_7'])],
  ])('%s, n’examine que les comptes nommés', async (_, lookup) => {
    const examined = await examinedBy(prisma, lookup);

    expect(examined.User).toBeLessThanOrEqual(6);
  });
});
