/**
 * Se connecter avec son numéro ou une adresse à `+`, sur un MongoDB RÉEL et avec
 * le client de la passerelle : le `+` d'un identifiant n'est pas un motif.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';

// Le harnais remplace le client par un bouchon : ce témoin exige le vrai.
jest.mock('@meeshy/shared/prisma/client', () => jest.requireActual('../../../../../../packages/shared/prisma/client'));

import bcrypt from 'bcrypt';
import { PasswordNotSetError } from '../../../errors/custom-errors';
import { AuthService } from '../../../services/AuthService';
import { createGatewayPrisma } from '../../../utils/gateway-prisma';
import { hashPassword } from '../../../utils/password-hash';

jest.setTimeout(120_000);

const PASSWORD = 'Kx7#pQ2!vL9@zR4$wN6%';
const OTHER_PASSWORD = 'Ty4&hB8?cM3*sD5=fG1+';

describeWithMongod('se connecter avec son identifiant, sur un MongoDB réel', () => {
  const configuredUrl = process.env.DATABASE_URL;
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof createGatewayPrisma>;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    process.env.DATABASE_URL = mongo.url('login_identifier');
    prisma = createGatewayPrisma();
    const seed = realPrisma(process.env.DATABASE_URL);
    const at = { $date: new Date().toISOString() };
    const account = (_id: string, fields: Record<string, unknown>) => ({
      _id: { $oid: _id }, firstName: 'A', lastName: 'B', role: 'USER', isActive: true, isOnline: false, systemLanguage: 'fr',
      createdAt: at, updatedAt: at, lastActiveAt: at, emailVerifiedAt: at, ...fields,
    });
    const password = await hashPassword(PASSWORD);
    await seed.$runCommandRaw({
      insert: 'User',
      documents: [
        // Un compte au numéro VIDE, premier en base : aucun autre identifiant ne doit y mener.
        account('c'.repeat(24), { username: 'sans-numero', email: 'sans-numero@example.com', phoneNumber: '', password: await hashPassword('autre') }),
        account('d'.repeat(24), { username: 'test-kilo', email: 'awa+meeshy@example.com', phoneNumber: '+33612345678', password }),
        // Le même numéro sur deux comptes : saisi par l'un, vérifié par l'autre, plus récent.
        account('e'.repeat(24), { username: 'numero-saisi', email: 'numero-saisi@example.com', phoneNumber: '+33612345679', password }),
        account('f'.repeat(24), { username: 'numero-verifie', email: 'numero-verifie@example.com', phoneNumber: '+33612345679', phoneVerifiedAt: at, password }),
        // Un pseudo fait des chiffres d'un numéro, et le compte qui a vérifié ce numéro.
        account('3'.repeat(24), { username: '0612345681', email: 'pseudo-chiffres@example.com', password: await hashPassword(OTHER_PASSWORD) }),
        account('4'.repeat(24), { username: 'titulaire-81', email: 'titulaire-81@example.com', phoneNumber: '+33612345681', phoneVerifiedAt: at, password }),
        // La même chose, le titulaire du numéro étant le premier en base.
        account('5'.repeat(24), { username: 'titulaire-82', email: 'titulaire-82@example.com', phoneNumber: '+33612345682', phoneVerifiedAt: at, password }),
        account('6'.repeat(24), { username: '0612345682', email: 'pseudo-chiffres-2@example.com', password: await hashPassword(OTHER_PASSWORD) }),
        // Un seul compte, dont le pseudo est aussi le numéro qu'il a vérifié.
        account('7'.repeat(24), { username: '0612345683', email: 'pseudo-et-numero@example.com', phoneNumber: '+33612345683', phoneVerifiedAt: at, password }),
        // Un pseudo fait de chiffres, sans mot de passe, et le titulaire du numéro.
        account('8'.repeat(24), { username: '0612345684', email: 'sans-mot-de-passe@example.com' }),
        account('9'.repeat(24), { username: 'titulaire-84', email: 'titulaire-84@example.com', phoneNumber: '+33612345684', phoneVerifiedAt: at, password }),
        // Le titulaire vérifié n'est plus actif : le compte qui a saisi le numéro reste joignable.
        account('1'.repeat(24), { username: 'titulaire-parti', email: 'titulaire-parti@example.com', phoneNumber: '+33612345680', phoneVerifiedAt: at, isActive: false, password }),
        account('2'.repeat(24), { username: 'numero-restant', email: 'numero-restant@example.com', phoneNumber: '+33612345680', password }),
      ],
    } as never);
    await seed.$disconnect();
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
    process.env.DATABASE_URL = configuredUrl;
  });

  it.each([
    '+33612345678', '+33 6 12 34 56 78', '06 12 34 56 78', '0033612345678',
    'awa+meeshy@example.com', 'AWA+Meeshy@Example.com', 'test-kilo', 'Test-Kilo',
  ])('« %s » retrouve le compte', async (username) => {
    const result = await new AuthService(prisma, 'secret-de-test').authenticate({ username, password: PASSWORD });

    expect(result?.user.username).toBe('test-kilo');
  });

  it.each([
    ['+33612345679', 'numero-verifie'],
    ['06 12 34 56 79', 'numero-verifie'],
    ['numero-saisi', 'numero-saisi'],
    ['numero-saisi@example.com', 'numero-saisi'],
    ['+33612345680', 'numero-restant'],
    ['+33612345681', 'titulaire-81'],
    ['06 12 34 56 81', 'titulaire-81'],
    ['+33612345682', 'titulaire-82'],
  ])('« %s » ouvre « %s » : un numéro désigne d’abord le compte qui l’a vérifié', async (username, expected) => {
    const result = await new AuthService(prisma, 'secret-de-test').authenticate({ username, password: PASSWORD });

    expect(result?.user.username).toBe(expected);
  });

  describe('quand la saisie est à la fois un pseudo et le numéro vérifié d’un autre', () => {
    const service = () => new AuthService(prisma, 'secret-de-test');
    const failures = async (...usernames: string[]) => {
      const rows = await prisma.user.findMany({ where: { username: { in: usernames } }, select: { username: true, failedLoginAttempts: true } });
      return usernames.map((name) => rows.find((row) => row.username === name)?.failedLoginAttempts ?? 0);
    };
    const forgetFailures = () => prisma.user.updateMany({ data: { failedLoginAttempts: 0, lockedUntil: null, lockedReason: null } });
    beforeEach(async () => { await forgetFailures(); });
    afterEach(() => { jest.restoreAllMocks(); });

    it.each([
      ['0612345681', 'titulaire-81'],
      ['0612345682', 'titulaire-82'],
    ])('« %s » : le mot de passe dit lequel des deux comptes s’ouvre', async (username, holder) => {
      expect((await service().authenticate({ username, password: OTHER_PASSWORD }))?.user.username).toBe(username);
      expect((await service().authenticate({ username, password: PASSWORD }))?.user.username).toBe(holder);
    });

    it('un mot de passe qui n’ouvre aucun des deux compte un échec sur chacun', async () => {
      expect(await service().authenticate({ username: '0612345681', password: 'ni-l-un-ni-l-autre' })).toBeNull();

      expect(await failures('0612345681', 'titulaire-81')).toEqual([1, 1]);
    });

    it('ouvrir le compte du pseudo ne compte rien au titulaire du numéro', async () => {
      await service().authenticate({ username: '0612345681', password: OTHER_PASSWORD });

      expect(await failures('0612345681', 'titulaire-81')).toEqual([0, 0]);
    });

    it('ouvrir le compte du titulaire laisse l’essai compté sur le pseudo', async () => {
      await service().authenticate({ username: '0612345681', password: PASSWORD });

      expect(await failures('0612345681', 'titulaire-81')).toEqual([1, 0]);
    });

    it('le compte du pseudo fermé par ses échecs laisse entrer le titulaire du numéro', async () => {
      await prisma.user.updateMany({
        where: { username: '0612345681' },
        data: { failedLoginAttempts: 10, lockedUntil: new Date(Date.now() + 600_000), lockedReason: 'FAILED_LOGIN' },
      });

      expect((await service().authenticate({ username: '0612345681', password: PASSWORD }))?.user.username).toBe('titulaire-81');
      expect(await service().authenticate({ username: '0612345681', password: OTHER_PASSWORD })).toBeNull();
    });

    it('les deux mots de passe se comparent ensemble : le refus dure comme celui d’un seul compte', async () => {
      const real = bcrypt.compare.bind(bcrypt);
      const running = { now: 0, most: 0 };
      jest.spyOn(bcrypt, 'compare').mockImplementation((async (data: string, hash: string) => {
        running.now += 1;
        running.most = Math.max(running.most, running.now);
        try { return await real(data, hash); } finally { running.now -= 1; }
      }) as never);

      await service().authenticate({ username: '0612345681', password: 'ni-l-un-ni-l-autre' });

      expect(running.most).toBe(2);
    });

    it('un compte dont le pseudo est son propre numéro n’est essayé qu’une fois', async () => {
      expect(await service().authenticate({ username: '0612345683', password: 'faux' })).toBeNull();
      expect(await failures('0612345683')).toEqual([1]);
      expect((await service().authenticate({ username: '0612345683', password: PASSWORD }))?.user.username).toBe('0612345683');
    });

    it('un pseudo sans mot de passe n’empêche pas le titulaire d’entrer, et le dit quand rien ne s’ouvre', async () => {
      expect((await service().authenticate({ username: '0612345684', password: PASSWORD }))?.user.username).toBe('titulaire-84');
      await expect(service().authenticate({ username: '0612345684', password: 'faux' })).rejects.toBeInstanceOf(PasswordNotSetError);
      expect(await failures('0612345684', 'titulaire-84')).toEqual([0, 1]);
    });
  });

  it.each(['test.kilo', 'awa.meeshy@example.com', 't+', '.*'])('« %s » ne désigne personne', async (username) => {
    expect(await new AuthService(prisma, 'secret-de-test').authenticate({ username, password: PASSWORD })).toBeNull();
  });
});
