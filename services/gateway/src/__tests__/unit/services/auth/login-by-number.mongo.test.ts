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
      expect(await opened('0611510007', OWN_PASSWORD)).toBe('0611510007');
    });

    it('douze connexions simultanées non plus', async () => {
      await world.account('0611510008', null, { password: ownPassword });
      await world.account('titulaire-8', '+33611510008', { password });

      await Promise.all(Array.from({ length: 12 }, () => login('0611510008', PASSWORD).catch(() => null)));

      expect((await lockOf('0611510008')).lockedUntil).toBeNull();
    });

    it('un compte que ses propres échecs ont fermé reste fermé', async () => {
      const lockedUntil = new Date(Date.now() + 10 * 60_000);
      await world.account('0611510009', null, { password: ownPassword, failedLoginAttempts: 5, lockedUntil, lockedReason: 'FAILED_LOGIN' });
      await world.account('titulaire-9', '+33611510009', { password });

      expect(await opened('0611510009', PASSWORD)).toBe('titulaire-9');

      expect(await lockOf('0611510009')).toEqual({ failedLoginAttempts: 5, lockedUntil });
    });
  });
});
