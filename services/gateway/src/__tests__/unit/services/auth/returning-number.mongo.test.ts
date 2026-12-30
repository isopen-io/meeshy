/**
 * Un compte qui revient ne reprend pas un numéro qu'un autre titulaire a vérifié
 * depuis (#26845) : désactivé ou supprimé, il ne le tenait plus.
 *
 * @jest-environment node
 */
import { createHash } from 'crypto';
import Fastify, { type FastifyRequest } from 'fastify';
import { accountDeletionRoutes } from '../../../../routes/account-deletion';
import { deleteAccountRoutes } from '../../../../routes/me/delete-account';
import { returnWithOwnNumber } from '../../../../services/auth/returning-number';
import { getCacheStore } from '../../../../services/CacheStore';
import { EmailService } from '../../../../services/EmailService';
import { describeWithMongod } from '../../../helpers/mongod-suite';
import { phoneRegistrationWorld, type PhoneRegistrationWorld } from '../../../helpers/phone-registration-world';

jest.setTimeout(120_000);

const TOKEN = 'jeton-d-annulation';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

describeWithMongod('le numéro d’un compte qui revient, sur un MongoDB réel', () => {
  let world: PhoneRegistrationWorld;
  beforeAll(async () => { world = await phoneRegistrationWorld(); });
  afterAll(async () => { await world?.stop(); });
  afterEach(() => { jest.restoreAllMocks(); });

  const comeBack = (id: string) =>
    returnWithOwnNumber(world.prisma as never, id, (number) => world.prisma.user.update({ where: { id }, data: { isActive: true, ...number } }));

  it('annuler sa suppression rend le compte sans le numéro qu’un autre porte', async () => {
    const back = await world.account('revient-suppression', '+33611300001', { isActive: false, deletedAt: new Date() });
    await world.account('depuis-suppression', '+33611300001');
    await world.prisma.accountDeletionRequest.create({
      data: { userId: back.id, status: 'GRACE_PERIOD_EXPIRED', confirmTokenHash: 'confirme', cancelTokenHash: sha256(TOKEN), tokenExpiresAt: new Date(Date.now() + 60_000) },
    });
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', world.prisma as never);
    app.decorate('redis', undefined as never);
    await app.register(accountDeletionRoutes);

    const response = await app.inject({ method: 'POST', url: '/resolve', payload: { token: TOKEN, action: 'cancel' } });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(await world.prisma.user.findUnique({ where: { id: back.id }, select: { isActive: true } })).toEqual({ isActive: true });
    expect(await world.row('revient-suppression')).toMatchObject({
      phoneNumber: null, phoneCountryCode: null, phoneVerifiedAt: null, phoneTransferredAt: expect.any(Date),
    });
    expect(await world.holders('+33611300001')).toEqual(['depuis-suppression']);
  });

  it('redemander sa suppression après la précédente rend aussi le compte sans le numéro qu’un autre porte', async () => {
    const back = await world.account('revient-redemande', '+33611300007', { isActive: false, deletedAt: new Date(), emailVerifiedAt: null });
    await world.account('depuis-redemande', '+33611300007');
    const past = await world.prisma.accountDeletionRequest.create({
      data: { userId: back.id, status: 'GRACE_PERIOD_EXPIRED', confirmTokenHash: 'passe', cancelTokenHash: 'passe', tokenExpiresAt: new Date() },
    });
    jest.spyOn(EmailService.prototype, 'sendAccountDeletionConfirmEmail').mockResolvedValue({ success: true } as never);
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', world.prisma as never);
    app.decorate('authenticate', async (request: FastifyRequest) => {
      Object.assign(request, { authContext: { isAuthenticated: true, userId: back.id, registeredUser: { id: back.id } } });
    });
    await app.register(deleteAccountRoutes);

    const response = await app.inject({ method: 'DELETE', url: '/delete-account', payload: { confirmationPhrase: 'SUPPRIMER MON COMPTE' } });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(await world.prisma.accountDeletionRequest.findUnique({ where: { id: past.id }, select: { status: true } })).toEqual({ status: 'CANCELLED' });
    expect(await world.prisma.user.findUnique({ where: { id: back.id }, select: { isActive: true } })).toEqual({ isActive: true });
    expect(await world.row('revient-redemande')).toMatchObject({
      phoneNumber: null, phoneCountryCode: null, phoneVerifiedAt: null, phoneTransferredAt: expect.any(Date),
    });
    expect(await world.holders('+33611300007')).toEqual(['depuis-redemande']);
  });

  it('un numéro que personne n’a repris revient vérifié', async () => {
    const back = await world.account('revient-seul', '+33611300002', { isActive: false });

    await comeBack(back.id);

    expect(await world.holders('+33611300002')).toEqual(['revient-seul']);
  });

  it('un retour et une inscription au même instant ne laissent qu’un titulaire', async () => {
    const back = await world.account('revient-course', '+33611300003', { isActive: false });

    await Promise.all([comeBack(back.id), world.register('course-nouveau', { phoneNumber: '0611300003' })]);

    expect(await world.holders('+33611300003')).toHaveLength(1);
    expect(await world.prisma.user.findUnique({ where: { id: back.id }, select: { isActive: true } })).toEqual({ isActive: true });
  });

  it('quand le numéro ne peut pas être contrôlé, le compte revient avec un numéro à vérifier', async () => {
    const back = await world.account('revient-muet', '+33611300004', { isActive: false });
    jest.spyOn(getCacheStore(), 'setnxStrict').mockRejectedValue(new Error('magasin muet'));

    await comeBack(back.id);

    expect(await world.row('revient-muet')).toMatchObject({ phoneNumber: '+33611300004', phoneVerifiedAt: null });
    expect(await world.prisma.user.findUnique({ where: { id: back.id }, select: { isActive: true } })).toEqual({ isActive: true });
  });

  it('un compte déjà actif garde son numéro tel quel', async () => {
    const active = await world.account('deja-actif', '+33611300005');
    const lock = jest.spyOn(getCacheStore(), 'setnxStrict');

    await comeBack(active.id);

    expect(lock).not.toHaveBeenCalled();
    expect(await world.holders('+33611300005')).toEqual(['deja-actif']);
  });

  it('une réactivation qui échoue n’est pas rejouée', async () => {
    const back = await world.account('revient-echec', '+33611300006', { isActive: false });
    const reactivate = jest.fn(async () => { throw new Error('base muette'); });

    await expect(returnWithOwnNumber(world.prisma as never, back.id, reactivate)).rejects.toThrow('base muette');

    expect(reactivate).toHaveBeenCalledTimes(1);
  });
});
