/**
 * Un compte que l'équipe rouvre suit la règle de tout compte qui revient
 * (#26845) : un numéro vérifié n'a qu'un titulaire (`auth/returning-number`).
 *
 * @jest-environment node
 */
import { UserManagementService } from '../../../../services/admin/user-management.service';
import { getCacheStore } from '../../../../services/CacheStore';
import { describeWithMongod } from '../../../helpers/mongod-suite';
import { phoneRegistrationWorld, type PhoneRegistrationWorld } from '../../../helpers/phone-registration-world';

jest.setTimeout(120_000);

describeWithMongod('un compte rouvert par l’équipe, sur un MongoDB réel', () => {
  let world: PhoneRegistrationWorld;
  beforeAll(async () => { world = await phoneRegistrationWorld(); });
  afterAll(async () => { await world?.stop(); });
  afterEach(() => { jest.restoreAllMocks(); });

  const team = () => new UserManagementService(world.prisma as never);
  const doors = [
    ['réactivé', { isActive: false, deactivatedAt: new Date() }, (id: string) => team().updateStatus(id, { isActive: true })],
    ['restauré', { isActive: false, deletedAt: new Date() }, (id: string) => team().restoreUser(id)],
  ] as const;
  const isActive = async (id: string) => (await world.prisma.user.findUnique({ where: { id }, select: { isActive: true } }))?.isActive;

  it.each(doors.map((door, index) => [...door, index] as const))('%s : il revient sans le numéro qu’un autre porte', async (_name, closed, reopen, index) => {
    const phone = `+3361140001${index}`;
    const back = await world.account(`equipe-repris-${index}`, phone, closed);
    await world.account(`equipe-depuis-${index}`, phone);

    await reopen(back.id);

    expect(await isActive(back.id)).toBe(true);
    expect(await world.row(`equipe-repris-${index}`)).toMatchObject({ phoneNumber: null, phoneVerifiedAt: null, phoneTransferredAt: expect.any(Date) });
    expect(await world.holders(phone)).toEqual([`equipe-depuis-${index}`]);
  });

  it.each(doors.map((door, index) => [...door, index] as const))('%s : un numéro que personne n’a repris revient vérifié', async (_name, closed, reopen, index) => {
    const phone = `+3361140002${index}`;
    const back = await world.account(`equipe-seul-${index}`, phone, closed);

    await reopen(back.id);

    expect(await world.holders(phone)).toEqual([`equipe-seul-${index}`]);
  });

  it.each(doors.map((door, index) => [...door, index] as const))('%s : quand le numéro ne peut pas être contrôlé, il est à vérifier de nouveau', async (_name, closed, reopen, index) => {
    const phone = `+3361140003${index}`;
    const back = await world.account(`equipe-muet-${index}`, phone, closed);
    jest.spyOn(getCacheStore(), 'setnxStrict').mockRejectedValue(new Error('magasin muet'));

    await reopen(back.id);

    expect(await isActive(back.id)).toBe(true);
    expect(await world.row(`equipe-muet-${index}`)).toMatchObject({ phoneNumber: phone, phoneVerifiedAt: null });
  });

  it('désactiver un compte ne touche pas à son numéro', async () => {
    const leaving = await world.account('equipe-part', '+33611400040');
    await team().updateStatus(leaving.id, { isActive: false });
    expect(await world.row('equipe-part')).toMatchObject({ phoneNumber: '+33611400040', phoneVerifiedAt: expect.any(Date) });
  });
});
