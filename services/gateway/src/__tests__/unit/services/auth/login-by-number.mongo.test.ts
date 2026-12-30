/**
 * Se connecter par un numéro que plusieurs comptes portent (#26845) : chacun
 * s'ouvre avec son mot de passe, et n'en ferme aucun autre.
 *
 * @jest-environment node
 */
import bcrypt from 'bcrypt';
import { PasswordNotSetError, UserLockedError } from '../../../../errors/custom-errors';
import { AuthService } from '../../../../services/AuthService';
import { LOGIN_ATTEMPTS_CEILING } from '../../../../services/LoginAttemptService';
import { BCRYPT_COST, UNMATCHED_PASSWORD_HASH, hashPassword } from '../../../../utils/password-hash';
import { describeWithMongod } from '../../../helpers/mongod-suite';
import { phoneRegistrationWorld, type PhoneRegistrationWorld } from '../../../helpers/phone-registration-world';

jest.setTimeout(120_000);

const PASSWORD = 'Xk9$mQ2vLp8#nR4wZ';
const OWN_PASSWORD = 'Pa7#pQ2!vL9@zR4$wN6%';
const DAY_MS = 24 * 60 * 60 * 1000;

describeWithMongod('se connecter par un numéro que plusieurs comptes portent, sur un MongoDB réel', () => {
  let world: PhoneRegistrationWorld;
  let password: string;
  let ownPassword: string;
  beforeAll(async () => {
    world = await phoneRegistrationWorld();
    [password, ownPassword] = await Promise.all([hashPassword(PASSWORD), hashPassword(OWN_PASSWORD)]);
  });
  afterAll(async () => { await world?.stop(); });
  afterEach(() => { jest.restoreAllMocks(); });

  const login = (username: string, typed: string) => new AuthService(world.prisma as never, 'secret-de-test').authenticate({ username, password: typed });
  const opened = async (username: string, typed: string) => {
    const result = await login(username, typed);
    await world.prisma.userSession.deleteMany({});
    return result?.user.username ?? null;
  };
  const lockOf = (username: string) =>
    world.prisma.user.findFirstOrThrow({ where: { username }, select: { failedLoginAttempts: true, lockedUntil: true } });
  const unverified = (username: string, phoneNumber: string, daysOld: number, extra: Readonly<Record<string, unknown>> = {}) =>
    world.account(username, phoneNumber, { password: ownPassword, phoneVerifiedAt: null, createdAt: new Date(Date.now() - daysOld * DAY_MS), ...extra });

  describe('un compte dont le numéro n’est pas vérifié s’ouvre par ce numéro', () => {
    it.each([
      ['jamais écrit', { phoneVerifiedAt: undefined }, '01'],
      ['écrit à nul', { phoneVerifiedAt: null }, '02'],
    ])('même quand un autre compte l’a vérifié depuis (vérification %s)', async (_name, extra, suffix) => {
      await unverified(`avant-${suffix}`, `+336115100${suffix}`, 30, extra);
      expect(await opened(`06115100${suffix}`, OWN_PASSWORD)).toBe(`avant-${suffix}`);

      expect((await world.register(`depuis-${suffix}`, { phoneNumber: `06115100${suffix}` })).statusCode).toBe(200);

      expect(await opened(`06115100${suffix}`, OWN_PASSWORD)).toBe(`avant-${suffix}`);
      expect(await opened(`06115100${suffix}`, PASSWORD)).toBe(`depuis-${suffix}`);
    });

    it('à mot de passe égal, le compte qui a vérifié le numéro passe devant, puis le plus ancien', async () => {
      await unverified('recent-3', '+33611510003', 1, { password });
      await unverified('ancien-3', '+33611510003', 9, { password });
      expect(await opened('0611510003', PASSWORD)).toBe('ancien-3');

      await world.account('verifie-3', '+33611510003', { password });

      expect(await opened('0611510003', PASSWORD)).toBe('verifie-3');
    });

    it('trois au plus sont essayés en plus du titulaire, les plus anciens d’abord', async () => {
      const compared = jest.spyOn(bcrypt, 'compare');
      for (const days of [5, 4, 3, 2, 1]) await unverified(`porteur-${days}`, '+33611510004', days, days === 3 ? { password } : {});
      await world.account('verifie-4', '+33611510004', { password: 'empreinte' });

      expect(await opened('0611510004', PASSWORD)).toBe('porteur-3');

      expect(compared).toHaveBeenCalledTimes(4);
      expect((await lockOf('porteur-2')).failedLoginAttempts).toBe(0);
    });

    it('un mot de passe faux compte un échec sur chacun des comptes essayés', async () => {
      await unverified('faux-5', '+33611510005', 3);
      await world.account('verifie-5', '+33611510005', { password });

      expect(await opened('0611510005', 'faux')).toBeNull();

      expect([(await lockOf('faux-5')).failedLoginAttempts, (await lockOf('verifie-5')).failedLoginAttempts]).toEqual([1, 1]);
    });

    it('quand un des comptes n’a pas de mot de passe, un mot de passe faux reçoit le refus d’un mot de passe faux', async () => {
      await unverified('sans-6', '+33611510006', 3, { password: null });
      await world.account('verifie-6', '+33611510006', { password });

      expect(await opened('0611510006', 'faux')).toBeNull();

      expect([(await lockOf('sans-6')).failedLoginAttempts, (await lockOf('verifie-6')).failedLoginAttempts]).toEqual([0, 1]);
      expect(await opened('0611510006', PASSWORD)).toBe('verifie-6');
    });

    it('quand aucun des comptes n’a de mot de passe, le refus le dit', async () => {
      await unverified('sans-31', '+33611510031', 3, { password: null });
      await world.account('verifie-31', '+33611510031', { password: null });

      await expect(login('0611510031', 'faux')).rejects.toBeInstanceOf(PasswordNotSetError);

      expect([(await lockOf('sans-31')).failedLoginAttempts, (await lockOf('verifie-31')).failedLoginAttempts]).toEqual([0, 0]);
    });
  });

  describe('une connexion réussie ne ferme aucun autre compte', () => {
    it('douze connexions du titulaire laissent ouvert le compte dont c’est le pseudo', async () => {
      await world.account('0611510007', null, { password: ownPassword });
      await world.account('titulaire-7', '+33611510007', { password });

      for (let count = 0; count < 12; count += 1) expect(await opened('0611510007', PASSWORD)).toBe('titulaire-7');

      expect((await lockOf('0611510007')).lockedUntil).toBeNull();
      expect(await opened('0611510007', OWN_PASSWORD)).toBe('0611510007');
    });

    it('quatre connexions simultanées, deux fois de suite, non plus', async () => {
      await world.account('0611510008', null, { password: ownPassword });
      await world.account('titulaire-8', '+33611510008', { password });

      for (const wave of [1, 2]) {
        const results = await Promise.all(Array.from({ length: 4 }, () => login('0611510008', PASSWORD)));
        expect([wave, ...results.map((result) => result?.user.username)]).toEqual([wave, ...Array(4).fill('titulaire-8')]);
      }

      expect(await lockOf('0611510008')).toEqual({ failedLoginAttempts: 4, lockedUntil: null });
    });

    it('un compte que ses propres échecs ont fermé reste fermé', async () => {
      const lockedUntil = new Date(Date.now() + 10 * 60_000);
      await world.account('0611510009', null, { password: ownPassword, failedLoginAttempts: 5, lockedUntil, lockedReason: 'FAILED_LOGIN' });
      await world.account('titulaire-9', '+33611510009', { password });

      expect(await opened('0611510009', PASSWORD)).toBe('titulaire-9');

      expect(await lockOf('0611510009')).toEqual({ failedLoginAttempts: 5, lockedUntil });
    });
  });

  describe('au seuil d’essais, quand la saisie désigne plusieurs comptes', () => {
    const changePassword = async (username: string, next: string) =>
      world.prisma.user.updateMany({ where: { username }, data: { password: await hashPassword(next) } });
    const failures = (username: string, failedLoginAttempts: number) =>
      world.prisma.user.updateMany({ where: { username }, data: { failedLoginAttempts } });
    const pair = async (phoneLike: string, phoneNumber: string, holder: string) => {
      await world.account(phoneLike, null, { password: ownPassword });
      await world.account(holder, phoneNumber, { password });
    };

    it('un compte sous le seuil s’ouvre en priorité sur un compte au seuil', async () => {
      await pair('0611510011', '+33611510011', 'titulaire-11');
      for (const next of ['Aa1!aaaaaaaa', 'Bb2!bbbbbbbb', 'Cc3!cccccccc', 'Dd4!dddddddd', 'Ee5!eeeeeeee', OWN_PASSWORD]) {
        await changePassword('titulaire-11', next);
        expect(await opened('0611510011', next)).toBe('titulaire-11');
      }

      expect(await lockOf('0611510011')).toEqual({ failedLoginAttempts: 4, lockedUntil: null });
    });

    it.each([
      ['premier', '20', 'vise-20', 'autre-20'],
      ['second', '21', 'autre-21', 'vise-21'],
    ])('un compte ouvert au seuil laisse un échec compté sur l’autre, essayé en %s, jusqu’au verrou', async (_rank, suffix, first, second) => {
      const number = `+336115100${suffix}`;
      const [watched, other] = [`vise-${suffix}`, `autre-${suffix}`];
      await world.account(first, number, { password: ownPassword });
      await unverified(second, number, 1);

      const states = [];
      for (const next of ['Aa1!aaaaaaaa', 'Bb2!bbbbbbbb', 'Cc3!cccccccc', 'Dd4!dddddddd', 'Ee5!eeeeeeee']) {
        await changePassword(other, next);
        await failures(other, 4);
        expect(await opened(`06115100${suffix}`, next)).toBe(other);
        const { failedLoginAttempts, lockedUntil } = await lockOf(watched);
        states.push([failedLoginAttempts, lockedUntil !== null]);
      }

      expect(states).toEqual([[1, false], [2, false], [3, false], [4, false], [5, true]]);
    });

    it('un mot de passe faux au même rang laisse le même état', async () => {
      await pair('0611510012', '+33611510012', 'titulaire-12');
      await failures('0611510012', 4);

      expect(await opened('0611510012', 'faux')).toBeNull();

      expect(await lockOf('0611510012')).toEqual({ failedLoginAttempts: 5, lockedUntil: expect.any(Date) });
    });

    it('un mot de passe juste ouvre son compte au seuil, et compte un échec sur l’autre', async () => {
      await pair('0611510013', '+33611510013', 'titulaire-13');
      await failures('0611510013', 4);

      expect(await opened('0611510013', OWN_PASSWORD)).toBe('0611510013');

      expect(await lockOf('0611510013')).toEqual({ failedLoginAttempts: 0, lockedUntil: null });
      expect(await lockOf('titulaire-13')).toEqual({ failedLoginAttempts: 1, lockedUntil: null });
    });

    it('le second compte s’ouvre au seuil lui aussi', async () => {
      await pair('0611510014', '+33611510014', 'titulaire-14');
      await failures('titulaire-14', 4);

      expect(await opened('0611510014', OWN_PASSWORD)).toBe('0611510014');
      expect(await lockOf('titulaire-14')).toEqual({ failedLoginAttempts: 4, lockedUntil: null });

      expect(await opened('0611510014', PASSWORD)).toBe('titulaire-14');
      expect(await lockOf('0611510014')).toEqual({ failedLoginAttempts: 1, lockedUntil: null });
    });

    it('au seuil sur les deux comptes, chaque mot de passe ouvre le sien et ferme l’autre', async () => {
      await unverified('porteur-15', '+33611510015', 9);
      await world.account('titulaire-15', '+33611510015', { password });
      for (const [typed, opens, closes] of [[OWN_PASSWORD, 'porteur-15', 'titulaire-15'], [PASSWORD, 'titulaire-15', 'porteur-15']] as const) {
        await world.prisma.user.updateMany({ where: { username: { in: ['porteur-15', 'titulaire-15'] } }, data: { failedLoginAttempts: 4, lockedUntil: null, lockedReason: null } });

        expect(await opened('0611510015', typed)).toBe(opens);

        expect(await lockOf(closes)).toEqual({ failedLoginAttempts: 5, lockedUntil: expect.any(Date) });
      }
    });

    it('les mots de passe se comparent quand même tous', async () => {
      await pair('0611510016', '+33611510016', 'titulaire-16');
      await failures('0611510016', 4);
      const compared = jest.spyOn(bcrypt, 'compare');

      await login('0611510016', OWN_PASSWORD);

      expect(compared).toHaveBeenCalledTimes(2);
    });

    it('un compte fermé le dit à son mot de passe juste, et la même saisie l’ouvre à la fin du verrou', async () => {
      await pair('0611510017', '+33611510017', 'titulaire-17');
      await failures('0611510017', 4);
      expect(await opened('0611510017', 'faux')).toBeNull();
      await expect(login('0611510017', OWN_PASSWORD)).rejects.toBeInstanceOf(UserLockedError);

      await world.prisma.user.updateMany({ where: { username: '0611510017' }, data: { lockedUntil: new Date(Date.now() - 1000) } });

      expect(await opened('0611510017', OWN_PASSWORD)).toBe('0611510017');
    });

    it('son adresse l’ouvre sans attendre, et la saisie en chiffres avec elle', async () => {
      await pair('0611510018', '+33611510018', 'titulaire-18');
      await failures('0611510018', 4);

      expect(await opened('0611510018@example.com', OWN_PASSWORD)).toBe('0611510018');

      expect((await lockOf('0611510018')).failedLoginAttempts).toBe(0);
      expect(await opened('0611510018', OWN_PASSWORD)).toBe('0611510018');
    });

    it('un compte désigné seul s’ouvre encore au cinquième essai', async () => {
      await world.account('seul-19', '+33611510019', { password: ownPassword });
      await failures('seul-19', 4);

      expect(await opened('0611510019', OWN_PASSWORD)).toBe('seul-19');
    });
  });

  describe('un compte fermé n’en retient aucun autre', () => {
    const closed = (failedLoginAttempts: number, lockedReason: string) => ({
      failedLoginAttempts,
      lockedReason,
      lockedUntil: new Date(Date.now() + 10 * 60_000),
    });
    const byLogin = () => closed(5, 'FAILED_LOGIN');
    const byReset = () => closed(0, 'PASSWORD_RESET_ABUSE');

    it.each([
      ['après ses essais', 'essayé en premier', '22', byLogin, 9, 1],
      ['après ses essais', 'essayé en second', '23', byLogin, 1, 9],
      ['par la réinitialisation', 'essayé en premier', '24', byReset, 9, 1],
      ['par la réinitialisation', 'essayé en second', '25', byReset, 1, 9],
    ])('à mot de passe égal, fermé %s et %s, il laisse s’ouvrir celui qui est au seuil', async (_why, _rank, suffix, lock, closedDays, openDays) => {
      const held = lock();
      await unverified(`ferme-${suffix}`, `+336115100${suffix}`, closedDays, held);
      await unverified(`ouvert-${suffix}`, `+336115100${suffix}`, openDays, { failedLoginAttempts: 4 });

      expect(await opened(`06115100${suffix}`, OWN_PASSWORD)).toBe(`ouvert-${suffix}`);

      expect(await lockOf(`ouvert-${suffix}`)).toEqual({ failedLoginAttempts: 0, lockedUntil: null });
      expect((await lockOf(`ferme-${suffix}`)).lockedUntil).toEqual(held.lockedUntil);
    });

    it.each([
      ['premier', '26', 9, 1],
      ['second', '27', 1, 9],
    ])('fermé par la réinitialisation et essayé en %s, il laisse s’ouvrir celui qui est sous le seuil', async (_rank, suffix, closedDays, openDays) => {
      await unverified(`ferme-${suffix}`, `+336115100${suffix}`, closedDays, byReset());
      await unverified(`ouvert-${suffix}`, `+336115100${suffix}`, openDays);

      expect(await opened(`06115100${suffix}`, OWN_PASSWORD)).toBe(`ouvert-${suffix}`);
    });

    it('quand tous ceux que le mot de passe ouvre sont fermés, il le dit', async () => {
      await unverified('ferme-28', '+33611510028', 9, byLogin());
      await unverified('ferme-28b', '+33611510028', 1, byReset());

      await expect(login('0611510028', OWN_PASSWORD)).rejects.toBeInstanceOf(UserLockedError);
    });

    it.each([
      ['premier', '29', 9, 1],
      ['second', '30', 1, 9],
    ])('essayé en %s, il laisse compter l’échec de l’autre, jusqu’au verrou', async (_rank, suffix, closedDays, otherDays) => {
      await unverified(`ferme-${suffix}`, `+336115100${suffix}`, closedDays, byReset());
      await unverified(`autre-${suffix}`, `+336115100${suffix}`, otherDays, { password, failedLoginAttempts: 4 });

      await expect(login(`06115100${suffix}`, OWN_PASSWORD)).rejects.toBeInstanceOf(UserLockedError);

      expect(await lockOf(`autre-${suffix}`)).toEqual({ failedLoginAttempts: 5, lockedUntil: expect.any(Date) });
    });
  });

  describe('une réponse demande toujours au moins une comparaison', () => {
    const comparedHashes = async (username: string, typed: string) => {
      const compared = jest.spyOn(bcrypt, 'compare');
      compared.mockClear();
      expect(await opened(username, typed)).toBeNull();
      return compared.mock.calls.map(([, hash]) => hash);
    };
    const atCeiling = () => ({ failedLoginAttempts: LOGIN_ATTEMPTS_CEILING, lockedUntil: new Date(Date.now() + 10 * 60_000), lockedReason: 'FAILED_LOGIN' });

    it.each(['personne-32', 'personne-32@example.com', '0611510032'])('« %s », qui ne désigne aucun compte, en demande une', async (typed) => {
      expect(await comparedHashes(typed, PASSWORD)).toEqual([UNMATCHED_PASSWORD_HASH]);
    });

    it('un compte au plafond en demande une aussi, et ce n’est pas la sienne', async () => {
      await world.account('plafond-33', '+33611510033', { password, ...atCeiling() });

      expect(await comparedHashes('plafond-33', PASSWORD)).toEqual([UNMATCHED_PASSWORD_HASH]);
    });

    it('deux comptes au plafond n’en demandent qu’une à eux deux', async () => {
      await unverified('plafond-34', '+33611510034', 3, atCeiling());
      await world.account('titulaire-34', '+33611510034', { password, ...atCeiling() });

      expect(await comparedHashes('0611510034', PASSWORD)).toEqual([UNMATCHED_PASSWORD_HASH]);
    });

    it('dès qu’un compte est comparé, aucune ne s’ajoute', async () => {
      await unverified('plafond-35', '+33611510035', 3, atCeiling());
      await world.account('titulaire-35', '+33611510035', { password });

      expect(await comparedHashes('titulaire-35', 'faux')).toEqual([password]);
      expect(await comparedHashes('0611510035', 'faux')).toEqual([password]);
    });

    it('elle coûte autant que celle d’un compte, et aucun mot de passe ne l’ouvre', async () => {
      expect(bcrypt.getRounds(UNMATCHED_PASSWORD_HASH)).toBe(BCRYPT_COST);
      expect(UNMATCHED_PASSWORD_HASH).toHaveLength(password.length);
      expect(await bcrypt.compare(PASSWORD, UNMATCHED_PASSWORD_HASH)).toBe(false);
    });
  });
});
