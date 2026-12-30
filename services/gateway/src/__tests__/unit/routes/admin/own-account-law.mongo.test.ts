/**
 * SUR SON PROPRE COMPTE, un membre de l'équipe suit la règle de tout le monde
 * (#26844) : joué sur un MongoDB réel par les vraies routes d'administration.
 *
 * @jest-environment node
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({ get: async () => null, set: async () => undefined, del: async () => undefined, setnxStrict: async () => true, delIfStrict: async () => true }),
}));
jest.mock('../../../../services/EmailService', () => ({ EmailService: function EmailService() { return { sendSecurityAlertEmail: async () => ({ success: true }) }; } }));

import { userAdminRoutes } from '../../../../routes/admin/users';
import { UserManagementService } from '../../../../services/admin/user-management.service';

jest.setTimeout(120_000);

const EMAIL = 'membre.equipe@example.org';
const PHONE = '+33611111111';
const NEW_EMAIL = 'autre@example.org';
const NEW_PHONE = '+33698765432';

describeWithMongod('sur son propre compte, un membre de l’équipe', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let caller = { id: '' };
  let role = 'ADMIN';

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('propre-compte'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('notificationService', { createNotification: async () => null, emitUserUpdated: async () => undefined } as never);
    app.decorate('authenticate', async (request: FastifyRequest) => {
      (request as unknown as { authContext: unknown }).authContext = {
        isAuthenticated: true, isAnonymous: false, userId: caller.id, registeredUser: { id: caller.id, role },
      };
    });
    await app.register(userAdminRoutes);
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    role = 'ADMIN';
    caller = await member('membre', { role: 'ADMIN', email: EMAIL, phoneNumber: PHONE });
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await prisma.adminAuditLog.deleteMany({});
    await prisma.securityEvent.deleteMany({});
    await prisma.user.deleteMany({});
  });

  const member = (username: string, fields: Record<string, unknown>) =>
    prisma.user.create({
      data: {
        username, emailVerifiedAt: new Date(0), phoneVerifiedAt: new Date(0), phoneCountryCode: 'FR',
        password: 'inerte', firstName: 'Ana', lastName: 'Bell', displayName: 'Ana Bell', systemLanguage: 'fr', ...fields,
      } as never,
      select: { id: true },
    });
  const write = (id: string, payload: Record<string, unknown>, family = '') => app.inject({ method: 'PATCH', url: `/admin/users/${id}${family}`, payload });
  const stored = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });

  const refusal = { success: false, code: 'OWN_ACCOUNT_USE_SETTINGS', message: expect.any(String) };

  it.each([
    ['une autre adresse', { email: NEW_EMAIL }],
    ['un autre numéro', { phoneNumber: NEW_PHONE }],
    ['un numéro retiré', { phoneNumber: null }],
    ['un autre pays pour le même numéro', { phoneCountryCode: 'ES' }],
    ['un compte à fermer', { isActive: false }],
    ['une autre adresse parmi une fiche entière', { displayName: 'Autre Nom', email: NEW_EMAIL, phoneNumber: PHONE }],
  ])('%s se change dans ses réglages, et rien ne s’écrit', async (_what, payload) => {
    const before = await stored(caller.id);
    const answer = await write(caller.id, payload);
    expect([answer.statusCode, answer.json()]).toEqual([403, expect.objectContaining(refusal)]);
    expect(await stored(caller.id)).toEqual(before);
  });

  it('la fiche entière renvoyée avec les mêmes contacts, écrits autrement, s’enregistre', async () => {
    const answer = await write(caller.id, { displayName: 'Autre Nom', email: EMAIL.toUpperCase(), phoneNumber: '06 11 11 11 11', phoneCountryCode: 'FR' });
    expect(answer.statusCode).toBe(200);
    expect(await stored(caller.id)).toMatchObject({ displayName: 'Autre Nom', email: EMAIL, phoneNumber: PHONE, emailVerifiedAt: new Date(0) });
  });

  it('un pays enregistré en minuscules est le même pays', async () => {
    await prisma.user.update({ where: { id: caller.id }, data: { phoneCountryCode: 'fr' } });
    expect((await write(caller.id, { displayName: 'Autre Nom', phoneNumber: PHONE, phoneCountryCode: 'FR' })).statusCode).toBe(200);
  });

  it.each([['une adresse en liste', { email: [EMAIL] }], ['un numéro qui n’est pas un texte', { phoneNumber: 33611111111 }]])(
    '%s est une requête malformée, et rien ne s’écrit',
    async (_what, payload) => {
      const before = await stored(caller.id);
      expect((await write(caller.id, { displayName: 'Autre Nom', ...payload })).statusCode).toBe(400);
      expect(await stored(caller.id)).toEqual(before);
    },
  );

  it.each([
    ['l’adresse', 'verifications', { emailVerified: true }],
    ['le numéro', 'verifications', { phoneVerified: true }],
    ['l’âge', 'verifications', { ageVerified: true }],
    ['le second facteur à retirer', 'security', { twoFactorEnabled: false }],
    ['le second facteur à armer', 'security', { twoFactorEnabled: true }],
    ['le compte à rouvrir après trop d’essais', 'security', { unlock: true }],
  ])('%s : la preuve se donne dans ses réglages', async (_what, family, payload) => {
    await prisma.user.update({ where: { id: caller.id }, data: { emailVerifiedAt: null, phoneVerifiedAt: null, twoFactorEnabledAt: new Date(1), twoFactorSecret: 'secret' } });
    const before = await stored(caller.id);
    const answer = await write(caller.id, payload, `/${family}`);
    expect([answer.statusCode, answer.json()]).toEqual([403, expect.objectContaining(refusal)]);
    expect(await stored(caller.id)).toEqual(before);
  });

  it.each([
    ['disable-2fa', {}],
    ['verify-email', { verified: true }],
    ['verify-phone', { verified: true }],
  ])('l’adresse historique %s suit la même loi', async (door, payload) => {
    const answer = await app.inject({ method: 'POST', url: `/admin/users/${caller.id}/${door}`, payload });
    expect([answer.statusCode, answer.json().code]).toEqual([403, 'OWN_ACCOUNT_USE_SETTINGS']);
  });

  it('le rang le plus haut suit la même règle', async () => {
    role = 'BIGBOSS';
    await prisma.user.update({ where: { id: caller.id }, data: { role: 'BIGBOSS' } });
    const answer = await write(caller.id, { email: NEW_EMAIL });
    expect([answer.statusCode, answer.json().code]).toEqual([403, 'OWN_ACCOUNT_USE_SETTINGS']);
  });

  it('l’identifiant écrit en majuscules n’ouvre pas d’autre chemin', async () => {
    const answer = await write(caller.id.toUpperCase(), { email: NEW_EMAIL });
    expect(answer.statusCode).toBe(403);
    expect((await stored(caller.id)).email).toBe(EMAIL);
  });

  it.each([
    ['son adresse', { email: EMAIL }, { email: NEW_EMAIL }],
    ['son pays', { phoneNumber: '611111111' }, { phoneCountryCode: 'ES' }],
  ])('une fiche inchangée ne revient pas sur %s, changé dans les réglages entre-temps', async (_what, unchanged, meanwhile) => {
    const update = UserManagementService.prototype.updateUser;
    jest.spyOn(UserManagementService.prototype, 'updateUser').mockImplementation(async function (this: UserManagementService, ...given) {
      await prisma.user.update({ where: { id: caller.id }, data: meanwhile });
      return update.apply(this, given);
    });
    expect((await write(caller.id, { displayName: 'Autre Nom', ...unchanged })).statusCode).toBe(200);
    expect(await stored(caller.id)).toMatchObject({ displayName: 'Autre Nom', email: EMAIL, phoneNumber: PHONE, phoneCountryCode: 'FR', ...meanwhile });
  });

  it('le compte d’un autre membre se change toujours depuis la console', async () => {
    const other = await member('titulaire', { role: 'USER', email: 'titulaire@example.org', phoneNumber: null, twoFactorEnabledAt: new Date(1), twoFactorSecret: 'secret' });
    expect((await write(other.id, { email: NEW_EMAIL })).statusCode).toBe(200);
    expect((await write(other.id, { ageVerified: true }, '/verifications')).statusCode).toBe(200);
    expect((await write(other.id, { twoFactorEnabled: false }, '/security')).statusCode).toBe(200);
    expect(await stored(other.id)).toMatchObject({ email: NEW_EMAIL, twoFactorEnabledAt: null });
  });
});
