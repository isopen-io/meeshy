/**
 * Se connecter avec son numéro ou une adresse à `+`, sur un MongoDB RÉEL et avec
 * le client de la passerelle : le `+` d'un identifiant n'est pas un motif.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';

// Le harnais remplace le client par un bouchon : ce témoin exige le vrai.
jest.mock('@meeshy/shared/prisma/client', () => jest.requireActual('../../../../../../packages/shared/prisma/client'));

import { AuthService } from '../../../services/AuthService';
import { createGatewayPrisma } from '../../../utils/gateway-prisma';
import { hashPassword } from '../../../utils/password-hash';

jest.setTimeout(120_000);

const PASSWORD = 'Kx7#pQ2!vL9@zR4$wN6%';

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
        account('3'.repeat(24), { username: '0612345681', email: 'pseudo-chiffres@example.com', password }),
        account('4'.repeat(24), { username: 'titulaire-81', email: 'titulaire-81@example.com', phoneNumber: '+33612345681', phoneVerifiedAt: at, password }),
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
    ['0612345681', 'titulaire-81'],
    ['pseudo-chiffres@example.com', '0612345681'],
  ])('« %s » ouvre « %s » : un numéro désigne d’abord le compte qui l’a vérifié', async (username, expected) => {
    const result = await new AuthService(prisma, 'secret-de-test').authenticate({ username, password: PASSWORD });

    expect(result?.user.username).toBe(expected);
  });

  it.each(['test.kilo', 'awa.meeshy@example.com', 't+', '.*'])('« %s » ne désigne personne', async (username) => {
    expect(await new AuthService(prisma, 'secret-de-test').authenticate({ username, password: PASSWORD })).toBeNull();
  });
});
