/**
 * Le verrou de connexion sur un MongoDB RÉEL : colonnes absentes ou nulles,
 * dates et nombres relus par le vrai client, essais vraiment simultanés.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { loginAttemptCases, type SeedAccount } from '../../helpers/login-attempt-cases';

jest.setTimeout(120_000);

describeWithMongod('le verrou de connexion, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let accounts = 0;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('login_attempts'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const seed: SeedAccount = async (columns) => {
    const id = (accounts += 1).toString(16).padStart(24, 'a');
    const stored = Object.fromEntries(
      Object.entries(columns).map(([key, value]) => [key, value instanceof Date ? { $date: value.toISOString() } : value]),
    );
    await prisma.$runCommandRaw({ insert: 'User', documents: [{ _id: { $oid: id }, username: `compte-${accounts}`, ...stored }] });
    return {
      prisma,
      id,
      row: () => prisma.user.findUniqueOrThrow({ where: { id }, select: { failedLoginAttempts: true, lockedUntil: true, lockedReason: true } }),
    };
  };

  loginAttemptCases(seed);
});
