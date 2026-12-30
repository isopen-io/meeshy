/**
 * Se connecter par un numéro que plusieurs comptes portent (#26845) : chacun
 * s'ouvre avec son mot de passe, et n'en ferme aucun autre.
 *
 * @jest-environment node
 */
import { AuthService } from '../../../../services/AuthService';
import { hashPassword } from '../../../../utils/password-hash';
import { describeWithMongod } from '../../../helpers/mongod-suite';
import { phoneRegistrationWorld, type PhoneRegistrationWorld } from '../../../helpers/phone-registration-world';

jest.setTimeout(120_000);

const PASSWORD = 'Xk9$mQ2vLp8#nR4wZ';
const OWN_PASSWORD = 'Pa7#pQ2!vL9@zR4$wN6%';

describeWithMongod('se connecter par un numéro que plusieurs comptes portent, sur un MongoDB réel', () => {
  let world: PhoneRegistrationWorld;
  let password: string;
  let ownPassword: string;
  beforeAll(async () => {
    world = await phoneRegistrationWorld();
    [password, ownPassword] = await Promise.all([hashPassword(PASSWORD), hashPassword(OWN_PASSWORD)]);
  });
  afterAll(async () => { await world?.stop(); });

  const login = (username: string, typed: string) => new AuthService(world.prisma as never, 'secret-de-test').authenticate({ username, password: typed });
  const opened = async (username: string, typed: string) => {
    const result = await login(username, typed);
    await world.prisma.userSession.deleteMany({});
    return result?.user.username ?? null;
  };
  const lockOf = (username: string) =>
    world.prisma.user.findFirstOrThrow({ where: { username }, select: { failedLoginAttempts: true, lockedUntil: true } });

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
