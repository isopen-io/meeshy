/**
 * Un numéro qui quitte un compte n'en ouvre plus la récupération (#26845) : le
 * code parti dessus et le jeton qu'il a pu ouvrir sont révoqués avec lui.
 *
 * @jest-environment node
 */
import { createHash } from 'crypto';
import { getCacheStore } from '../../../../services/CacheStore';
import { PhonePasswordResetService } from '../../../../services/PhonePasswordResetService';
import { returnWithOwnNumber } from '../../../../services/auth/returning-number';
import { describeWithMongod } from '../../../helpers/mongod-suite';
import { phoneRegistrationWorld, type PhoneRegistrationWorld } from '../../../helpers/phone-registration-world';

jest.setTimeout(120_000);

const CODE = '482913';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const REVOKED = { code: 'token_expired', resetTokenRevoked: true };

describeWithMongod('la récupération d’un compte dont le numéro s’en va, sur un MongoDB réel', () => {
  let world: PhoneRegistrationWorld;
  beforeAll(async () => { world = await phoneRegistrationWorld(); });
  afterAll(async () => { await world?.stop(); });
  afterEach(() => { jest.restoreAllMocks(); });

  /** Un code parti sur le numéro du compte, et un jeton de réinitialisation déjà ouvert. Rend ce qu'il en reste. */
  const startRecovery = async (userId: string) => {
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    const sms = await world.prisma.phonePasswordResetToken.create({ data: { userId, codeHash: sha256(CODE), expiresAt, verificationStep: 'CODE_PENDING' } });
    const reset = await world.prisma.passwordResetToken.create({ data: { userId, tokenHash: sha256(`jeton-${userId}`), expiresAt } });
    return async () => {
      const service = new PhonePasswordResetService(world.prisma as never, getCacheStore(), {} as never, {} as never);
      const verified = await service.verifyCode({ tokenId: sms.id, code: CODE, ipAddress: '198.51.100.1', userAgent: 'jest' });
      const row = await world.prisma.passwordResetToken.findUniqueOrThrow({ where: { id: reset.id } });
      return { code: verified.success ? 'accepted' : verified.error, resetTokenRevoked: row.isRevoked };
    };
  };

  it('une inscription qui reprend le numéro révoque la récupération de l’ancien titulaire', async () => {
    const old = await world.account('quitte-1', '+33611400001');
    const whatRemains = await startRecovery(old.id);
    const proof = await world.prove('0611400001');

    const response = await world.register('reprend-1', { phoneNumber: '0611400001', phoneTransferToken: proof.token });

    expect(response.statusCode).toBe(200);
    expect(await world.holders('+33611400001')).toEqual(['reprend-1']);
    expect(await whatRemains()).toEqual(REVOKED);
  });

  describe('quand un compte existant reprend le numéro', () => {
    const takeOver = async (receiverId: string, phoneNumber: string) => {
      const caller = await world.signedIn(receiverId, 48);
      const opened = await world.post('/phone-transfer/initiate', { phoneNumber, newUserId: receiverId }, caller);
      return world.post('/phone-transfer/verify', { transferId: opened.json().data?.transferId ?? '', code: world.codes.at(-1)?.code ?? '' }, caller);
    };

    it('celle de l’ancien titulaire est révoquée', async () => {
      const old = await world.account('quitte-2', '+33611400002');
      const receiver = await world.account('reprend-2', null);
      const whatRemains = await startRecovery(old.id);

      expect((await takeOver(receiver.id, '+33611400002')).statusCode).toBe(200);

      expect(await world.holders('+33611400002')).toEqual(['reprend-2']);
      expect(await whatRemains()).toEqual(REVOKED);
    });

    it('celle du compte qui reçoit l’est aussi : son numéro précédent est remplacé', async () => {
      await world.account('quitte-4', '+33611400007');
      const receiver = await world.account('reprend-4', '+33611400003');
      const whatRemains = await startRecovery(receiver.id);

      expect((await takeOver(receiver.id, '+33611400007')).statusCode).toBe(200);

      expect(await world.holders('+33611400007')).toEqual(['reprend-4']);
      expect(await whatRemains()).toEqual(REVOKED);
    });
  });

  it('un compte qui revient sans le numéro qu’un autre porte revient sans la récupération de ce numéro', async () => {
    const back = await world.account('quitte-3', '+33611400004', { isActive: false });
    await world.account('reprend-3', '+33611400004');
    const whatRemains = await startRecovery(back.id);

    await returnWithOwnNumber(world.prisma as never, back.id, (number) =>
      world.prisma.user.update({ where: { id: back.id }, data: { isActive: true, ...number } }));

    expect(await world.row('quitte-3')).toMatchObject({ phoneNumber: null });
    expect(await whatRemains()).toEqual(REVOKED);
  });

  it('un numéro qui ne bouge pas garde la sienne : une preuve jamais employée, un compte qui revient avec le sien', async () => {
    const kept = await world.account('garde-1', '+33611400005');
    const back = await world.account('garde-2', '+33611400006', { isActive: false });
    const [keptRemains, backRemains] = [await startRecovery(kept.id), await startRecovery(back.id)];

    await world.prove('0611400005');
    await returnWithOwnNumber(world.prisma as never, back.id, (number) =>
      world.prisma.user.update({ where: { id: back.id }, data: { isActive: true, ...number } }));

    const untouched = { code: 'accepted', resetTokenRevoked: false };
    expect([await keptRemains(), await backRemains()]).toEqual([untouched, untouched]);
  });
});
