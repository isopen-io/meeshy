/**
 * Se connecter par un numéro que plusieurs comptes portent (#26845) : chacun
 * s'ouvre avec son mot de passe, et n'en ferme aucun autre.
 *
 * @jest-environment node
 */
import bcrypt from 'bcrypt';
import { AuthService } from '../../../../services/AuthService';
import { hashPassword } from '../../../../utils/password-hash';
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

    it('un porteur sans mot de passe ne change pas le refus que reçoit le titulaire', async () => {
      await unverified('sans-6', '+33611510006', 3, { password: null });
      await world.account('verifie-6', '+33611510006', { password });

      expect(await opened('0611510006', 'faux')).toBeNull();
    });
  });

  describe('une connexion réussie ne ferme aucun autre compte', () => {
    it('douze connexions du titulaire laissent ouvert le compte dont c’est le pseudo', async () => {
      await world.account('0611510007', null, { password: ownPassword });
      await world.account('titulaire-7', '+33611510007', { password });

      for (let count = 0; count < 12; count += 1) expect(await opened('0611510007', PASSWORD)).toBe('titulaire-7');

      expect((await lockOf('0611510007')).lockedUntil).toBeNull();
      expect(await opened('0611510007@example.com', OWN_PASSWORD)).toBe('0611510007');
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

  describe('quand la saisie désigne plusieurs comptes, un essai qui atteint le seuil ne compte jamais comme juste', () => {
    const changePassword = async (username: string, next: string) =>
      world.prisma.user.updateMany({ where: { username }, data: { password: await hashPassword(next) } });
    const failures = (username: string, failedLoginAttempts: number) =>
      world.prisma.user.updateMany({ where: { username }, data: { failedLoginAttempts } });
    const pair = async (phoneLike: string, phoneNumber: string, holder: string) => {
      await world.account(phoneLike, null, { password: ownPassword });
      await world.account(holder, phoneNumber, { password });
    };

    it('le premier compte ne s’ouvre plus par cette saisie, et la réponse est celle d’un mot de passe faux', async () => {
      await pair('0611510011', '+33611510011', 'titulaire-11');
      for (const next of ['Aa1!aaaaaaaa', 'Bb2!bbbbbbbb', 'Cc3!cccccccc', 'Dd4!dddddddd']) {
        await changePassword('titulaire-11', next);
        expect(await opened('0611510011', next)).toBe('titulaire-11');
      }

      await changePassword('titulaire-11', OWN_PASSWORD);
      expect(await opened('0611510011', OWN_PASSWORD)).toBe('titulaire-11');
      expect(await lockOf('0611510011')).toEqual({ failedLoginAttempts: 4, lockedUntil: null });

      await changePassword('titulaire-11', PASSWORD);
      expect(await opened('0611510011', OWN_PASSWORD)).toBeNull();
      expect(await lockOf('0611510011')).toEqual({ failedLoginAttempts: 5, lockedUntil: expect.any(Date) });
    });

    it('un mot de passe faux au même rang laisse le même état', async () => {
      await pair('0611510012', '+33611510012', 'titulaire-12');
      await failures('0611510012', 4);

      expect(await opened('0611510012', 'faux')).toBeNull();

      expect(await lockOf('0611510012')).toEqual({ failedLoginAttempts: 5, lockedUntil: expect.any(Date) });
    });

    it('au seuil sur les deux comptes, aucun des deux mots de passe n’ouvre', async () => {
      await pair('0611510013', '+33611510013', 'titulaire-13');
      for (const typed of [OWN_PASSWORD, PASSWORD]) {
        await world.prisma.user.updateMany({ where: { username: { in: ['0611510013', 'titulaire-13'] } }, data: { failedLoginAttempts: 4, lockedUntil: null, lockedReason: null } });

        expect(await opened('0611510013', typed)).toBeNull();

        expect((await lockOf('0611510013')).lockedUntil).not.toBeNull();
        expect((await lockOf('titulaire-13')).lockedUntil).not.toBeNull();
      }
    });

    it('la règle vaut aussi pour le second compte, sans rien changer au premier', async () => {
      await pair('0611510014', '+33611510014', 'titulaire-14');
      await failures('titulaire-14', 4);

      expect(await opened('0611510014', OWN_PASSWORD)).toBe('0611510014');
      expect(await lockOf('titulaire-14')).toEqual({ failedLoginAttempts: 4, lockedUntil: null });

      expect(await opened('0611510014', PASSWORD)).toBeNull();
      expect((await lockOf('titulaire-14')).lockedUntil).not.toBeNull();
    });

    it('elle vaut entre deux comptes qui portent le même numéro', async () => {
      await unverified('porteur-15', '+33611510015', 9);
      await world.account('titulaire-15', '+33611510015', { password });
      await failures('porteur-15', 4);

      expect(await opened('0611510015', OWN_PASSWORD)).toBeNull();
      expect((await lockOf('porteur-15')).lockedUntil).not.toBeNull();
    });

    it('les mots de passe se comparent quand même tous', async () => {
      await pair('0611510016', '+33611510016', 'titulaire-16');
      await failures('0611510016', 4);
      const compared = jest.spyOn(bcrypt, 'compare');

      await login('0611510016', OWN_PASSWORD);

      expect(compared).toHaveBeenCalledTimes(2);
    });

    it('la même saisie ouvre de nouveau le compte à la fin du verrou', async () => {
      await pair('0611510017', '+33611510017', 'titulaire-17');
      await failures('0611510017', 4);
      expect(await opened('0611510017', OWN_PASSWORD)).toBeNull();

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
});
