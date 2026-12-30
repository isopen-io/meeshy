/**
 * L'équipe ne choisit pas non plus un pseudo qui se lit comme un numéro de
 * téléphone (#26845) ; celui qui existe déjà reste valable.
 *
 * @jest-environment node
 */
import { UserManagementService } from '../../../../services/admin/user-management.service';
import { describeWithMongod } from '../../../helpers/mongod-suite';
import { phoneRegistrationWorld, type PhoneRegistrationWorld } from '../../../helpers/phone-registration-world';

jest.setTimeout(120_000);

const PASSWORD = 'Xk9$mQ2vLp8#nR4wZ';

describeWithMongod('un pseudo qui se lit comme un numéro, choisi par l’équipe, sur un MongoDB réel', () => {
  let world: PhoneRegistrationWorld;
  beforeAll(async () => { world = await phoneRegistrationWorld(); });
  afterAll(async () => { await world?.stop(); });

  const team = () => new UserManagementService(world.prisma as never);

  it('il est refusé à l’équipe, à la création et au renommage', async () => {
    const account = await world.account('equipe-cible', null);
    const refusal = { name: 'AdminIdentifierTakenError', field: 'username' };

    await expect(team().createUser({
      username: '0611500006', email: 'equipe@example.com', password: PASSWORD, firstName: 'Une', lastName: 'Personne',
    } as never)).rejects.toMatchObject(refusal);
    await expect(team().updateUser(account.id, { username: '0611500007' } as never)).rejects.toMatchObject(refusal);
  });

  it('celui qui existe déjà reste valable quand sa fiche est renvoyée inchangée', async () => {
    const account = await world.account('0611500009', null);

    await team().updateUser(account.id, { username: '0611500009', firstName: 'Renvoyee' } as never);

    expect(await world.prisma.user.findUnique({ where: { id: account.id }, select: { username: true, firstName: true } }))
      .toEqual({ username: '0611500009', firstName: 'Renvoyee' });
  });
});
