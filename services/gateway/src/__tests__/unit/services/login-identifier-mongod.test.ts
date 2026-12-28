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

  it.each(['test.kilo', 'awa.meeshy@example.com', 't+', '.*'])('« %s » ne désigne personne', async (username) => {
    expect(await new AuthService(prisma, 'secret-de-test').authenticate({ username, password: PASSWORD })).toBeNull();
  });
});
