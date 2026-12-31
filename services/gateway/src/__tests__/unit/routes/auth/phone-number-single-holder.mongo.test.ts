/**
 * Un numéro vérifié n'a qu'un titulaire (#26845) : le numéro repris est celui de
 * la preuve, la preuve sert une fois, et le compte naît sans numéro tant que le
 * transfert ne l'a pas posé.
 *
 * @jest-environment node
 */
import { createHash } from 'crypto';
import { activateContactChange } from '../../../../services/auth/contact-change-activation';
import { CONTACT_HOLDER_SELECT } from '../../../../services/auth/contact-replacement';
import { inContactTurn } from '../../../../services/auth/contact-turns';
import { proveEmailClaim } from '../../../../services/auth/email-claim';
import { hashEmailCode } from '../../../../services/auth/email-code';
import { verifyPhoneCode } from '../../../../services/auth/phone-verification';
import { phoneNumberLockKey } from '../../../../services/auth/phone-number-lock';
import { getCacheStore } from '../../../../services/CacheStore';
import { rememberGeo } from '../../../../services/GeoIPService';
import { describeWithMongod } from '../../../helpers/mongod-suite';
import { phoneRegistrationWorld, type PhoneRegistrationWorld } from '../../../helpers/phone-registration-world';

jest.setTimeout(120_000);

describeWithMongod('un numéro vérifié n’a qu’un titulaire, sur un MongoDB réel', () => {
  let world: PhoneRegistrationWorld;
  beforeAll(async () => { world = await phoneRegistrationWorld(); });
  afterAll(async () => { await world?.stop(); });
  afterEach(() => { jest.restoreAllMocks(); });

  it('reprendre son numéro le pose sur le nouveau compte et l’ôte de l’ancien', async () => {
    const old = await world.account('nominal-ancien', '+33611000001');
    const proof = await world.prove('0611000001');

    const response = await world.register('nominal-nouveau', { phoneNumber: '06 11 00 00 01', phoneTransferToken: proof.token });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.user).toMatchObject({ phoneNumber: '+33611000001', phoneVerifiedAt: expect.any(String) });
    expect(response.json().data.token).toEqual(expect.any(String));
    expect(response.json().data).not.toHaveProperty('phoneTransferFailed');
    expect(await world.holders('+33611000001')).toEqual(['nominal-nouveau']);
    expect(await world.row('nominal-ancien')).toMatchObject({ phoneNumber: null, phoneVerifiedAt: null });
    expect(await world.row('nominal-nouveau')).toMatchObject({ phoneTransferredFromUserId: old.id, phoneCountryCode: 'FR', profileCompletionRate: 60 });
  });

  it('le numéro d’une inscription est celui de sa preuve', async () => {
    await world.account('preuve-a', '+33611000002');
    await world.account('preuve-b', '+33611000003');
    const proof = await world.prove('0611000002');

    const response = await world.register('preuve-nouveau', { phoneNumber: '0611000003', phoneTransferToken: proof.token });

    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe('INVALID_TRANSFER_TOKEN');
    expect(await world.row('preuve-nouveau')).toBeNull();
    expect(await world.holders('+33611000002')).toEqual(['preuve-a']);
    expect(await world.holders('+33611000003')).toEqual(['preuve-b']);
  });

  it('un verrou perdu en attendant son tour ne donne pas un second titulaire', async () => {
    const value = '+33611000020';
    const change = async (username: string) => {
      const { id } = await world.account(username, null);
      await world.prisma.user.update({ where: { id }, data: { pendingPhoneNumber: value, pendingPhoneVerificationCode: 'secret' } });
      const holder = await world.prisma.user.findUniqueOrThrow({ where: { id }, select: CONTACT_HOLDER_SELECT });
      return { id, activate: () => activateContactChange({ prisma: world.prisma }, { channel: 'phone', holder, value, storedSecret: 'secret', proof: 'none', language: 'fr' }) };
    };
    const slow = await change('tour-lent');
    const quick = await change('tour-rapide');
    let endTurn = (): void => undefined;
    const busy = inContactTurn(slow.id, () => new Promise<void>((resolve) => { endTurn = resolve; }));

    const waiting = slow.activate();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await getCacheStore().del(phoneNumberLockKey(value));
    expect((await quick.activate()).kind).toBe('activated');
    endTurn();
    await busy;

    expect((await waiting).kind).toBe('value-taken');
    expect(await world.holders(value)).toEqual(['tour-rapide']);
  });

  it('une preuve refusée pour son numéro sert encore au bon', async () => {
    await world.account('reprise-ancien', '+33611000004');
    const proof = await world.prove('0611000004');
    await world.register('reprise-nouveau', { phoneNumber: '0611000005', phoneTransferToken: proof.token });

    const response = await world.register('reprise-nouveau', { phoneNumber: '0611000004', phoneTransferToken: proof.token });

    expect(response.statusCode).toBe(200);
    expect(await world.holders('+33611000004')).toEqual(['reprise-nouveau']);
  });

  it('une preuve sert une fois, même à deux inscriptions simultanées', async () => {
    await world.account('double-ancien', '+33611000006');
    const proof = await world.prove('0611000006');

    const responses = await Promise.all(
      ['double-un', 'double-deux'].map((username) => world.register(username, { phoneNumber: '0611000006', phoneTransferToken: proof.token })),
    );

    expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([200, 400]);
    expect(responses.find(({ statusCode }) => statusCode === 400)?.json().code).toBe('INVALID_TRANSFER_TOKEN');
    expect(await world.holders('+33611000006')).toHaveLength(1);
    expect(await world.prisma.user.count({ where: { username: { startsWith: 'double-' } } })).toBe(2);
  });

  it('annuler pendant l’inscription ne change pas le numéro créé', async () => {
    await world.account('annule-ancien', '+33611000007');
    const proof = await world.prove('0611000007');

    const going = world.register('annule-nouveau', { phoneNumber: '0611000007', phoneTransferToken: proof.token });
    await new Promise((resolve) => setTimeout(resolve, 60));
    await world.post('/phone-transfer/cancel', { transferId: proof.transferId });

    expect((await going).statusCode).toBe(200);
    expect(await world.holders('+33611000007')).toHaveLength(1);
  });

  it('un transfert annulé ne se présente plus', async () => {
    await world.account('caduc-ancien', '+33611000008');
    const proof = await world.prove('0611000008');
    await world.post('/phone-transfer/cancel', { transferId: proof.transferId });

    const response = await world.register('caduc-nouveau', { phoneNumber: '0611000008', phoneTransferToken: proof.token });

    expect(response.json().code).toBe('INVALID_TRANSFER_TOKEN');
    expect(await world.holders('+33611000008')).toEqual(['caduc-ancien']);
  });

  it('une inscription refusée rend sa preuve', async () => {
    await world.account('rendue-ancien', '+33611000009');
    await world.account('rendue-pris', null);
    const proof = await world.prove('0611000009');

    const refused = await world.register('rendue-pris', { email: 'rendue-neuve@example.com', phoneNumber: '0611000009', phoneTransferToken: proof.token });
    const accepted = await world.register('rendue-nouveau', { phoneNumber: '0611000009', phoneTransferToken: proof.token });

    expect(refused.json().code).toBe('USERNAME_TAKEN');
    expect(accepted.statusCode).toBe(200);
    expect(await world.holders('+33611000009')).toEqual(['rendue-nouveau']);
  });

  it('un numéro passé entre-temps à un troisième compte y reste, et la réponse le dit', async () => {
    const old = await world.account('tiers-ancien', '+33611000010');
    const proof = await world.prove('0611000010');
    await world.prisma.user.update({ where: { id: old.id }, data: { phoneNumber: null, phoneVerifiedAt: null } });
    await world.account('tiers-actuel', '+33611000010');

    const response = await world.register('tiers-nouveau', { phoneNumber: '0611000010', phoneTransferToken: proof.token });

    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({ phoneTransferFailed: true, token: expect.any(String) });
    expect(response.json().data.user.phoneNumber ?? null).toBeNull();
    expect(await world.row('tiers-nouveau')).toMatchObject({ phoneNumber: null, phoneVerifiedAt: null });
    expect(await world.holders('+33611000010')).toEqual(['tiers-actuel']);
  });

  it('un transfert que la base refuse laisse le compte sans numéro, et l’ancien avec le sien', async () => {
    await world.account('panne-ancien', '+33611000011');
    const proof = await world.prove('0611000011');
    jest.spyOn(world.prisma, '$transaction').mockRejectedValue(new Error('base indisponible'));

    const response = await world.register('panne-nouveau', { phoneNumber: '0611000011', phoneTransferToken: proof.token });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.phoneTransferFailed).toBe(true);
    expect(await world.row('panne-nouveau')).toMatchObject({ phoneNumber: null, phoneVerifiedAt: null });
    expect(await world.holders('+33611000011')).toEqual(['panne-ancien']);
  });

  it('dix inscriptions simultanées avec le même numéro libre n’en créent qu’une avec lui', async () => {
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, n) => world.register(`course-${n}`, { phoneNumber: '0611000012' })),
    );

    expect(responses.map(({ statusCode }) => statusCode)).toEqual(Array.from({ length: 10 }, () => 200));
    expect(responses.filter((response) => response.json().data.phoneOwnershipConflict === true)).toHaveLength(9);
    expect(await world.holders('+33611000012')).toHaveLength(1);
    expect(await world.prisma.user.count({ where: { username: { startsWith: 'course-' } } })).toBe(1);
  });

  it('reprendre un numéro et s’inscrire avec lui au même instant ne laissent qu’un titulaire', async () => {
    const old = await world.account('croise-ancien', '+33611000013');
    const proof = await world.prove('0611000013');
    await world.prisma.user.update({ where: { id: old.id }, data: { phoneNumber: null, phoneVerifiedAt: null } });

    await Promise.all([
      world.register('croise-repris', { phoneNumber: '0611000013', phoneTransferToken: proof.token }),
      world.register('croise-direct', { phoneNumber: '0611000013' }),
    ]);

    expect(await world.holders('+33611000013')).toHaveLength(1);
  });

  it('le transfert vers un compte existant obéit à la même règle', async () => {
    const old = await world.account('compte-ancien', '+33611000014');
    const receiver = await world.account('compte-receveur', null);
    const open = () => world.phoneTransferService.initiateTransfer({
      phoneNumber: '+33611000014', phoneCountryCode: 'FR', newUserId: receiver.id, language: 'fr', ipAddress: '127.0.0.1', userAgent: 'jest',
    });
    const { transferId } = await open();
    await world.prisma.user.update({ where: { id: old.id }, data: { phoneNumber: null, phoneVerifiedAt: null } });
    await world.account('compte-actuel', '+33611000014');

    const result = await world.phoneTransferService.verifyAndTransfer({
      transferId: transferId ?? '', code: world.codes.at(-1)?.code ?? '', ipAddress: '127.0.0.1', callerUserId: receiver.id, proof: 'none', language: 'fr',
    });

    expect(result).toEqual({ success: false, error: 'transfer_expired' });
    expect(await world.holders('+33611000014')).toEqual(['compte-actuel']);
  });

  it('un compte qui gagne son adresse s’active sans un numéro passé entre-temps à un autre', async () => {
    await world.account('adresse-ancien', null);
    await world.register('adresse-nouveau', { email: 'adresse-ancien@example.com', phoneNumber: '0611000015', claimEmail: true });
    await world.register('adresse-actuel', { phoneNumber: '0611000015' });
    await world.prisma.user.update({ where: { username: 'adresse-nouveau' }, data: { emailVerificationCode: hashEmailCode('123456') } });

    const outcome = await proveEmailClaim(world.prisma as never, { email: 'adresse-ancien@example.com', code: '123456' });

    expect(outcome.kind).toBe('proven');
    expect(await world.row('adresse-nouveau')).toMatchObject({ phoneNumber: null, phoneVerifiedAt: null });
    expect(await world.holders('+33611000015')).toEqual(['adresse-actuel']);
  });

  it('un compte qui gagne son adresse garde le numéro qu’il est seul à porter', async () => {
    await world.account('garde-ancien', null);
    await world.register('garde-nouveau', { email: 'garde-ancien@example.com', phoneNumber: '0611000016', claimEmail: true });
    await world.prisma.user.update({ where: { username: 'garde-nouveau' }, data: { emailVerificationCode: hashEmailCode('123456') } });

    await proveEmailClaim(world.prisma as never, { email: 'garde-ancien@example.com', code: '123456' });

    expect(await world.holders('+33611000016')).toEqual(['garde-nouveau']);
  });

  it('vérifier par SMS un numéro déjà porté par un autre compte est refusé', async () => {
    await world.account('sms-actuel', '+33611000017');
    await world.account('sms-second', null, {
      phoneNumber: '+33611000017',
      phoneVerificationCode: createHash('sha256').update('123456').digest('hex'),
      phoneVerificationExpiry: new Date(Date.now() + 60_000),
    });

    const result = await verifyPhoneCode(world.prisma, '+33611000017', '123456');

    expect(result.success).toBe(false);
    expect(await world.holders('+33611000017')).toEqual(['sms-actuel']);
  });

  it.each([
    ['porte un autre numéro', '1', { phoneNumber: '+33611009991' }],
    ['a reçu un autre code', '2', { phoneVerificationCode: 'une-autre-empreinte' }],
    ['est désactivé', '3', { isActive: false }],
  ])('le code ne vérifie que le compte tel qu’il l’a reçu : un compte qui %s entre-temps', async (_etat, rank, change) => {
    const phoneNumber = `+3361100992${rank}`;
    const account = await world.account(`relu-${rank}`, phoneNumber, {
      phoneVerifiedAt: null,
      phoneVerificationCode: createHash('sha256').update('123456').digest('hex'),
      phoneVerificationExpiry: new Date(Date.now() + 60_000),
    });
    const key = phoneNumberLockKey(phoneNumber);
    await getCacheStore().setnxStrict(key, 'un-autre-geste', 30);

    const verification = verifyPhoneCode(world.prisma as never, phoneNumber, '123456');
    await new Promise((resolve) => setTimeout(resolve, 150));
    await world.prisma.user.update({ where: { id: account.id }, data: change });
    await getCacheStore().del(key);

    expect(await verification).toEqual({ success: false, error: 'Code invalide.' });
    expect(await world.row(`relu-${rank}`)).toMatchObject({ phoneVerifiedAt: null });
  });

  it('le titulaire d’un numéro ou d’une adresse déjà pris se montre masqué, sans son image', async () => {
    const holder = await world.account('image-titulaire', '+33611009951', { avatar: '/api/v1/users/image-titulaire.jpg' });

    const byNumber = (await world.register('image-numero', { phoneNumber: '0611009951' })).json();
    const byEmail = (await world.register('image-adresse', { email: holder.email })).json();

    expect(byNumber.data.phoneOwnerInfo).toEqual({
      maskedDisplayName: 'i**e T**e', maskedUsername: 'i******e', maskedEmail: expect.any(String), phoneNumber: '+33611009951', phoneCountryCode: 'FR',
    });
    expect(byEmail).toMatchObject({ code: 'EMAIL_TAKEN', emailOwner: { maskedDisplayName: 'i**e T**e', maskedUsername: 'i******e' } });
    expect(JSON.stringify([byNumber, byEmail])).not.toMatch(/avatar|image-titulaire/);
  });

  it('quand le numéro ne peut pas être contrôlé, l’inscription dit de réessayer sans rien créer, et aboutit sans numéro', async () => {
    jest.spyOn(getCacheStore(), 'setnxStrict').mockRejectedValue(new Error('magasin muet'));

    const withNumber = await world.register('muet-numero', { phoneNumber: '0611009941' });
    const without = await world.register('muet-sans');

    expect(withNumber.statusCode).toBe(503);
    expect(withNumber.json()).toMatchObject({ success: false, code: 'PHONE_CHECK_UNAVAILABLE', error: expect.stringMatching(/Réessayez.*sans numéro/) });
    expect(withNumber.json()).not.toHaveProperty('field');
    expect(await world.row('muet-numero')).toBeNull();
    expect(without.statusCode).toBe(200);
    expect(without.json().data.token).toEqual(expect.any(String));
  });

  it.each([
    ['la lecture de la preuve', '1', 'getStrict'],
    ['la prise de la preuve', '2', 'setnxStrict'],
  ] as const)('une inscription avec preuve dont %s ne répond pas se rejoue telle quelle', async (_etape, rank, method) => {
    const phoneNumber = `+3361100993${rank}`;
    await world.account(`preuve-muette-${rank}`, phoneNumber);
    const proof = await world.prove(phoneNumber);
    const attempt = () => world.register(`preuve-reprise-${rank}`, { phoneNumber, phoneTransferToken: proof.token });
    const silent = jest.spyOn(getCacheStore(), method).mockRejectedValue(new Error('magasin muet'));

    const postponed = await attempt();
    silent.mockRestore();
    const retried = await attempt();

    expect(postponed.statusCode).toBe(503);
    expect(postponed.json()).toMatchObject({ success: false, code: 'PHONE_CHECK_UNAVAILABLE' });
    expect(retried.statusCode).toBe(200);
    expect(await world.holders(phoneNumber)).toEqual([`preuve-reprise-${rank}`]);
  });

  describe('la langue du SMS de reprise', () => {
    const FROM_ENGLISH_DEVICE = { headers: { 'x-device-locale': 'en-GB' } };
    const signup = (phoneNumber: string) => world.post(
      '/phone-transfer/initiate-registration', { phoneNumber, pendingUsername: 'langue-nouveau', pendingEmail: 'langue-nouveau@example.com' }, undefined, FROM_ENGLISH_DEVICE,
    );

    it('est celle du titulaire du numéro, au renvoi aussi', async () => {
      await world.account('langue-1', '+33611009961', { systemLanguage: 'de' });

      const opened = await signup('+33611009961');
      const resent = await world.post('/phone-transfer/resend', { transferId: opened.json().data.transferId });

      expect([opened.statusCode, resent.statusCode]).toEqual([200, 200]);
      expect(world.codes.slice(-2)).toEqual(Array.from({ length: 2 }, () => ({ to: '+33611009961', code: expect.any(String), language: 'de' })));
    });

    it('l’est aussi quand un compte existant demande le numéro', async () => {
      await world.account('langue-2', '+33611009962', { systemLanguage: 'it' });
      const receiver = await world.signedIn((await world.account('langue-3', null, { systemLanguage: 'es' })).id, 48);

      await world.post('/phone-transfer/initiate', { phoneNumber: '+33611009962', newUserId: receiver.userId }, receiver);

      expect(world.codes.at(-1)).toMatchObject({ to: '+33611009962', language: 'it' });
    });

    it('suit les langues du titulaire dans son ordre, puis celle de la personne qui demande', async () => {
      await world.account('langue-4', '+33611009963', { systemLanguage: 'ja', regionalLanguage: 'pt' });
      await world.account('langue-5', '+33611009964', { systemLanguage: 'ja' });

      await signup('+33611009963');
      await signup('+33611009964');

      expect(world.codes.slice(-2).map(({ language }) => language)).toEqual(['pt', 'en']);
    });
  });

  describe('un numéro saisi sans pays, depuis la Belgique', () => {
    const FROM_BELGIUM = { remoteAddress: '203.0.113.32' };
    const typed = '0470 12 34 5';
    const DORMANT_SINCE = new Date('2020-01-01');
    beforeAll(() => {
      rememberGeo(FROM_BELGIUM.remoteAddress, {
        ip: FROM_BELGIUM.remoteAddress, country: 'BE', countryName: 'Belgium', city: null, region: null, timezone: null, location: 'Belgium',
      });
    });

    it('est le même pour sa reprise et pour l’inscription', async () => {
      await world.account('pays-ancien', '+32470123451', { lastActiveAt: DORMANT_SINCE });
      const phoneNumber = `${typed}1`;

      const check = await world.post('/phone-transfer/check', { phoneNumber, firstName: 'pays-ancien', lastName: 'Titulaire' }, undefined, FROM_BELGIUM);
      const opened = await world.post(
        '/phone-transfer/initiate-registration', { phoneNumber, pendingUsername: 'pays-nouveau', pendingEmail: 'pays-nouveau@example.com' }, undefined, FROM_BELGIUM,
      );
      const verified = await world.post('/phone-transfer/verify-registration', { transferId: opened.json().data?.transferId ?? '', code: world.codes.at(-1)?.code ?? '' });
      const response = await world.register(
        'pays-nouveau', { phoneNumber, phoneCountryCode: undefined, phoneTransferToken: verified.json().data?.transferToken ?? 'aucun' }, FROM_BELGIUM,
      );

      expect(check.json().data.recoverySuggested).toBe(true);
      expect(opened.statusCode).toBe(200);
      expect(response.statusCode).toBe(200);
      expect(await world.row('pays-nouveau')).toMatchObject({ phoneNumber: '+32470123451', phoneCountryCode: 'BE' });
      expect(await world.holders('+32470123451')).toEqual(['pays-nouveau']);
    });

    it('est le même quand un compte existant le reprend', async () => {
      await world.account('pays-compte-ancien', '+32470123452');
      const receiver = await world.signedIn((await world.account('pays-compte', null)).id, 48);

      const opened = await world.post('/phone-transfer/initiate', { phoneNumber: `${typed}2`, newUserId: receiver.userId }, receiver, FROM_BELGIUM);

      expect(opened.statusCode).toBe(200);
      expect(world.codes.at(-1)?.to).toBe('+32470123452');
    });

    it('garde le pays que la personne déclare', async () => {
      await world.account('pays-declare', '+33470123453');

      const conflict = await world.register('pays-declare-2', { phoneNumber: `${typed}3` }, FROM_BELGIUM);
      const opened = await world.post(
        '/phone-transfer/initiate-registration',
        { phoneNumber: `${typed}3`, phoneCountryCode: 'FR', pendingUsername: 'attente', pendingEmail: 'attente@example.com' }, undefined, FROM_BELGIUM,
      );

      expect(conflict.json().data.phoneOwnerInfo).toMatchObject({ phoneNumber: '+33470123453', phoneCountryCode: 'FR' });
      expect(opened.statusCode).toBe(200);
    });

    it('se lit aussi quand ce pays est déclaré en minuscules', async () => {
      const response = await world.register('pays-minuscule', { phoneNumber: `${typed}4`, phoneCountryCode: 'be' });

      expect(response.statusCode).toBe(200);
      expect(await world.row('pays-minuscule')).toMatchObject({ phoneNumber: '+32470123454', phoneCountryCode: 'BE' });
    });
  });

  describe('un numéro saisi depuis un pays sans numérotation propre', () => {
    const FROM_ANTARCTICA = { remoteAddress: '203.0.113.33' };
    beforeAll(() => {
      rememberGeo(FROM_ANTARCTICA.remoteAddress, {
        ip: FROM_ANTARCTICA.remoteAddress, country: 'AQ', countryName: 'Antarctica', city: null, region: null, timezone: null, location: 'Antarctica',
      });
    });

    it.each([
      ['pole-1', '+33611009965', '+33611009965', 'FR'],
      ['pole-2', '+32470123455', '+32470123455', 'BE'],
      ['pole-3', '0611009966', '+33611009966', 'FR'],
    ])('« %s » s’inscrit avec %s', async (username, phoneNumber, expected, country) => {
      const response = await world.register(username, { phoneNumber, phoneCountryCode: undefined }, FROM_ANTARCTICA);

      expect(response.statusCode).toBe(200);
      expect(await world.row(username)).toMatchObject({ phoneNumber: expected, phoneCountryCode: country });
    });

    it('un pays déclaré ne se remplace pas : seul un numéro international se lit alors', async () => {
      const national = await world.register('pole-4', { phoneNumber: '0611009968', phoneCountryCode: 'AQ' });
      const international = await world.register('pole-5', { phoneNumber: '+33611009968', phoneCountryCode: 'AQ' });

      expect([national.statusCode, national.json().code]).toEqual([400, 'PHONE_INVALID']);
      expect(international.statusCode).toBe(200);
      expect(await world.row('pole-5')).toMatchObject({ phoneNumber: '+33611009968', phoneCountryCode: 'FR' });
    });

    it('reprend son numéro international', async () => {
      await world.account('pole-ancien', '+33611009967');

      const opened = await world.post(
        '/phone-transfer/initiate-registration', { phoneNumber: '+33611009967', pendingUsername: 'pole-nouveau', pendingEmail: 'pole-nouveau@example.com' }, undefined, FROM_ANTARCTICA,
      );

      expect(opened.statusCode).toBe(200);
    });
  });

  it('quand un autre compte tient le numéro trop longtemps, l’inscription dit aussi de réessayer', async () => {
    jest.spyOn(getCacheStore(), 'setnxStrict').mockResolvedValue(false);

    const response = await world.register('occupe', { phoneNumber: '0611009942' });

    expect([response.statusCode, response.json().code]).toEqual([503, 'PHONE_CHECK_UNAVAILABLE']);
    expect(await world.row('occupe')).toBeNull();
  });
});
