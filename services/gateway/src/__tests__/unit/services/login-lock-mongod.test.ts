/**
 * Le verrou de connexion de bout en bout, sur un MongoDB RÉEL : un compte sans
 * colonne de verrou se protège, des essais vraiment simultanés ne passent pas
 * le plafond, et la réinitialisation rouvre un compte verrouillé.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { AuthService } from '../../../services/AuthService';
import { LOGIN_ATTEMPTS_CEILING, MAX_FAILED_LOGIN_ATTEMPTS } from '../../../services/LoginAttemptService';
import { PasswordResetService } from '../../../services/PasswordResetService';
import { hashPassword } from '../../../utils/password-hash';

jest.setTimeout(120_000);

const PASSWORD = 'Kx7#pQ2!vL9@zR4$wN6%';
const NEXT_PASSWORD = 'Wm3!tB8@jH5#cF1$yD7&';

describeWithMongod('le verrou de connexion de bout en bout, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let hash: string;
  let accounts = 0;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('login_lock'));
    hash = await hashPassword(PASSWORD);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  /** Un compte d'avant les colonnes du verrou : elles n'existent pas dans son document. */
  const oldAccount = async () => {
    const id = (accounts += 1).toString(16).padStart(24, 'b');
    const username = `ancien-${accounts}`;
    const at = { $date: new Date().toISOString() };
    await prisma.$runCommandRaw({
      insert: 'User',
      documents: [{
        _id: { $oid: id }, username, email: `${username}@example.com`, password: hash, firstName: 'An', lastName: 'Cien',
        role: 'USER', isActive: true, isOnline: false, systemLanguage: 'fr', createdAt: at, updatedAt: at, lastActiveAt: at, emailVerifiedAt: at,
      }],
    });
    const lock = () => prisma.user.findUniqueOrThrow({ where: { id }, select: { failedLoginAttempts: true, lockedUntil: true } });
    return { username, email: `${username}@example.com`, lock };
  };
  const auth = () => new AuthService(prisma as never, 'secret-de-test');
  const attempt = (username: string, password: string) =>
    auth().authenticate({ username, password }).then((result) => (result ? 'ouvert' : 'refus'), (error: Error) => error.constructor.name);
  const inTurn = async (username: string, password: string, times: number) => {
    const outcomes: string[] = [];
    for (let n = 0; n < times; n += 1) outcomes.push(await attempt(username, password));
    return outcomes;
  };

  it('un compte sans colonne de verrou se ferme au cinquième essai faux, puis se rouvre au bon mot de passe avant', async () => {
    const { username, lock } = await oldAccount();

    await inTurn(username, 'faux', MAX_FAILED_LOGIN_ATTEMPTS - 1);
    expect(await attempt(username, PASSWORD)).toBe('ouvert');
    expect(await lock()).toEqual({ failedLoginAttempts: 0, lockedUntil: null });

    await inTurn(username, 'faux', MAX_FAILED_LOGIN_ATTEMPTS);
    expect(await attempt(username, PASSWORD)).toBe('UserLockedError');
    expect((await lock()).failedLoginAttempts).toBe(MAX_FAILED_LOGIN_ATTEMPTS);
  });

  it('trente essais faux ensemble : le compteur s’arrête au plafond, et le verrou ne bouge plus', async () => {
    const { username, lock } = await oldAccount();

    await Promise.all(Array.from({ length: 30 }, (_, n) => attempt(username, `faux-${n}`)));
    const closed = await lock();
    expect(closed.failedLoginAttempts).toBe(LOGIN_ATTEMPTS_CEILING);

    expect(await attempt(username, PASSWORD)).toBe('refus');
    expect(await lock()).toEqual(closed);
  });

  it('la réinitialisation reste ouverte au titulaire d’un compte verrouillé, et le rouvre', async () => {
    const { username, email, lock } = await oldAccount();
    await inTurn(username, 'faux', LOGIN_ATTEMPTS_CEILING);
    expect((await lock()).lockedUntil).toEqual(expect.any(Date));
    const links: string[] = [];
    const cache = { get: async () => null, set: async () => undefined, setnx: async () => true, del: async () => undefined };
    const mailer = {
      sendPasswordResetEmail: async ({ resetLink }: { resetLink: string }) => { links.push(resetLink); return { success: true }; },
      sendPasswordChangedEmail: async () => ({ success: true }),
      sendSecurityAlertEmail: async () => ({ success: true }),
    };
    const reset = new PasswordResetService(prisma as never, cache as never, mailer as never, { lookup: async () => null } as never, '');
    const from = { ipAddress: '203.0.113.7', userAgent: 'test' };

    await reset.requestPasswordReset({ email, ...from });
    expect(links).toHaveLength(1);
    const token = new URLSearchParams(links[0]!.split('#')[1]).get('token')!;
    expect(await reset.completePasswordReset({ token, newPassword: NEXT_PASSWORD, confirmPassword: NEXT_PASSWORD, ...from })).toMatchObject({ success: true });

    expect(await lock()).toEqual({ failedLoginAttempts: 0, lockedUntil: null });
    expect(await attempt(username, NEXT_PASSWORD)).toBe('ouvert');
  });
});
