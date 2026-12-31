/**
 * L'ancien titulaire d'un numéro l'apprend et garde l'accès à son compte
 * (#26845) : un e-mail et une notification dans sa langue, et un délai de grâce
 * entier pour prouver son adresse.
 *
 * @jest-environment node
 */
import { authUserCacheKey } from '../../../../middleware/auth';
import { getCacheStore } from '../../../../services/CacheStore';
import { AUTH_USER_SELECT } from '../../../../services/auth/auth-user-projection';
import { BLOCK_AFTER_DAYS, isActivationBlocked } from '../../../../services/auth/account-activation';
import { describeWithMongod } from '../../../helpers/mongod-suite';
import { phoneRegistrationWorld, type PhoneRegistrationWorld } from '../../../helpers/phone-registration-world';

jest.setTimeout(120_000);

const DAY_MS = 24 * 60 * 60 * 1000;
const LONG_AGO = new Date('2025-06-01T00:00:00.000Z');

describeWithMongod('l’ancien titulaire d’un numéro transféré, sur un MongoDB réel', () => {
  let world: PhoneRegistrationWorld;
  beforeAll(async () => { world = await phoneRegistrationWorld(); });
  afterAll(async () => { await world?.stop(); });
  afterEach(() => { jest.restoreAllMocks(); });

  const takeOver = async (username: string, national: string) => {
    const proof = await world.prove(national);
    const response = await world.register(username, { phoneNumber: national, phoneTransferToken: proof.token });
    await world.settled();
    return response;
  };
  const mailsTo = (username: string) => world.mails.filter(({ to }) => to === `${username}@example.com`);
  const alertsTo = (userId: string) => world.alerts.filter((alert) => alert.userId === userId);

  it('il reçoit un e-mail et une notification dans sa langue, sans le numéro entier', async () => {
    const old = await world.account('avis-ancien', '+33611100001', { systemLanguage: '', regionalLanguage: 'es', emailVerifiedAt: new Date() });

    expect((await takeOver('avis-nouveau', '0611100001')).statusCode).toBe(200);

    const [mail, ...otherMails] = mailsTo('avis-ancien');
    const [alert, ...otherAlerts] = alertsTo(old.id);
    expect([otherMails, otherAlerts]).toEqual([[], []]);
    expect(mail).toMatchObject({ language: 'es', label: 'Tu número de teléfono ha pasado a otra cuenta' });
    expect(alert).toMatchObject({ type: 'security_alert', priority: 'normal', lang: 'es', title: mail?.label, content: mail?.details });
    expect(mail?.details).toContain('01');
    expect(JSON.stringify([mail, alert])).not.toMatch(/11100001|avis-nouveau/);
  });

  it('une adresse jamais prouvée ne reçoit rien ; la notification dit ce qui garde le compte ouvert', async () => {
    const old = await world.account('doute-ancien', '+33611100002', { systemLanguage: 'en' });

    await takeOver('doute-nouveau', '0611100002');

    expect(mailsTo('doute-ancien')).toEqual([]);
    expect(alertsTo(old.id)).toEqual([expect.objectContaining({ content: expect.stringContaining('within 28 days') })]);
  });

  it('une adresse cédée ne reçoit rien, la notification part', async () => {
    const old = await world.account('cede-ancien', '+33611100003', { emailVerifiedAt: null, emailReleasedAt: new Date() });

    await takeOver('cede-nouveau', '0611100003');

    expect(mailsTo('cede-ancien')).toEqual([]);
    expect(alertsTo(old.id)).toHaveLength(1);
  });

  it('une nouvelle adresse prouvée après une adresse cédée reçoit l’e-mail', async () => {
    await world.account('reprouve-ancien', '+33611100009', { emailVerifiedAt: new Date(), emailReleasedAt: LONG_AGO });

    await takeOver('reprouve-nouveau', '0611100009');

    expect(mailsTo('reprouve-ancien')).toHaveLength(1);
  });

  it('un envoi en échec ne change rien au transfert ni à l’autre envoi', async () => {
    const old = await world.account('panne-ancien', '+33611100004', { emailVerifiedAt: new Date() });
    jest.spyOn(world.mailer, 'sendSecurityAlertEmail').mockRejectedValueOnce(new Error('fournisseur muet'));

    expect((await takeOver('panne-nouveau', '0611100004')).statusCode).toBe(200);

    expect(await world.holders('+33611100004')).toEqual(['panne-nouveau']);
    expect(alertsTo(old.id)).toHaveLength(1);
  });

  it('un compte ancien dont l’adresse n’est pas prouvée garde un délai entier à partir du transfert', async () => {
    const old = await world.account('delai-ancien', '+33611100005', { createdAt: LONG_AGO });

    await takeOver('delai-nouveau', '0611100005');

    const row = await world.prisma.user.findUniqueOrThrow({ where: { id: old.id }, select: AUTH_USER_SELECT });
    const inDays = (days: number) => new Date(Date.now() + days * DAY_MS);
    expect(row.phoneNumber).toBeNull();
    expect(isActivationBlocked(row, inDays(BLOCK_AFTER_DAYS - 1))).toBe(false);
    expect(isActivationBlocked(row, inDays(BLOCK_AFTER_DAYS + 1))).toBe(true);
  });

  it('l’identité servie aux deux comptes est relue en base', async () => {
    const old = await world.account('cache-ancien', '+33611100006');
    await getCacheStore().set(authUserCacheKey(old.id), JSON.stringify({ phoneNumber: '+33611100006' }), 300);

    await takeOver('cache-nouveau', '0611100006');

    expect(await getCacheStore().get(authUserCacheKey(old.id))).toBeNull();
  });

  it('un titulaire qui a changé de numéro entre-temps n’est pas prévenu d’un départ qui n’a pas eu lieu', async () => {
    const old = await world.account('change-ancien', '+33611100007');
    const proof = await world.prove('0611100007');
    await world.prisma.user.update({ where: { id: old.id }, data: { phoneNumber: '+33611100008' } });

    await world.register('change-nouveau', { phoneNumber: '0611100007', phoneTransferToken: proof.token });
    await world.settled();

    expect(alertsTo(old.id)).toEqual([]);
    expect(await world.row('change-ancien')).toMatchObject({ phoneNumber: '+33611100008', phoneTransferredAt: null });
  });
});
