/**
 * REMPLACER UN CONTACT VÉRIFIÉ DEMANDE UNE PREUVE (#26844), joué de bout en bout
 * sur un MongoDB réel : les deux familles de routes, puis les portes que le
 * contact ouvre (réinitialisation par e-mail et par SMS, code et lien de
 * connexion).
 *
 * @jest-environment node
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, jest, describe } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

const mockStore = new Map<string, string>();
const mockCache = {
  get: async (key: string) => mockStore.get(key) ?? null,
  set: async (key: string, value: string) => { mockStore.set(key, value); },
  setnx: async (key: string, value: string) => (mockStore.has(key) ? false : (mockStore.set(key, value), true)),
  setnxStrict: async (key: string, value: string) => mockCache.setnx(key, value),
  del: async (key: string) => { mockStore.delete(key); },
  getStrict: async (key: string) => mockStore.get(key) ?? null,
  delIfStrict: async (key: string, value: string) => (mockStore.get(key) === value ? mockStore.delete(key) : false),
};
jest.mock('../../../../services/CacheStore', () => ({ getCacheStore: () => mockCache }));

type Mail = { readonly kind: string; readonly to: string } & Record<string, unknown>;
const mockMails: Mail[] = [];
const mockSend = (kind: string) => async (data: Record<string, unknown>) => {
  mockMails.push({ ...data, kind, to: String(data.to) });
  return { success: true };
};
const mockMailer = {
  sendEmailChangeVerification: mockSend('change'),
  sendSecurityAlertEmail: mockSend('alert'),
  sendPasswordResetEmail: mockSend('reset'),
  sendLoginCodeEmail: mockSend('login-code'),
  sendEmailVerification: mockSend('verification'),
};
jest.mock('../../../../services/EmailService', () => ({ EmailService: function EmailService() { return mockMailer; } }));

const mockTexts: Array<{ readonly to: string; readonly code: string }> = [];
const mockSms = {
  sendVerificationCode: async (to: string, code: string) => { mockTexts.push({ to, code }); return { success: true, provider: 'test' }; },
  sendPasswordResetCode: async (to: string, code: string) => { mockTexts.push({ to, code }); return { success: true, provider: 'test' }; },
};
jest.mock('../../../../services/SmsService', () => ({ smsService: mockSms }));

jest.mock('../../../../services/notifications/contact-joined', () => ({ scheduleContactJoinedAnnouncement: jest.fn() }));
jest.mock('../../../../services/auth/contact-proof-engagement', () => ({ creditContactProof: jest.fn() }));

import { initiateEmailChange, initiatePhoneChange, resendEmailChangeVerification, verifyEmailChange, verifyPhoneChange } from '../../../../routes/users/contact-change';
import { initiateContactChange, resendContactChangeVerification, verifyContactChange } from '../../../../routes/users/contact-changes';
import { authUserCacheKey } from '../../../../middleware/auth';
import { MagicLinkService } from '../../../../services/MagicLinkService';
import { PasswordResetService } from '../../../../services/PasswordResetService';
import { PhonePasswordResetService } from '../../../../services/PhonePasswordResetService';
import { startAccountFromEmail } from '../../../../services/auth/account-from-email';
import { verifyEmailProof } from '../../../../services/auth/email-proof.service';
import { phoneNumberLockKey } from '../../../../services/auth/phone-number-lock';
import { sendPhoneVerificationCode, verifyPhoneCode } from '../../../../services/auth/phone-verification';
import { UserManagementService } from '../../../../services/admin/user-management.service';
import { hashPassword, verifyPassword } from '../../../../utils/password-hash';

jest.setTimeout(120_000);

const HOUR = 60 * 60 * 1000;
const PASSWORD = 'Ancien-Secret#2026';
const NEW_PASSWORD = 'Xk9$mQ2vLp8#nR4wZ';
const OLD_EMAIL = 'ana.ancienne@example.org';
const NEW_EMAIL = 'ana.nouvelle@example.org';
const OLD_PHONE = '+33612345678';
const NEW_PHONE = '+33698765432';
const REQUEST = { ipAddress: '203.0.113.7', userAgent: 'jest' };

type Account = { readonly id: string; readonly username: string };

describeWithMongod('remplacer un contact vérifié, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let caller: { userId: string; sessionId: string } = { userId: '', sessionId: '' };
  let passwordHash = '';
  let rank = 0;
  const notices: Array<Record<string, unknown>> = [];
  /** Ce qui se passe ENTRE la lecture d'une demande en attente et l'écriture qui suit. */
  let meanwhile: (() => Promise<unknown>) | null = null;
  const interleaved = (client: PrismaClient): PrismaClient => {
    const user = new Proxy(client.user, {
      get: (target, method) => {
        const member = Reflect.get(target, method);
        if (method !== 'findUnique') return typeof member === 'function' ? member.bind(target) : member;
        return async (args: { select?: Record<string, unknown> }) => {
          const row = await target.findUnique(args as never);
          const step = meanwhile;
          if (!step || !(args.select?.pendingEmailVerificationToken || args.select?.pendingPhoneVerificationCode)) return row;
          meanwhile = null;
          await step();
          return row;
        };
      },
    });
    return new Proxy(client, {
      get: (target, name) => {
        if (name === 'user') return user;
        const member = Reflect.get(target, name);
        return typeof member === 'function' ? member.bind(target) : member;
      },
    });
  };

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('contact'));
    passwordHash = await hashPassword(PASSWORD);
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', interleaved(prisma) as never);
    app.decorate('redis', null as never);
    app.decorate('notificationService', { createNotification: async (notice: Record<string, unknown>) => { notices.push(notice); return null; } } as never);
    app.decorate('authenticate', async (request: FastifyRequest) => {
      (request as unknown as { authContext: unknown }).authContext = {
        isAuthenticated: true, userId: caller.userId, sessionId: caller.sessionId, registeredUser: { id: caller.userId },
      };
    });
    for (const register of [initiateEmailChange, verifyEmailChange, resendEmailChangeVerification, initiatePhoneChange, verifyPhoneChange, initiateContactChange, verifyContactChange, resendContactChangeVerification]) {
      await register(app);
    }
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(() => {
    mockStore.clear();
    mockMails.length = 0;
    mockTexts.length = 0;
    notices.length = 0;
    meanwhile = null;
  });
  afterEach(async () => {
    await prisma.passwordResetToken.deleteMany({});
    await prisma.phonePasswordResetToken.deleteMany({});
    await prisma.magicLinkToken.deleteMany({});
    await prisma.securityEvent.deleteMany({});
    await prisma.userSession.deleteMany({});
    await prisma.user.deleteMany({});
  });

  /** Un compte et la session qui appelle, ouverte il y a `sessionHours`. */
  const signedIn = async (sessionHours: number, fields: Record<string, unknown> = {}): Promise<Account> => {
    rank += 1;
    const user = await prisma.user.create({
      data: {
        username: `ana${rank}`, email: OLD_EMAIL, emailVerifiedAt: new Date(0), phoneNumber: OLD_PHONE, phoneVerifiedAt: new Date(0),
        password: passwordHash, firstName: 'Ana', lastName: 'B', displayName: 'Ana B', systemLanguage: 'fr', ...fields,
      },
    });
    await signIn(user.id, sessionHours);
    return { id: user.id, username: user.username };
  };
  const signIn = async (userId: string, sessionHours: number): Promise<void> => {
    rank += 1;
    const session = await prisma.userSession.create({
      data: { userId, sessionToken: `session-${rank}`, expiresAt: new Date(Date.now() + 30 * 24 * HOUR), createdAt: new Date(Date.now() - sessionHours * HOUR) },
    });
    caller = { userId, sessionId: session.id };
  };

  const post = (url: string, payload: Record<string, unknown> = {}) => app.inject({ method: 'POST', url, payload });
  const settled = () => new Promise((resolve) => setTimeout(resolve, 150));
  const contacts = (id: string) => prisma.user.findUniqueOrThrow({ where: { id }, select: { email: true, phoneNumber: true, pendingEmail: true, pendingPhoneNumber: true } });
  const secretOf = (link: unknown): string => {
    const url = new URL(String(link));
    return new URLSearchParams(url.hash.slice(1)).get('token') ?? url.searchParams.get('token') ?? '';
  };
  const changeToken = (): string => secretOf(mockMails.filter(({ kind }) => kind === 'change').at(-1)?.verificationLink);

  /** Le parcours des apps installées. */
  const replaceEmail = async (extra: Record<string, unknown> = {}) => {
    const asked = await post('/users/me/change-email', { newEmail: NEW_EMAIL, ...extra });
    if (asked.statusCode !== 200) return asked;
    return post('/users/me/verify-email-change', { token: changeToken() });
  };
  const replacePhone = async (extra: Record<string, unknown> = {}) => {
    const asked = await post('/users/me/change-phone', { newPhoneNumber: NEW_PHONE, ...extra });
    if (asked.statusCode !== 200) return asked;
    return post('/users/me/verify-phone-change', { code: mockTexts.at(-1)?.code });
  };

  /** Chaque porte rend ce qu'elle a donné au contact : un nouveau mot de passe, ou une session. */
  const resetByEmail = async (account: Account, email: string): Promise<boolean> => {
    const service = new PasswordResetService(prisma, mockCache as never, mockMailer as never, { lookup: async () => null } as never, '');
    const answer = await service.requestPasswordReset({ email, ...REQUEST });
    expect(answer.success).toBe(true);
    const mail = mockMails.filter(({ kind }) => kind === 'reset').at(-1);
    if (!mail) return false;
    return completeReset(service, account, secretOf(mail.resetLink));
  };
  const completeReset = async (service: PasswordResetService, account: Account, token: string): Promise<boolean> => {
    await service.completePasswordReset({ token, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD, ...REQUEST });
    const { password } = await prisma.user.findUniqueOrThrow({ where: { id: account.id }, select: { password: true } });
    return verifyPassword(NEW_PASSWORD, password);
  };
  const resetBySms = async (account: Account, email: string, phoneNumber: string): Promise<boolean> => {
    const service = new PhonePasswordResetService(prisma, mockCache as never, mockSms as never, { lookup: async () => null } as never);
    const found = await service.lookupByPhone({ phoneNumber, countryCode: 'FR', ...REQUEST });
    if (!found.tokenId) return false;
    const identified = await service.verifyIdentity({ tokenId: found.tokenId, fullUsername: account.username, fullEmail: email, ...REQUEST });
    if (!identified.codeSent) return false;
    const proven = await service.verifyCode({ tokenId: found.tokenId, code: mockTexts.at(-1)?.code ?? '', ...REQUEST });
    if (!proven.resetToken) return false;
    const reset = new PasswordResetService(prisma, mockCache as never, mockMailer as never, { lookup: async () => null } as never, '');
    return completeReset(reset, account, proven.resetToken);
  };
  /** Une récupération par SMS arrêtée au code envoyé : `prove` le rend. */
  const codeSentTo = async (account: Account, email: string, phoneNumber: string) => {
    const service = new PhonePasswordResetService(prisma, mockCache as never, mockSms as never, { lookup: async () => null } as never);
    const { tokenId = '' } = await service.lookupByPhone({ phoneNumber, countryCode: 'FR', ...REQUEST });
    await service.verifyIdentity({ tokenId, fullUsername: account.username, fullEmail: email, ...REQUEST });
    const code = mockTexts.at(-1)?.code ?? '';
    return { tokenId, code, prove: () => service.verifyCode({ tokenId, code, ...REQUEST }) };
  };
  const resetByEmailService = () => new PasswordResetService(prisma, mockCache as never, mockMailer as never, { lookup: async () => null } as never, '');
  const openByCode = async (email: string): Promise<boolean> => {
    const outcome = await startAccountFromEmail(
      { prisma, throttle: mockCache as never, mailer: mockMailer as never, frontendUrl: 'https://meeshy.test', register: async () => { throw new Error('aucune création attendue'); } },
      { email, door: 'email-only' },
    );
    expect(outcome).toEqual({ kind: 'verification-required', accountCreated: false, email });
    const mail = mockMails.filter(({ kind }) => kind === 'login-code').at(-1);
    if (!mail) return false;
    return (await verifyEmailProof(prisma, { email, code: String(mail.code) })).success;
  };
  const digestLink = (account: Account) => new MagicLinkService(prisma, mockCache as never).issueLoginTokenForUser(account.id);
  /** Le temps passe : tout ce qui s'est écrit a `hours` de plus. */
  const later = async (hours: number) => {
    for (const { id, createdAt } of await prisma.securityEvent.findMany({ select: { id: true, createdAt: true } })) {
      await prisma.securityEvent.update({ where: { id }, data: { createdAt: new Date(createdAt.getTime() - hours * HOUR) } });
    }
    mockStore.clear();
  };

  describe('la preuve demandée', () => {
    it('sans mot de passe, un appareil connecté depuis moins de 48 h attend, et rien n’est posé', async () => {
      const account = await signedIn(47);

      for (const refused of [await replaceEmail(), await replacePhone()]) {
        expect(refused.statusCode).toBe(403);
        const body = refused.json();
        expect(body).toMatchObject({ success: false, code: 'DEVICE_TOO_RECENT' });
        expect(body.message).toContain('48 h');
        expect(new Date(body.availableAt).getTime()).toBeGreaterThan(Date.now());
      }
      expect(await contacts(account.id)).toEqual({ email: OLD_EMAIL, phoneNumber: OLD_PHONE, pendingEmail: null, pendingPhoneNumber: null });
      expect(mockMails).toEqual([]);
      expect(mockTexts).toEqual([]);
    });

    it('avec le mot de passe, un appareil récent remplace les deux contacts', async () => {
      const account = await signedIn(1);

      expect((await replaceEmail({ currentPassword: PASSWORD })).statusCode).toBe(200);
      expect((await replacePhone({ currentPassword: PASSWORD })).statusCode).toBe(200);
      expect(await contacts(account.id)).toMatchObject({ email: NEW_EMAIL, phoneNumber: NEW_PHONE });
    });

    it('un mot de passe fourni et faux est refusé, même depuis un appareil ancien', async () => {
      await signedIn(500);

      for (const refused of [await replaceEmail({ currentPassword: 'faux' }), await replacePhone({ currentPassword: 'faux' })]) {
        expect(refused.statusCode).toBe(400);
        expect(refused.json().error).toBe('Current password is incorrect');
      }
    });

    it('un premier contact, ou un contact jamais vérifié, se pose sans preuve depuis un appareil récent', async () => {
      const bare = { emailVerifiedAt: null, phoneNumber: null, phoneVerifiedAt: null };
      const account = await signedIn(1, bare);
      expect((await replacePhone()).statusCode).toBe(200);
      expect(await contacts(account.id)).toMatchObject({ phoneNumber: NEW_PHONE });
      await prisma.user.deleteMany({});

      const other = await signedIn(1, bare);
      expect((await replaceEmail()).statusCode).toBe(200);
      expect(await contacts(other.id)).toMatchObject({ email: NEW_EMAIL });
      await settled();
      expect(notices).toEqual([
        expect.objectContaining({ userId: account.id, title: 'Un numéro a été ajouté à votre compte' }),
        expect.objectContaining({ userId: other.id, title: 'Une adresse e-mail a été ajoutée à votre compte' }),
      ]);
      expect(mockMails.filter(({ kind }) => kind === 'alert')).toEqual([]);
    });

    it('une demande sans preuve enregistrée se juge à la validation, dans les deux familles', async () => {
      const { hashToken } = await import('../../../../routes/users/contact-change');
      const pending = {
        pendingEmail: NEW_EMAIL, pendingEmailVerificationToken: hashToken('jeton'), pendingEmailVerificationExpiry: new Date(Date.now() + HOUR),
        pendingPhoneNumber: NEW_PHONE, pendingPhoneVerificationCode: hashToken('123456'), pendingPhoneVerificationExpiry: new Date(Date.now() + HOUR),
      };
      const account = await signedIn(47, pending);
      const attempts: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
        ['/users/me/verify-email-change', { token: 'jeton' }],
        ['/users/me/verify-phone-change', { code: '123456' }],
        ['/users/me/contact-changes/email/verify', { code: 'jeton' }],
        ['/users/me/contact-changes/phone/verify', { code: '123456' }],
      ];
      for (const [url, payload] of attempts) {
        const refused = await post(url, payload);
        expect([url, refused.statusCode, refused.json().code]).toEqual([url, 403, 'DEVICE_TOO_RECENT']);
      }
      expect(await contacts(account.id)).toMatchObject({ email: OLD_EMAIL, phoneNumber: OLD_PHONE });

      await signIn(account.id, 49);
      expect((await post('/users/me/verify-email-change', { token: 'jeton' })).statusCode).toBe(200);
      expect((await post('/users/me/verify-phone-change', { code: '123456' })).statusCode).toBe(200);
      expect(await contacts(account.id)).toMatchObject({ email: NEW_EMAIL, phoneNumber: NEW_PHONE });
    });

    it('la preuve donnée à la demande vaut à la validation depuis un autre appareil, renvoi compris', async () => {
      const account = await signedIn(49);
      expect((await post('/users/me/change-email', { newEmail: NEW_EMAIL })).statusCode).toBe(200);
      expect((await post('/users/me/resend-email-change-verification')).statusCode).toBe(200);

      await signIn(account.id, 0);
      expect((await post('/users/me/verify-email-change', { token: changeToken() })).statusCode).toBe(200);

      expect((await post('/users/me/contact-changes', { channel: 'phone', value: NEW_PHONE, currentPassword: PASSWORD })).statusCode).toBe(200);
      expect((await post('/users/me/contact-changes/phone/resend')).statusCode).toBe(200);
      expect((await post('/users/me/contact-changes/phone/verify', { code: mockTexts.at(-1)?.code })).statusCode).toBe(200);
      expect(await contacts(account.id)).toMatchObject({ email: NEW_EMAIL, phoneNumber: NEW_PHONE });
    });
  });

  describe('ce que le changement laisse derrière lui', () => {
    const cached = (account: Account) => mockStore.get(authUserCacheKey(account.id)) ?? null;

    it('l’ancien contact est prévenu, le nouveau est masqué, et l’identité mise en cache est oubliée', async () => {
      const account = await signedIn(49);
      mockStore.set(authUserCacheKey(account.id), 'identité');

      expect((await replaceEmail()).statusCode).toBe(200);
      await settled();

      const alerts = mockMails.filter(({ kind }) => kind === 'alert');
      expect(alerts.map(({ to, alertType, language }) => [to, alertType, language])).toEqual([[OLD_EMAIL, 'email_replaced', 'fr']]);
      expect(JSON.stringify([alerts, notices])).not.toContain(NEW_EMAIL);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ userId: account.id, type: 'security_alert' });
      expect(cached(account)).toBeNull();
    });

    it('un numéro remplacé prévient l’e-mail vérifié et l’app, sans SMS de plus', async () => {
      const account = await signedIn(49);
      mockStore.set(authUserCacheKey(account.id), 'identité');

      expect((await replacePhone()).statusCode).toBe(200);
      await settled();

      const alerts = mockMails.filter(({ kind }) => kind === 'alert');
      expect(alerts.map(({ to, alertType }) => [to, alertType])).toEqual([[OLD_EMAIL, 'phone_replaced']]);
      expect(JSON.stringify([alerts, notices])).not.toContain(NEW_PHONE);
      expect(notices).toHaveLength(1);
      expect(mockTexts.map(({ to }) => to)).toEqual([NEW_PHONE]);
      expect(cached(account)).toBeNull();
    });

    it('un numéro ajouté sans mot de passe s’annonce à l’adresse vérifiée et dans l’app', async () => {
      const account = await signedIn(0, { phoneNumber: null, phoneVerifiedAt: null });
      expect((await replacePhone()).statusCode).toBe(200);
      await settled();

      const alerts = mockMails.filter(({ kind }) => kind === 'alert');
      expect(alerts.map(({ to, alertType, language }) => [to, alertType, language])).toEqual([[OLD_EMAIL, 'phone_added', 'fr']]);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ userId: account.id, type: 'security_alert', title: 'Un numéro a été ajouté à votre compte' });
      expect(JSON.stringify([alerts, notices])).not.toContain(NEW_PHONE);
      expect(mockTexts.map(({ to }) => to)).toEqual([NEW_PHONE]);
    });

    it('une adresse ajoutée à un compte dont seul le numéro est vérifié s’annonce dans l’app, sans SMS', async () => {
      await signedIn(0, { emailVerifiedAt: null });
      expect((await replaceEmail()).statusCode).toBe(200);
      await settled();

      expect(notices.map(({ title }) => title)).toEqual(['Une adresse e-mail a été ajoutée à votre compte']);
      expect(mockMails.filter(({ kind }) => kind === 'alert')).toEqual([]);
      expect(mockTexts).toEqual([]);
    });

    it('un contact ajouté avec le mot de passe ne s’annonce pas', async () => {
      await signedIn(0, { phoneNumber: null, phoneVerifiedAt: null });
      expect((await replacePhone({ currentPassword: PASSWORD })).statusCode).toBe(200);
      await settled();
      expect([notices, mockMails.filter(({ kind }) => kind === 'alert')]).toEqual([[], []]);
    });

    it('la famille actuelle prévient et oublie de la même façon', async () => {
      const account = await signedIn(1);
      mockStore.set(authUserCacheKey(account.id), 'identité');

      expect((await post('/users/me/contact-changes', { channel: 'email', value: NEW_EMAIL, currentPassword: PASSWORD })).statusCode).toBe(200);
      expect((await post('/users/me/contact-changes/email/verify', { code: changeToken() })).statusCode).toBe(200);
      await settled();

      expect(mockMails.filter(({ kind }) => kind === 'alert').map(({ to }) => to)).toEqual([OLD_EMAIL]);
      expect(notices).toHaveLength(1);
      expect(cached(account)).toBeNull();
    });
  });

  describe('ce que le nouveau contact ouvre', () => {
    it('remplacé sans mot de passe, l’e-mail ne réinitialise ni n’ouvre de session pendant 48 h', async () => {
      const account = await signedIn(500);
      expect((await replaceEmail()).statusCode).toBe(200);

      expect(await resetByEmail(account, NEW_EMAIL)).toBe(false);
      expect(await openByCode(NEW_EMAIL)).toBe(false);
      expect(await digestLink(account)).toBeNull();

      await later(49);
      expect(await openByCode(NEW_EMAIL)).toBe(true);
      expect(await digestLink(account)).toEqual(expect.any(String));
      expect(await resetByEmail(account, NEW_EMAIL)).toBe(true);
    });

    it('remplacé sans mot de passe, le numéro ne réinitialise pas pendant 48 h', async () => {
      const account = await signedIn(500);
      expect((await replacePhone()).statusCode).toBe(200);

      expect(await resetBySms(account, OLD_EMAIL, NEW_PHONE)).toBe(false);

      await later(49);
      expect(await resetBySms(account, OLD_EMAIL, NEW_PHONE)).toBe(true);
    });

    it('une réinitialisation par SMS commencée avant le changement n’envoie aucun code au nouveau numéro', async () => {
      const account = await signedIn(500);
      const service = new PhonePasswordResetService(prisma, mockCache as never, mockSms as never, { lookup: async () => null } as never);
      const started = await service.lookupByPhone({ phoneNumber: OLD_PHONE, countryCode: 'FR', ...REQUEST });
      expect((await replacePhone()).statusCode).toBe(200);
      mockTexts.length = 0;

      const identified = await service.verifyIdentity({ tokenId: started.tokenId ?? '', fullUsername: account.username, fullEmail: OLD_EMAIL, ...REQUEST });
      expect(identified.codeSent).toBeUndefined();
      await prisma.phonePasswordResetToken.updateMany({ data: { verificationStep: 'CODE_PENDING' } });
      expect((await service.resendCode(started.tokenId ?? '', REQUEST.ipAddress)).success).toBe(false);
      expect(mockTexts).toEqual([]);
    });

    it('un code reçu sur l’ancien numéro ne sert plus dès que le numéro change, ni ce qu’il a déjà ouvert', async () => {
      const account = await signedIn(500);
      const pending = await codeSentTo(account, OLD_EMAIL, OLD_PHONE);
      const opened = await codeSentTo(account, OLD_EMAIL, OLD_PHONE);
      const { resetToken } = await opened.prove();
      expect((await replacePhone({ currentPassword: PASSWORD })).statusCode).toBe(200);

      expect((await pending.prove()).success).toBe(false);
      expect(await completeReset(resetByEmailService(), account, resetToken ?? '')).toBe(false);
    });

    it('l’autre contact, inchangé, sert pendant ces 48 h', async () => {
      const account = await signedIn(500);
      expect((await replacePhone()).statusCode).toBe(200);
      expect(await openByCode(OLD_EMAIL)).toBe(true);
      expect(await resetByEmail(account, OLD_EMAIL)).toBe(true);
    });

    it('remplacé avec le mot de passe, le nouveau contact sert aussitôt', async () => {
      const account = await signedIn(1);
      expect((await replaceEmail({ currentPassword: PASSWORD })).statusCode).toBe(200);
      expect((await replacePhone({ currentPassword: PASSWORD })).statusCode).toBe(200);

      expect(await openByCode(NEW_EMAIL)).toBe(true);
      expect(await digestLink(account)).toEqual(expect.any(String));
      expect(await resetBySms(account, NEW_EMAIL, NEW_PHONE)).toBe(true);
    });

    it('le mot de passe donné à un nouveau remplacement lève l’attente', async () => {
      const account = await signedIn(500);
      expect((await replaceEmail()).statusCode).toBe(200);
      const third = 'ana.troisieme@example.org';
      expect((await post('/users/me/change-email', { newEmail: third, currentPassword: PASSWORD })).statusCode).toBe(200);
      expect((await post('/users/me/verify-email-change', { token: changeToken() })).statusCode).toBe(200);

      expect(await resetByEmail(account, third)).toBe(true);
    });

    it('une inscription puis un numéro ajouté dans la foulée : l’adresse récupère, le SMS attend, les réponses ne changent pas', async () => {
      const account = await signedIn(0, { phoneNumber: null, phoneVerifiedAt: null });
      const added = await replacePhone();
      expect([added.statusCode, added.json()]).toEqual([200, { success: true, data: { message: 'Phone number changed successfully', newPhoneNumber: NEW_PHONE } }]);

      const service = new PhonePasswordResetService(prisma, mockCache as never, mockSms as never, { lookup: async () => null } as never);
      const lookup = (phoneNumber: string) => service.lookupByPhone({ phoneNumber, countryCode: 'FR', ...REQUEST });
      expect(await lookup(NEW_PHONE)).toEqual(await lookup('+33611112222'));
      expect(await resetBySms(account, OLD_EMAIL, NEW_PHONE)).toBe(false);
      expect(await openByCode(OLD_EMAIL)).toBe(true);
      expect(await resetByEmail(account, OLD_EMAIL)).toBe(true);

      await later(49);
      expect(await lookup(NEW_PHONE)).toMatchObject({ success: true });
    });

    it('une adresse posée à la place d’une adresse jamais vérifiée attend aussi', async () => {
      const account = await signedIn(0, { emailVerifiedAt: null, phoneNumber: null, phoneVerifiedAt: null });
      expect((await replaceEmail()).statusCode).toBe(200);
      expect(await resetByEmail(account, NEW_EMAIL)).toBe(false);
      expect(await openByCode(NEW_EMAIL)).toBe(false);

      await later(49);
      expect(await resetByEmail(account, NEW_EMAIL)).toBe(true);
    });

    it('un premier contact posé avec le mot de passe n’attend pas', async () => {
      const account = await signedIn(0, { phoneNumber: null, phoneVerifiedAt: null });
      expect((await replacePhone({ currentPassword: PASSWORD })).statusCode).toBe(200);
      expect(await resetBySms(account, OLD_EMAIL, NEW_PHONE)).toBe(true);
    });

    it('un contact vérifié pendant l’inscription n’attend pas', async () => {
      const account = await signedIn(0, { emailVerifiedAt: null, phoneVerifiedAt: null });

      expect((await sendPhoneVerificationCode(prisma, OLD_PHONE)).success).toBe(true);
      expect((await verifyPhoneCode(prisma, OLD_PHONE, mockTexts.at(-1)?.code ?? '')).success).toBe(true);
      await startAccountFromEmail(
        { prisma, throttle: mockCache as never, mailer: mockMailer as never, frontendUrl: 'https://meeshy.test', register: async () => { throw new Error('aucune création attendue'); } },
        { email: OLD_EMAIL, door: 'email-only' },
      );
      expect((await verifyEmailProof(prisma, { email: OLD_EMAIL, code: String(mockMails.at(-1)?.verificationCode) })).success).toBe(true);

      expect(await resetBySms(account, OLD_EMAIL, OLD_PHONE)).toBe(true);
      mockStore.clear();
      expect(await resetByEmail(account, OLD_EMAIL)).toBe(true);
    });

    it('tant qu’une nouvelle adresse n’est pas validée, l’ancienne récupère le compte', async () => {
      const account = await signedIn(500);
      expect((await post('/users/me/change-email', { newEmail: NEW_EMAIL })).statusCode).toBe(200);
      expect(await resetByEmail(account, OLD_EMAIL)).toBe(true);
    });

    it('deux contacts posés à la suite : le second n’efface pas l’attente du premier', async () => {
      const account = await signedIn(500);
      expect((await replacePhone()).statusCode).toBe(200);
      expect((await replaceEmail({ currentPassword: PASSWORD })).statusCode).toBe(200);

      expect(await resetBySms(account, NEW_EMAIL, NEW_PHONE)).toBe(false);
      expect(await openByCode(NEW_EMAIL)).toBe(true);
    });

    it('deux contacts posés à la suite sans mot de passe attendent tous les deux', async () => {
      const account = await signedIn(500);
      expect((await replacePhone()).statusCode).toBe(200);
      expect((await replaceEmail()).statusCode).toBe(200);

      expect(await resetBySms(account, NEW_EMAIL, NEW_PHONE)).toBe(false);
      expect(await resetByEmail(account, NEW_EMAIL)).toBe(false);
      expect(await openByCode(NEW_EMAIL)).toBe(false);
    });

    it('un compte sans mot de passe qui garde un autre contact vérifié rentre par lui, le nouveau attend', async () => {
      const account = await signedIn(500, { password: null });
      expect((await replaceEmail()).statusCode).toBe(200);

      expect(await openByCode(NEW_EMAIL)).toBe(false);
      expect(await resetBySms(account, NEW_EMAIL, OLD_PHONE)).toBe(true);
    });

    it('un compte sans mot de passe et sans autre contact vérifié rentre aussitôt par le code envoyé à sa nouvelle adresse', async () => {
      const account = await signedIn(500, { password: null, phoneNumber: null, phoneVerifiedAt: null });
      expect((await replaceEmail()).statusCode).toBe(200);

      expect(await openByCode(NEW_EMAIL)).toBe(true);
      expect(await digestLink(account)).toEqual(expect.any(String));
    });
  });

  describe('deux gestes à la fois', () => {
    const OTHER_EMAIL = 'ana.autre@example.org';
    const OTHER_PHONE = '+33655555555';
    const pending = (id: string) => prisma.user.findUniqueOrThrow({
      where: { id },
      select: { pendingEmail: true, pendingEmailVerificationToken: true, pendingPhoneNumber: true, pendingPhoneVerificationCode: true },
    });

    it.each([
      ['/users/me/resend-email-change-verification', 'change-email', { newEmail: NEW_EMAIL }, { newEmail: OTHER_EMAIL }],
      ['/users/me/contact-changes/email/resend', 'change-email', { newEmail: NEW_EMAIL }, { newEmail: OTHER_EMAIL }],
      ['/users/me/contact-changes/phone/resend', 'change-phone', { newPhoneNumber: NEW_PHONE }, { newPhoneNumber: OTHER_PHONE }],
      ['/users/me/contact-changes/email/resend', 'change-email', { newEmail: NEW_EMAIL }, { newEmail: NEW_EMAIL }],
    ])('un renvoi (%s) ne donne sa preuve qu’à la demande qu’il a lue', async (resend, ask, first, second) => {
      const account = await signedIn(500);
      expect((await post(`/users/me/${ask}`, { ...first, currentPassword: PASSWORD })).statusCode).toBe(200);
      meanwhile = async () => { expect((await post(`/users/me/${ask}`, second)).statusCode).toBe(200); };
      const refused = await post(resend);
      expect([refused.statusCode, refused.json().error]).toEqual([400, expect.stringMatching(/^No pending/)]);

      const row = await pending(account.id);
      expect(row.pendingEmail ?? row.pendingPhoneNumber).toBe(Object.values(second)[0]);
      expect(row.pendingEmailVerificationToken ?? row.pendingPhoneVerificationCode).toMatch(/^seniority:/);
      expect(mockMails.filter(({ kind }) => kind === 'change').length + mockTexts.length).toBe(2);
      expect((await post(resend)).statusCode).toBe(200);
    });

    it.each([
      ['/users/me/verify-email-change', '/users/me/change-email', { newEmail: NEW_EMAIL }],
      ['/users/me/contact-changes/email/verify', '/users/me/change-email', { newEmail: NEW_EMAIL }],
      ['/users/me/verify-phone-change', '/users/me/change-phone', { newPhoneNumber: NEW_PHONE }],
      ['/users/me/contact-changes/phone/verify', '/users/me/change-phone', { newPhoneNumber: NEW_PHONE }],
    ])('deux validations simultanées (%s) : l’une active, l’autre est refusée', async (verify, ask, value) => {
      const account = await signedIn(500);
      await post(ask, value);
      const secret = verify.includes('phone') ? mockTexts.at(-1)?.code : changeToken();
      const payload = verify === '/users/me/verify-email-change' ? { token: secret } : { code: secret };
      const answers = await Promise.all([post(verify, payload), post(verify, payload)]);
      expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([200, 400]);
      expect(await prisma.securityEvent.count({ where: { userId: account.id } })).toBe(1);
      expect(Object.values(await contacts(account.id))).toContain(Object.values(value)[0]);
    });

    it.each(['/users/me/verify-phone-change', '/users/me/contact-changes/phone/verify'])(
      'un numéro que quelqu’un d’autre est en train de vérifier (%s) n’a qu’un titulaire',
      async (verify) => {
        const account = await signedIn(500);
        await post('/users/me/change-phone', { newPhoneNumber: NEW_PHONE });
        mockStore.set(phoneNumberLockKey(NEW_PHONE), 'une-autre-vérification');
        const validating = post(verify, { code: mockTexts.at(-1)?.code });
        await settled();
        await prisma.user.create({
          data: { username: `nour${(rank += 1)}`, email: `nour${rank}@example.org`, phoneNumber: NEW_PHONE, phoneVerifiedAt: new Date(), firstName: 'Nour', lastName: 'C' },
        });
        mockStore.delete(phoneNumberLockKey(NEW_PHONE));
        const refused = await validating;
        expect([refused.statusCode, refused.json().error]).toEqual([400, 'This phone number is no longer available']);
        expect((await contacts(account.id)).phoneNumber).toBe(OLD_PHONE);
        expect(mockStore.has(phoneNumberLockKey(NEW_PHONE))).toBe(false);
      },
    );
  });

  describe('un contact changé par l’équipe', () => {
    const team = () => new UserManagementService(prisma);
    const change = (id: string, data: Record<string, unknown>) => team().updateUser(id, data as never);
    const verified = (id: string) => prisma.user.findUniqueOrThrow({ where: { id }, select: { emailVerifiedAt: true, phoneVerifiedAt: true } });

    it('l’adresse rendue au titulaire sert aussitôt, et la remplacer demande toujours une preuve', async () => {
      const account = await signedIn(49);
      expect((await replaceEmail()).statusCode).toBe(200);
      await change(account.id, { email: OLD_EMAIL });
      expect((await verified(account.id)).emailVerifiedAt).toBeInstanceOf(Date);
      expect(await openByCode(OLD_EMAIL)).toBe(true);
      expect(await resetByEmail(account, OLD_EMAIL)).toBe(true);

      await signIn(account.id, 10);
      const refused = await replaceEmail();
      expect([refused.statusCode, refused.json().code]).toEqual([403, 'DEVICE_TOO_RECENT']);
    });

    it('le numéro rendu au titulaire sert aussitôt, et l’attente de l’adresse reste la sienne', async () => {
      const account = await signedIn(49);
      expect((await replaceEmail()).statusCode).toBe(200);
      expect((await replacePhone()).statusCode).toBe(200);
      await change(account.id, { phoneNumber: OLD_PHONE });
      expect((await verified(account.id)).phoneVerifiedAt).toBeInstanceOf(Date);
      expect(await resetByEmail(account, NEW_EMAIL)).toBe(false);
      expect(await resetBySms(account, NEW_EMAIL, OLD_PHONE)).toBe(true);
    });

    it('la demande en attente sur ce contact est effacée, l’autre reste', async () => {
      const account = await signedIn(49);
      await post('/users/me/change-email', { newEmail: NEW_EMAIL });
      await post('/users/me/change-phone', { newPhoneNumber: NEW_PHONE });
      await change(account.id, { email: 'ana.equipe@example.org' });
      expect((await post('/users/me/verify-email-change', { token: changeToken() })).statusCode).toBe(400);
      expect(await contacts(account.id)).toEqual({ email: 'ana.equipe@example.org', phoneNumber: OLD_PHONE, pendingEmail: null, pendingPhoneNumber: NEW_PHONE });

      await change(account.id, { phoneNumber: '+33644444444' });
      expect((await post('/users/me/verify-phone-change', { code: mockTexts.at(-1)?.code })).statusCode).toBe(400);
      expect((await contacts(account.id)).phoneNumber).toBe('+33644444444');
    });

    it('un code reçu sur l’ancien numéro ne sert plus', async () => {
      const account = await signedIn(500);
      const pending = await codeSentTo(account, OLD_EMAIL, OLD_PHONE);
      await change(account.id, { phoneNumber: NEW_PHONE });
      expect((await pending.prove()).success).toBe(false);
    });

    it('un numéro tapé sans indicatif est le même numéro : il s’écrit comme les autres et n’a qu’un titulaire', async () => {
      const account = await signedIn(500, { phoneCountryCode: 'FR' });
      const typed = (international: string) => `0${international.slice(3)}`.replace(/(\d{2})(?=\d)/gu, '$1 ');
      await change(account.id, { phoneNumber: typed(OLD_PHONE) });
      expect(await contacts(account.id)).toMatchObject({ phoneNumber: OLD_PHONE });
      expect((await verified(account.id)).phoneVerifiedAt).toEqual(new Date(0));

      await prisma.user.create({
        data: { username: `nour${(rank += 1)}`, email: `nour${rank}@example.org`, phoneNumber: NEW_PHONE, phoneVerifiedAt: new Date(), firstName: 'Nour', lastName: 'C' },
      });
      await change(account.id, { phoneNumber: typed(NEW_PHONE) });
      expect(await contacts(account.id)).toMatchObject({ phoneNumber: NEW_PHONE });
      expect((await verified(account.id)).phoneVerifiedAt).toBeNull();
    });

    it('un code validé pendant que le numéro change n’ouvre rien', async () => {
      const account = await signedIn(500);
      const { tokenId, code } = await codeSentTo(account, OLD_EMAIL, OLD_PHONE);
      let changed: Promise<unknown> = Promise.resolve();
      const slowed = prisma.$extends({
        query: { passwordResetToken: { create: async ({ args, query }) => {
          changed = change(account.id, { phoneNumber: NEW_PHONE });
          await Promise.race([changed, new Promise((resolve) => setTimeout(resolve, 300))]);
          return query(args);
        } } },
      });
      const proven = await new PhonePasswordResetService(slowed as never, mockCache as never, mockSms as never, { lookup: async () => null } as never)
        .verifyCode({ tokenId, code, ...REQUEST });
      await changed;
      expect(await contacts(account.id)).toMatchObject({ phoneNumber: NEW_PHONE });
      expect(await completeReset(resetByEmailService(), account, proven.resetToken ?? '')).toBe(false);
    });

    it.each([
      ['le pays du compte', { phoneCountryCode: 'BE' }, '+32470123456', true],
      ['aucun pays connu', { phoneCountryCode: null }, '0470 12 34 56', false],
    ] as const)('un numéro tapé sans indicatif se lit avec %s, jamais avec un pays supposé', async (_country, stored, written, isVerified) => {
      const account = await signedIn(500, stored);
      await change(account.id, { phoneNumber: '0470 12 34 56' });
      expect(await contacts(account.id)).toMatchObject({ phoneNumber: written });
      expect(Boolean((await verified(account.id)).phoneVerifiedAt)).toBe(isVerified);
    });

    it('une saisie qui n’est pas un numéro ne devient jamais un contact vérifié', async () => {
      const account = await signedIn(500);
      await change(account.id, { phoneNumber: '12' });
      expect((await verified(account.id)).phoneVerifiedAt).toBeNull();
    });

    it('un contact jamais vérifié ne le devient pas, ni un numéro qu’un autre compte a vérifié, ni un numéro retiré', async () => {
      const account = await signedIn(49, { emailVerifiedAt: null });
      await change(account.id, { email: 'ana.equipe@example.org' });
      expect((await verified(account.id)).emailVerifiedAt).toBeNull();

      await prisma.user.create({
        data: { username: `nour${(rank += 1)}`, email: `nour${rank}@example.org`, phoneNumber: NEW_PHONE, phoneVerifiedAt: new Date(), firstName: 'Nour', lastName: 'C' },
      });
      await change(account.id, { phoneNumber: NEW_PHONE });
      expect((await verified(account.id)).phoneVerifiedAt).toBeNull();
      await change(account.id, { phoneNumber: null });
      expect((await verified(account.id)).phoneVerifiedAt).toBeNull();
    });
  });

  describe('qui est prévenu quand l’attente s’applique', () => {
    const informed = () => mockMails.filter(({ kind }) => kind === 'alert').map(({ to }) => to).sort();

    it('un compte sans contact vérifié l’apprend dans l’app, et aucun e-mail ne part', async () => {
      const account = await signedIn(0, { emailVerifiedAt: null, phoneNumber: null, phoneVerifiedAt: null });
      expect((await replaceEmail()).statusCode).toBe(200);
      await settled();
      expect(notices).toEqual([expect.objectContaining({ userId: account.id, type: 'security_alert', title: 'Une adresse e-mail a été ajoutée à votre compte' })]);
      expect(informed()).toEqual([]);
    });

    it('un contact qui n’attend pas, sans autre contact vérifié, ne prévient personne', async () => {
      await signedIn(0, { password: null, emailVerifiedAt: null, phoneNumber: null, phoneVerifiedAt: null });
      expect((await replaceEmail()).statusCode).toBe(200);
      await settled();
      expect([notices.length, informed()]).toEqual([0, []]);
    });

    it('un second changement pendant l’attente prévient aussi l’adresse vérifiée d’avant', async () => {
      await signedIn(49);
      await replaceEmail();
      await settled();
      expect(informed()).toEqual([OLD_EMAIL]);

      mockMails.length = 0;
      await replacePhone();
      await settled();
      expect(informed()).toEqual([OLD_EMAIL, NEW_EMAIL]);

      mockMails.length = 0;
      await post('/users/me/change-email', { newEmail: 'ana.troisieme@example.org' });
      await post('/users/me/verify-email-change', { token: changeToken() });
      await settled();
      expect(informed()).toEqual([OLD_EMAIL, NEW_EMAIL]);
    });

    it('l’adresse reprise avec le mot de passe ne s’annonce pas à elle-même, et l’attente finie, seul le contact actuel est prévenu', async () => {
      await signedIn(49);
      await replaceEmail();
      await settled();
      mockMails.length = 0;
      await post('/users/me/change-email', { newEmail: OLD_EMAIL, currentPassword: PASSWORD });
      await post('/users/me/verify-email-change', { token: changeToken() });
      await settled();
      expect(informed()).toEqual([NEW_EMAIL]);

      mockMails.length = 0;
      await replacePhone();
      await settled();
      expect(informed()).toEqual([OLD_EMAIL]);
    });

    it('passé 48 h, l’adresse d’avant n’est plus prévenue', async () => {
      await signedIn(100);
      await replaceEmail();
      await settled();
      await later(49);
      mockMails.length = 0;
      await replacePhone();
      await settled();
      expect(informed()).toEqual([NEW_EMAIL]);
    });
  });
});
