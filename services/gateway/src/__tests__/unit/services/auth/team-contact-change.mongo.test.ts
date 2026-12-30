/**
 * UN CONTACT CHANGÉ PAR L'ÉQUIPE (#26844), joué sur un MongoDB réel par les vraies
 * routes d'administration : le titulaire est prévenu, et un numéro que personne ne peut
 * contrôler ne s'écrit pas.
 *
 * @jest-environment node
 */
import crypto from 'crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, jest, describe } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

const mockStore = new Map<string, string>();
let mockStoreDown = false;
const mockAnswer = <T>(read: () => T): T => {
  if (mockStoreDown) throw new Error('redis indisponible');
  return read();
};
const mockCache = {
  get: async (key: string) => mockStore.get(key) ?? null,
  set: async (key: string, value: string) => { mockStore.set(key, value); },
  setnx: async (key: string, value: string) => (mockStore.has(key) ? false : (mockStore.set(key, value), true)),
  setnxStrict: async (key: string, value: string) => mockAnswer(() => (mockStore.has(key) ? false : (mockStore.set(key, value), true))),
  del: async (key: string) => { mockStore.delete(key); },
  getStrict: async (key: string) => mockAnswer(() => mockStore.get(key) ?? null),
  delIfStrict: async (key: string, value: string) => mockAnswer(() => (mockStore.get(key) === value ? mockStore.delete(key) : false)),
};
jest.mock('../../../../services/CacheStore', () => ({ getCacheStore: () => mockCache }));

const mockAlerts: Array<{ readonly to: string; readonly alertType: string; readonly details: string; readonly language: string }> = [];
const mockMailer = {
  sendSecurityAlertEmail: async (alert: (typeof mockAlerts)[number]) => { mockAlerts.push(alert); return { success: true }; },
};
jest.mock('../../../../services/EmailService', () => ({ EmailService: function EmailService() { return mockMailer; } }));
jest.mock('../../../../services/SmsService', () => ({ smsService: { sendVerificationCode: async () => ({ success: true }) } }));
jest.mock('../../../../services/notifications/contact-joined', () => ({ scheduleContactJoinedAnnouncement: jest.fn() }));
jest.mock('../../../../services/auth/contact-proof-engagement', () => ({ creditContactProof: jest.fn() }));

import { authUserCacheKey } from '../../../../middleware/auth';
import { userAdminRoutes } from '../../../../routes/admin/users';
import { verifyPhoneChange } from '../../../../routes/users/contact-change';
import { verifyContactChange } from '../../../../routes/users/contact-changes';
import { recordContactReplacement, CONTACT_HOLDER_SELECT } from '../../../../services/auth/contact-replacement';

jest.setTimeout(120_000);

const hashCode = (code: string): string => crypto.createHash('sha256').update(code).digest('hex');
const HOUR = 60 * 60 * 1000;
const EMAIL = 'ana.ancienne@example.org';
const PHONE = '+33612345678';
const NEW_EMAIL = 'ana.nouvelle@example.org';
const NEW_PHONE = '+33698765432';
const TEAM_EMAIL = 'membre.equipe@example.org';
const TEAM_PHONE = '+33611111111';

describeWithMongod('un contact changé par l’équipe, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let caller = { id: '', role: 'ADMIN', sessionId: '' };
  let rank = 0;
  const notices: Array<Record<string, unknown>> = [];

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('equipe'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('redis', null as never);
    app.decorate('notificationService', {
      createNotification: async (notice: Record<string, unknown>) => { notices.push(notice); return null; },
      emitUserUpdated: async () => undefined,
    } as never);
    app.decorate('authenticate', async (request: FastifyRequest) => {
      (request as unknown as { authContext: unknown }).authContext = {
        isAuthenticated: true, isAnonymous: false, userId: caller.id, sessionId: caller.sessionId, registeredUser: { id: caller.id, role: caller.role },
      };
    });
    await app.register(userAdminRoutes);
    await verifyPhoneChange(app);
    await verifyContactChange(app);
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    mockStore.clear();
    mockStoreDown = false;
    mockAlerts.length = 0;
    notices.length = 0;
    const admin = await account({ role: 'ADMIN', email: TEAM_EMAIL, phoneNumber: TEAM_PHONE, bio: '' });
    caller = { id: admin.id, role: 'ADMIN', sessionId: '' };
  });
  afterEach(async () => {
    await prisma.adminAuditLog.deleteMany({});
    await prisma.securityEvent.deleteMany({});
    await prisma.userSession.deleteMany({});
    await prisma.user.deleteMany({});
  });

  const account = (fields: Record<string, unknown> = {}) => {
    rank += 1;
    return prisma.user.create({
      data: {
        username: `membre${rank}`, email: EMAIL, emailVerifiedAt: new Date(0), phoneNumber: PHONE, phoneVerifiedAt: new Date(0), phoneCountryCode: 'FR',
        password: 'inerte', firstName: 'Ana', lastName: 'Bell', displayName: 'Ana Bell', systemLanguage: 'fr', ...fields,
      } as never,
    });
  };
  const write = (id: string, payload: Record<string, unknown>, family = '') => app.inject({ method: 'PATCH', url: `/admin/users/${id}${family}`, payload });
  const stored = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });
  const settled = () => new Promise((resolve) => setTimeout(resolve, 150));

  describe('ce que le titulaire apprend', () => {
    it('une adresse remplacée s’annonce dans l’app et à l’ancienne adresse vérifiée, jamais à la nouvelle', async () => {
      const holder = await account();
      mockStore.set(authUserCacheKey(holder.id), 'identité servie');
      expect((await write(holder.id, { email: NEW_EMAIL })).statusCode).toBe(200);
      await settled();
      expect(notices).toEqual([expect.objectContaining({ userId: holder.id, type: 'security_alert', title: 'L’équipe Meeshy a changé l’adresse e-mail de votre compte' })]);
      expect(mockAlerts).toEqual([expect.objectContaining({ to: EMAIL, alertType: 'email_team', language: 'fr' })]);
      expect(mockAlerts[0]?.details).not.toContain(NEW_EMAIL);
      expect(mockStore.has(authUserCacheKey(holder.id))).toBe(false);
    });

    it('un numéro changé s’annonce à l’adresse vérifiée, dans la langue du titulaire', async () => {
      const holder = await account({ systemLanguage: 'en' });
      expect((await write(holder.id, { phoneNumber: NEW_PHONE })).statusCode).toBe(200);
      await settled();
      expect(notices).toEqual([expect.objectContaining({ title: 'The Meeshy team changed the phone number of your account' })]);
      expect(mockAlerts).toEqual([expect.objectContaining({ to: EMAIL, alertType: 'phone_team', language: 'en' })]);
      expect(mockAlerts[0]?.details).toContain('32');
      expect(mockAlerts[0]?.details).not.toContain(NEW_PHONE);
    });

    it('un numéro retiré se dit retiré', async () => {
      const holder = await account();
      expect((await write(holder.id, { phoneNumber: null })).statusCode).toBe(200);
      await settled();
      expect(mockAlerts.map(({ details }) => details)).toEqual([expect.stringContaining('n’a plus de numéro')]);
    });

    it('les deux contacts changés ensemble s’annoncent chacun à l’ancienne adresse', async () => {
      const holder = await account();
      expect((await write(holder.id, { email: NEW_EMAIL, phoneNumber: NEW_PHONE })).statusCode).toBe(200);
      await settled();
      expect(mockAlerts.map(({ to, alertType }) => [to, alertType]).sort()).toEqual([[EMAIL, 'email_team'], [EMAIL, 'phone_team']]);
      expect(notices).toHaveLength(2);
    });

    it('sans adresse vérifiée, l’avis reste dans l’app', async () => {
      const holder = await account({ emailVerifiedAt: null });
      await write(holder.id, { email: NEW_EMAIL });
      await settled();
      expect([notices.length, mockAlerts.length]).toEqual([1, 0]);
    });

    it('la fiche renvoyée avec les mêmes contacts n’annonce rien', async () => {
      const holder = await account();
      expect((await write(holder.id, { displayName: 'Autre Nom', email: EMAIL, phoneNumber: PHONE })).statusCode).toBe(200);
      await settled();
      expect([notices.length, mockAlerts.length]).toEqual([0, 0]);
    });

    it.each([
      ['la même adresse', { email: NEW_EMAIL }],
      ['le même numéro', { phoneNumber: NEW_PHONE }],
      ['un numéro retiré', { phoneNumber: null }],
    ])('%s, huit fois en même temps : un changement, un avis, aucune erreur', async (_, payload) => {
      const holder = await account();
      const answers = await Promise.all(Array.from({ length: 8 }, () => write(holder.id, payload)));
      await settled();
      expect(answers.map(({ statusCode }) => statusCode)).toEqual(Array.from({ length: 8 }, () => 200));
      expect(await stored(holder.id)).toMatchObject(payload);
      expect([notices.length, mockAlerts.length, await prisma.securityEvent.count({ where: { userId: holder.id } })]).toEqual([1, 1, 1]);
    });

    it('le même code validé huit fois en même temps par la personne : un changement, un avis, aucune erreur', async () => {
      const holder = await account({ pendingPhoneNumber: NEW_PHONE, pendingPhoneVerificationCode: hashCode('123456'), pendingPhoneVerificationExpiry: new Date(Date.now() + HOUR), password: null });
      await prisma.userSession.create({ data: { userId: holder.id, sessionToken: 'jeton', createdAt: new Date(Date.now() - 72 * HOUR), expiresAt: new Date(Date.now() + HOUR) } as never });
      const session = await prisma.userSession.findFirstOrThrow({ where: { userId: holder.id } });
      caller = { id: holder.id, role: 'USER', sessionId: session.id };
      const answers = await Promise.all(Array.from({ length: 8 }, () => app.inject({ method: 'POST', url: '/users/me/verify-phone-change', payload: { code: '123456' } })));
      await settled();
      expect(answers.map(({ statusCode }) => statusCode).filter((status) => status !== 400).sort()).toEqual([200]);
      expect([notices.length, await prisma.securityEvent.count({ where: { userId: holder.id } })]).toEqual([1, 1]);
    });

    it('pendant une attente, l’adresse vérifiée d’avant l’apprend aussi', async () => {
      const holder = await account();
      await replacedByHolder(holder.id, new Date());
      await write(holder.id, { email: 'ana.equipe@example.org' });
      await settled();
      expect(mockAlerts.map(({ to }) => to).sort()).toEqual([EMAIL, NEW_EMAIL]);
    });
  });

  /** Le titulaire a remplacé son adresse sans mot de passe : l'attente court depuis `now`. */
  const replacedByHolder = async (id: string, now: Date) => {
    const holder = await prisma.user.findUniqueOrThrow({ where: { id }, select: CONTACT_HOLDER_SELECT });
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { email: NEW_EMAIL } });
      await recordContactReplacement(tx, { channel: 'email', holder, proof: 'seniority', now });
    });
  };

  describe('un numéro que personne ne peut contrôler pour le moment', () => {
    const unavailable = { success: false, code: 'PHONE_CHECK_UNAVAILABLE' };
    beforeEach(() => { mockStoreDown = true; });

    it('changé par l’équipe : rien ne s’écrit ni ne s’annonce, le geste se rejoue', async () => {
      const holder = await account();
      const answer = await write(holder.id, { phoneNumber: NEW_PHONE });
      await settled();
      expect([answer.statusCode, answer.json()]).toEqual([503, expect.objectContaining(unavailable)]);
      expect((await stored(holder.id)).phoneNumber).toBe(PHONE);
      expect([notices.length, mockAlerts.length]).toEqual([0, 0]);

      mockStoreDown = false;
      expect((await write(holder.id, { phoneNumber: NEW_PHONE })).statusCode).toBe(200);
    });

    it.each(['/users/me/verify-phone-change', '/users/me/contact-changes/phone/verify'])('validé par la personne sur %s : la demande reste, et le même code sert ensuite', async (url) => {
      const holder = await account({
        phoneNumber: null, phoneVerifiedAt: null, pendingPhoneNumber: NEW_PHONE,
        pendingPhoneVerificationCode: hashCode('123456'), pendingPhoneVerificationExpiry: new Date(Date.now() + HOUR),
      });
      caller = { id: holder.id, role: 'USER', sessionId: '' };
      const validate = () => app.inject({ method: 'POST', url, payload: { code: '123456' } });
      const answer = await validate();
      expect([answer.statusCode, answer.json()]).toEqual([503, expect.objectContaining(unavailable)]);
      expect(await stored(holder.id)).toMatchObject({ phoneNumber: null, pendingPhoneNumber: NEW_PHONE });

      mockStoreDown = false;
      expect((await validate()).statusCode).toBe(200);
      expect((await stored(holder.id)).phoneNumber).toBe(NEW_PHONE);
    });
  });
});
