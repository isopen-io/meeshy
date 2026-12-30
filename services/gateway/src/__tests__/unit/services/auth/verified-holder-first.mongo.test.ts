/**
 * Un numéro désigne d'abord le compte qui l'a vérifié (#26845) : à la
 * récupération et à la reprise d'un numéro comme à la connexion.
 *
 * @jest-environment node
 */
import { getCacheStore } from '../../../../services/CacheStore';
import { PhonePasswordResetService } from '../../../../services/PhonePasswordResetService';
import { describeWithMongod } from '../../../helpers/mongod-suite';
import { phoneRegistrationWorld, type PhoneRegistrationWorld } from '../../../helpers/phone-registration-world';

jest.setTimeout(120_000);

describeWithMongod('le compte qu’un numéro désigne, sur un MongoDB réel', () => {
  let world: PhoneRegistrationWorld;
  beforeAll(async () => { world = await phoneRegistrationWorld(); });
  afterAll(async () => { await world?.stop(); });

  const recover = (phoneNumber: string) =>
    new PhonePasswordResetService(world.prisma as never, getCacheStore(), {} as never, { lookup: async () => null } as never)
      .lookupByPhone({ phoneNumber, countryCode: 'FR', ipAddress: '198.51.100.7', userAgent: 'jest' });
  const accountOf = async (tokenId: string | undefined) =>
    (await world.prisma.phonePasswordResetToken.findUnique({ where: { id: tokenId ?? '0'.repeat(24) }, select: { user: { select: { username: true } } } }))?.user.username;

  it('un compte plus ancien qui porte le numéro sans l’avoir vérifié ne masque pas son titulaire', async () => {
    await world.account('porteur-1', '+33611520001', { phoneVerifiedAt: null });
    const holder = await world.account('titulaire-1', '+33611520001');

    const recovery = await recover('0611520001');

    expect(recovery.success).toBe(true);
    expect(await accountOf(recovery.tokenId)).toBe('titulaire-1');
    expect(await world.phoneTransferService.checkPhoneOwnership('+33611520001')).toMatchObject({ exists: true, ownerId: holder.id });
  });

  it('sans titulaire vérifié, les réponses restent celles d’avant', async () => {
    await world.account('porteur-2', '+33611520002', { phoneVerifiedAt: null });

    expect(await recover('0611520002')).toEqual({ success: false, error: 'phone_not_verified' });
    expect(await recover('0611520003')).toEqual({ success: false, error: 'user_not_found' });
    expect(await world.phoneTransferService.checkPhoneOwnership('+33611520002')).toEqual({ exists: false });
    expect(await world.phoneTransferService.checkPhoneOwnership('+33611520003')).toEqual({ exists: false });
  });
});
