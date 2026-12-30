/**
 * L'inscription et la reprise d'un numéro, routes RÉELLES sur un MongoDB réel (#26845).
 *
 * Seuls l'envoi des SMS et des e-mails est remplacé : la preuve, le verrou du
 * numéro et la transaction sont ceux de la production.
 */
import Fastify, { type FastifyRequest } from 'fastify';
import { AuthService } from '../../services/AuthService';
import { getCacheStore } from '../../services/CacheStore';
import { PhoneTransferService } from '../../services/PhoneTransferService';
import { registerPhoneTransferRoutes } from '../../routes/auth/phone-transfer';
import { registerRegistrationRoutes } from '../../routes/auth/register';
import type { AuthRouteContext } from '../../routes/auth/types';
import { realPrisma, startReplicaSet } from './mongod-suite';

const HOUR_MS = 60 * 60 * 1000;
const PASSWORD = 'Xk9$mQ2vLp8#nR4wZ';
const HOLDER_FIELDS = {
  id: true,
  username: true,
  phoneNumber: true,
  phoneCountryCode: true,
  phoneVerifiedAt: true,
  emailVerifiedAt: true,
  emailReleasedAt: true,
  createdAt: true,
  phoneTransferredAt: true,
  phoneTransferredFromUserId: true,
  profileCompletionRate: true,
} as const;

type SentCode = { readonly to: string; readonly code: string; readonly language: string };
export type SentMail = { readonly to: string; readonly alertType: string; readonly label?: string; readonly details: string; readonly language?: string };
export type SentAlert = { readonly userId: string; readonly type: string; readonly priority?: string; readonly title?: string; readonly content: string; readonly lang?: string };
/** D'où part la requête : l'adresse IP, et les en-têtes de l'appareil. */
export type Origin = { readonly remoteAddress?: string; readonly headers?: Readonly<Record<string, string>> };
/** Qui appelle : le compte, et la session ouverte sur son appareil. */
export type Caller = { readonly userId: string; readonly sessionId?: string };
type Proof = { readonly transferId: string; readonly token: string };

export async function phoneRegistrationWorld() {
  process.env.RATE_LIMIT_DISABLED = 'true';
  const mongo = await startReplicaSet();
  const prisma = realPrisma(mongo.url('phone_registration'));
  await prisma.$runCommandRaw({
    createIndexes: 'User',
    indexes: [
      { key: { username: 1 }, name: 'User_username_key', unique: true },
      { key: { email: 1 }, name: 'User_email_key', unique: true },
    ],
  });

  const codes: SentCode[] = [];
  const smsService = {
    sendPhoneTransferCode: async (to: string, code: string, language: string) => {
      codes.push({ to, code, language });
      return { success: true, provider: 'double' };
    },
  };
  const authService = new AuthService(prisma as never, 'secret-de-test-assez-long-pour-hs256');
  Object.assign(authService, { emailService: { sendEmailVerification: async () => ({ success: true }) } });
  const mails: SentMail[] = [];
  const alerts: SentAlert[] = [];
  const mailer = { sendSecurityAlertEmail: async (mail: SentMail) => { mails.push(mail); return { success: true }; } };
  const notifications = { createNotification: async (alert: SentAlert) => { alerts.push(alert); return null; } };
  const phoneTransferService = new PhoneTransferService(prisma as never, getCacheStore(), smsService as never, {
    mailer: mailer as never,
    notifications: notifications as never,
  });

  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    const { userId, sessionId } = JSON.parse(String(request.headers['x-test-caller'])) as Caller;
    Object.assign(request, { authContext: { isAuthenticated: true, userId, sessionId, registeredUser: { id: userId } } });
  });
  const context = {
    fastify: app,
    authService,
    phoneTransferService,
    smsService,
    cacheStore: getCacheStore(),
    redis: undefined,
    prisma,
    afterResponse: () => undefined,
  } as unknown as AuthRouteContext;
  registerRegistrationRoutes(context);
  registerPhoneTransferRoutes(context);
  await app.ready();

  const post = (url: string, payload: Readonly<Record<string, unknown>>, caller?: Caller, { headers, ...origin }: Origin = {}) =>
    app.inject({ method: 'POST', url, payload, ...origin, headers: { ...headers, ...(caller ? { 'x-test-caller': JSON.stringify(caller) } : {}) } });

  return {
    prisma,
    codes,
    mails,
    alerts,
    mailer,
    authService,
    phoneTransferService,
    post,
    account: (username: string, phoneNumber: string | null, extra: Readonly<Record<string, unknown>> = {}) =>
      prisma.user.create({
        data: {
          username,
          email: `${username}@example.com`,
          password: 'empreinte',
          firstName: username,
          lastName: 'Titulaire',
          displayName: `${username} Titulaire`,
          referralCode: username,
          ...(phoneNumber ? { phoneNumber, phoneCountryCode: 'FR', phoneVerifiedAt: new Date() } : {}),
          ...extra,
        },
      }),
    /** Une session ouverte sur un appareil il y a `hours`. */
    signedIn: async (userId: string, hours: number): Promise<Caller> => {
      const session = await prisma.userSession.create({
        data: {
          userId,
          sessionToken: `session-${userId}-${hours}`,
          createdAt: new Date(Date.now() - hours * HOUR_MS),
          expiresAt: new Date(Date.now() + 30 * 24 * HOUR_MS),
        },
      });
      return { userId, sessionId: session.id };
    },
    register: (username: string, extra: Readonly<Record<string, unknown>> = {}, origin: Origin = {}) =>
      post('/register', {
        username,
        email: `${username}@example.com`,
        password: PASSWORD,
        firstName: 'Nouvelle',
        lastName: 'Personne',
        phoneCountryCode: 'FR',
        ...extra,
      }, undefined, origin),
    prove: async (phoneNumber: string): Promise<Proof> => {
      const opened = await post('/phone-transfer/initiate-registration', {
        phoneNumber,
        phoneCountryCode: 'FR',
        pendingUsername: 'attente',
        pendingEmail: 'attente@example.com',
      });
      const { transferId } = opened.json().data as { transferId: string };
      const verified = await post('/phone-transfer/verify-registration', { transferId, code: codes.at(-1)?.code });
      return { transferId, token: (verified.json().data as { transferToken: string }).transferToken };
    },
    row: (username: string) => prisma.user.findFirst({ where: { username }, select: HOLDER_FIELDS }),
    /** Laisse partir ce qui suit la réponse. */
    settled: () => new Promise<void>((resolve) => { setTimeout(resolve, 100); }),
    /** Les comptes ACTIFS qui portent ce numéro vérifié. */
    holders: async (phoneNumber: string) =>
      (await prisma.user.findMany({ where: { phoneNumber, isActive: true, phoneVerifiedAt: { not: null } }, select: { username: true } }))
        .map(({ username }) => username),
    stop: async () => {
      await app.close();
      await prisma.$disconnect();
      await mongo.stop();
    },
  };
}

export type PhoneRegistrationWorld = Awaited<ReturnType<typeof phoneRegistrationWorld>>;
