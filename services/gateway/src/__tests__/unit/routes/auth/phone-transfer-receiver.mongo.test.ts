/**
 * Un compte existant qui reçoit un numéro par transfert suit la loi des contacts
 * (#26844, #26845) : la preuve demandée pour remplacer un numéro vérifié, 48 h
 * avant que le numéro serve à récupérer le compte, et l'avis au contact déjà
 * vérifié. Un compte qui naît avec un numéro prouvé n'attend rien.
 *
 * @jest-environment node
 */
type Mail = { readonly to: string; readonly alertType: string; readonly language?: string };
const mockMails: Mail[] = [];
jest.mock('../../../../services/EmailService', () => ({
  EmailService: function EmailService() {
    return { sendSecurityAlertEmail: async (mail: Mail) => { mockMails.push(mail); return { success: true }; } };
  },
}));

import { createHash } from 'crypto';
import { authUserCacheKey } from '../../../../middleware/auth';
import { getCacheStore } from '../../../../services/CacheStore';
import { isContactRecoveryHeld } from '../../../../services/auth/contact-replacement';
import { describeWithMongod } from '../../../helpers/mongod-suite';
import { phoneRegistrationWorld, type Caller, type PhoneRegistrationWorld } from '../../../helpers/phone-registration-world';

jest.setTimeout(120_000);

describeWithMongod('recevoir un numéro sur un compte existant, sur un MongoDB réel', () => {
  let world: PhoneRegistrationWorld;
  beforeAll(async () => { world = await phoneRegistrationWorld(); });
  afterAll(async () => { await world?.stop(); });

  const initiate = (phoneNumber: string, caller: Caller) =>
    world.post('/phone-transfer/initiate', { phoneNumber, phoneCountryCode: 'FR', newUserId: caller.userId }, caller);
  const verify = (transferId: string, caller: Caller) =>
    world.post('/phone-transfer/verify', { transferId, code: world.codes.at(-1)?.code }, caller);
  const transfer = async (phoneNumber: string, caller: Caller) => {
    const opened = await initiate(phoneNumber, caller);
    expect(opened.statusCode).toBe(200);
    return verify(opened.json().data.transferId, caller);
  };
  const contactEvents = (userId: string) =>
    world.prisma.securityEvent.findMany({ where: { userId, eventType: { in: ['PHONE_REPLACED', 'PHONE_ADDED'] } }, select: { eventType: true, metadata: true } });
  const held = (userId: string) => isContactRecoveryHeld(world.prisma as never, { userId, channel: 'phone' });

  it('remplacer un numéro vérifié demande un appareil connecté depuis 48 h, et aucun SMS ne part avant', async () => {
    await world.account('demande-ancien', '+33611200001');
    const receiver = await world.account('demande-receveur', '+33611200002', { systemLanguage: 'en' });
    const sent = world.codes.length;

    const refused = await initiate('0611200001', await world.signedIn(receiver.id, 47));

    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ success: false, code: 'DEVICE_TOO_RECENT', availableAt: expect.any(String), message: expect.stringContaining('To protect your account') });
    expect(world.codes).toHaveLength(sent);
  });

  it('la validation demande la même preuve, et le code sert encore à l’appareil admis', async () => {
    await world.account('validation-ancien', '+33611200003');
    const receiver = await world.account('validation-receveur', '+33611200004');
    const senior = await world.signedIn(receiver.id, 49);
    const { transferId } = (await initiate('0611200003', senior)).json().data;

    const refused = await verify(transferId, await world.signedIn(receiver.id, 1));

    expect(refused.statusCode).toBe(403);
    expect(refused.json().code).toBe('DEVICE_TOO_RECENT');
    expect(await world.holders('+33611200003')).toEqual(['validation-ancien']);
    expect((await verify(transferId, senior)).statusCode).toBe(200);
    expect(await world.holders('+33611200003')).toEqual(['validation-receveur']);
  });

  it('sans session d’appareil, remplacer un numéro vérifié est refusé', async () => {
    await world.account('session-ancien', '+33611200005');
    const receiver = await world.account('session-receveur', '+33611200006');

    expect((await initiate('0611200005', { userId: receiver.id })).statusCode).toBe(401);
  });

  it('le numéro reçu attend 48 h avant de récupérer le compte, et le contact vérifié l’apprend', async () => {
    await world.account('avis-ancien', '+33611200007');
    const receiver = await world.account('avis-receveur', '+33611200008', { systemLanguage: 'es', emailVerifiedAt: new Date(0) });
    await getCacheStore().set(authUserCacheKey(receiver.id), '{}', 300);

    expect((await transfer('0611200007', await world.signedIn(receiver.id, 72))).statusCode).toBe(200);
    await world.settled();

    expect(await contactEvents(receiver.id)).toEqual([{ eventType: 'PHONE_REPLACED', metadata: { proof: 'seniority', recoveryHeld: true } }]);
    expect(await held(receiver.id)).toBe(true);
    expect(mockMails.filter(({ to }) => to === 'avis-receveur@example.com')).toEqual([expect.objectContaining({ alertType: 'phone_replaced', language: 'es' })]);
    expect(world.alerts.filter(({ userId }) => userId === receiver.id)).toEqual([expect.objectContaining({ type: 'security_alert', lang: 'es' })]);
    expect(await getCacheStore().get(authUserCacheKey(receiver.id))).toBeNull();
  });

  it('l’adresse d’avant l’attente est prévenue, même effacée aussitôt le transfert écrit', async () => {
    await world.account('effacee-ancien', '+33611200015');
    const receiver = await world.account('effacee-receveur', '+33611200016', { emailVerifiedAt: new Date() });
    await world.prisma.securityEvent.create({
      data: { userId: receiver.id, eventType: 'EMAIL_REPLACED', severity: 'HIGH', status: 'SUCCESS', metadata: { proof: 'none', recoveryHeld: true, emailBeforeHold: 'effacee-avant@example.com' } },
    });
    const { transferId } = (await initiate('0611200015', await world.signedIn(receiver.id, 72))).json().data;
    const write = world.prisma.$transaction.bind(world.prisma) as (...args: unknown[]) => Promise<unknown>;
    const spy = jest.spyOn(world.prisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
      const written = await write(...args);
      await world.prisma.securityEvent.updateMany({ where: { userId: receiver.id, eventType: 'EMAIL_REPLACED' }, data: { metadata: { recoveryHeld: true } } });
      return written;
    }) as never);

    const result = await world.phoneTransferService.verifyAndTransfer({
      transferId, code: world.codes.at(-1)?.code ?? '', ipAddress: '127.0.0.1', callerUserId: receiver.id, proof: 'seniority', language: 'fr',
    });
    spy.mockRestore();
    await world.settled();

    expect(result).toMatchObject({ success: true });
    expect(mockMails.map(({ to }) => to)).toEqual(expect.arrayContaining(['effacee-avant@example.com', 'effacee-receveur@example.com']));
  });

  it('un compte sans numéro vérifié le reçoit d’un appareil récent, avec la même attente', async () => {
    await world.account('premier-ancien', '+33611200009');
    const receiver = await world.account('premier-receveur', null);

    expect((await transfer('0611200009', await world.signedIn(receiver.id, 1))).statusCode).toBe(200);

    expect(await contactEvents(receiver.id)).toEqual([{ eventType: 'PHONE_ADDED', metadata: { proof: 'none', recoveryHeld: true } }]);
    expect(await held(receiver.id)).toBe(true);
  });

  it('sans preuve, l’écriture ne remplace pas un numéro vérifié depuis la demande', async () => {
    await world.account('relecture-ancien', '+33611200011');
    const receiver = await world.account('relecture-receveur', null);
    const { transferId } = (await initiate('0611200011', await world.signedIn(receiver.id, 1))).json().data;
    await world.prisma.user.update({ where: { id: receiver.id }, data: { phoneNumber: '+33611200012', phoneVerifiedAt: new Date() } });

    const result = await world.phoneTransferService.verifyAndTransfer({
      transferId, code: world.codes.at(-1)?.code ?? '', ipAddress: '127.0.0.1', callerUserId: receiver.id, proof: 'none', language: 'fr',
    });

    expect(result).toEqual({ success: false, error: 'transfer_expired' });
    expect(await world.holders('+33611200011')).toEqual(['relecture-ancien']);
    expect(await world.holders('+33611200012')).toEqual(['relecture-receveur']);
    expect(await contactEvents(receiver.id)).toEqual([]);
  });

  describe('le titulaire d’un numéro ne se le transfère pas', () => {
    const untouched = async (username: string, phoneNumber: string) => {
      const row = await world.row(username);
      expect(row).toMatchObject({ phoneNumber, phoneTransferredAt: null });
      expect(await world.prisma.securityEvent.count({ where: { userId: row?.id } })).toBe(0);
      expect(world.alerts.filter(({ userId }) => userId === row?.id)).toEqual([]);
      expect([...world.mails, ...mockMails].filter(({ to }) => to === `${username}@example.com`)).toEqual([]);
    };

    it('la demande est refusée, sans SMS, sans avis et sans événement', async () => {
      const holder = await world.account('soi-demande', '+33611200013', { emailVerifiedAt: new Date(0) });
      const sent = world.codes.length;

      const refused = await initiate('0611200013', await world.signedIn(holder.id, 72));
      await world.settled();

      expect(refused.json()).toMatchObject({ success: false, error: 'phone_not_found' });
      expect(world.codes).toHaveLength(sent);
      await untouched('soi-demande', '+33611200013');
    });

    it('un transfert déjà ouvert n’écrit rien', async () => {
      const holder = await world.account('soi-ouvert', '+33611200014', { emailVerifiedAt: new Date(0) });
      await getCacheStore().set('phone-transfer:deja-ouvert', JSON.stringify({
        fromUserId: holder.id, toUserId: holder.id, phoneNumber: '+33611200014', phoneCountryCode: 'FR',
        codeHash: createHash('sha256').update('123456').digest('hex'),
      }), 600);

      const result = await world.phoneTransferService.verifyAndTransfer({
        transferId: 'deja-ouvert', code: '123456', ipAddress: '127.0.0.1', callerUserId: holder.id, proof: 'seniority', language: 'fr',
      });
      await world.settled();

      expect(result).toEqual({ success: false, error: 'transfer_expired' });
      await untouched('soi-ouvert', '+33611200014');
    });
  });

  it('un compte qui naît avec un numéro prouvé n’attend rien', async () => {
    await world.account('naiss-ancien', '+33611200010');
    const proof = await world.prove('0611200010');

    await world.register('naiss-nouveau', { phoneNumber: '0611200010', phoneTransferToken: proof.token });

    const born = await world.row('naiss-nouveau');
    expect(born?.phoneNumber).toBe('+33611200010');
    expect(await contactEvents(born?.id ?? '')).toEqual([]);
    expect(await held(born?.id ?? '')).toBe(false);
  });
});
