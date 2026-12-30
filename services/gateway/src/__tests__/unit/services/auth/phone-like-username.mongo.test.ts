/**
 * Un pseudo qui se lit comme un numéro de téléphone ne se choisit plus (#26845),
 * par aucune porte ; celui qui existe déjà reste valable.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyRequest } from 'fastify';
import { updateUsername } from '../../../../routes/users/profile';
import { generateUsername } from '../../../../services/auth/registration-identity';
import { readsAsPhoneNumber } from '../../../../utils/login-identifier';
import { hashPassword } from '../../../../utils/password-hash';
import { describeWithMongod } from '../../../helpers/mongod-suite';
import { phoneRegistrationWorld, type PhoneRegistrationWorld } from '../../../helpers/phone-registration-world';

jest.setTimeout(120_000);

const PASSWORD = 'Xk9$mQ2vLp8#nR4wZ';
const PHONE_LIKE = ['0611500001', '06-11-50-00-01', '0033611500001', '33611500001'];

describeWithMongod('un pseudo qui se lit comme un numéro de téléphone, sur un MongoDB réel', () => {
  let world: PhoneRegistrationWorld;
  beforeAll(async () => { world = await phoneRegistrationWorld(); });
  afterAll(async () => { await world?.stop(); });

  const rename = async (userId: string, newUsername: string) => {
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', world.prisma as never);
    app.decorate('redis', undefined as never);
    app.decorate('authenticate', async (request: FastifyRequest) => {
      Object.assign(request, { authContext: { isAuthenticated: true, userId, registeredUser: { id: userId } } });
    });
    await app.register(updateUsername);
    const response = await app.inject({ method: 'PATCH', url: '/users/me/username', payload: { newUsername, currentPassword: PASSWORD } });
    await app.close();
    return response;
  };

  it.each(PHONE_LIKE)('« %s » est refusé à l’inscription comme un pseudo pris, avec d’autres à proposer', async (username) => {
    const response = await world.register(username, { email: 'inscription@example.com' });

    expect([response.statusCode, response.json().code]).toEqual([409, 'USERNAME_TAKEN']);
    expect(response.json().suggestions.length).toBeGreaterThan(0);
    expect(PHONE_LIKE).not.toEqual(expect.arrayContaining(response.json().suggestions));
    expect(await world.row(username)).toBeNull();
  });

  it('des chiffres qui ne font pas un numéro restent un pseudo', async () => {
    expect((await world.register('19901231', { email: 'date@example.com' })).statusCode).toBe(200);
  });

  it('un pseudo que le serveur tire d’une adresse n’en est pas un non plus', async () => {
    const username = await generateUsername(world.prisma.user as never, { email: '0611500003@example.com' });

    expect(username).toContain('0611500003');
    expect(readsAsPhoneNumber(username)).toBe(false);
  });

  it('il est refusé au changement de pseudo, comme un pseudo pris', async () => {
    const account = await world.account('renomme', null, { password: await hashPassword(PASSWORD) });

    const refused = await rename(account.id, '0611500005');
    const accepted = await rename(account.id, 'renomme-ok');

    expect([refused.statusCode, refused.json().error]).toEqual([400, 'This username is already taken']);
    expect(accepted.statusCode).toBe(200);
  });
});
