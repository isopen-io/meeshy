/**
 * « Ne pas déranger » coupe le PUSH, et lui seul : tout reste dans la liste (#26130, décision porteur 2026-12-24).
 *
 * Il décide si l'appareil sonne, jamais si l'on saura au réveil qu'on a manqué un appel ou reçu une demande d'ami.
 * L'e-mail immédiat d'une notification sociale garde le même silence que le push ; celui d'une alerte de sécurité
 * (#18910) et celui de « Tout va bien ? » partent toujours.
 *
 * @jest-environment node
 */

jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: {
    sanitize: (input: string) => input?.replace(/<[^>]*>/g, '') || '',
  },
}));

jest.mock('../../../utils/sanitize', () => ({
  SecuritySanitizer: {
    sanitizeText: jest.fn((input: string) => input?.replace(/<[^>]*>/g, '') || ''),
    sanitizeUsername: jest.fn((input: string) => input?.replace(/[^a-zA-Z0-9_.-]/g, '').substring(0, 50) || ''),
    sanitizeURL: jest.fn((input: string) => {
      if (!input) return null;
      try {
        const url = new URL(input);
        if (['http:', 'https:'].includes(url.protocol)) return input;
        return null;
      } catch {
        return null;
      }
    }),
    // #7157 — même règle que la production : un chemin relatif survit, un
    // protocole refusé tombe. Un double PARTIEL de `SecuritySanitizer` rend
    // `undefined` et fait échouer l'appel, pas l'assertion.
    sanitizeURLOrPath: jest.fn((input: string) => {
      if (!input) return null;
      try {
        const url = new URL(input);
        return ['http:', 'https:'].includes(url.protocol) ? input : null;
      } catch {
        return input.startsWith('/') && !input.startsWith('//') ? input : null;
      }
    }),
    sanitizeJSON: jest.fn((input: any) => {
      const sanitize = (obj: any): any => {
        if (typeof obj === 'string') return obj.replace(/<[^>]*>/g, '');
        if (Array.isArray(obj)) return obj.map(sanitize);
        if (typeof obj === 'object' && obj !== null) {
          const result: any = {};
          for (const [key, value] of Object.entries(obj)) {
            if (!key.startsWith('$') && !key.startsWith('__')) {
              result[key] = sanitize(value);
            }
          }
          return result;
        }
        return obj;
      };
      return sanitize(input);
    }),
    isValidNotificationType: jest.fn(() => true),
    isValidPriority: jest.fn(() => true),
  },
}));

jest.mock('@meeshy/shared/prisma/client', () => {
  const mockPrisma = {
    notification: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
      createMany: jest.fn(),
    },
    notificationPreference: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
    conversation: {
      findUnique: jest.fn(),
    },
    participant: {
      count: jest.fn(),
    },
    userPreferences: {
      findUnique: jest.fn(),
    },
    // Les notifications d'appartenance passent par le mute par conversation
    // (cf. `mutedRecipients.ts`) : sans ce modèle, la lecture lève au lieu de
    // rendre « personne n'a coupé le son ».
    userConversationPreferences: {
      findMany: jest.fn(),
    },
  };

  return {
    PrismaClient: jest.fn(() => mockPrisma),
  };
});

jest.mock('firebase-admin/app', () => ({
  getApps: jest.fn(() => []),
  initializeApp: jest.fn(),
  cert: jest.fn(),
}));
jest.mock('firebase-admin/messaging', () => ({
  getMessaging: jest.fn(() => ({ send: jest.fn().mockResolvedValue('message-id') })),
}));

jest.mock('fs', () => ({
  existsSync: jest.fn().mockReturnValue(false),
  readFileSync: jest.fn(),
}));

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../../utils/logger-enhanced'),
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  securityLogger: { logViolation: jest.fn(), logAttempt: jest.fn(), logSuccess: jest.fn() },
}));

// In-memory setnx so the email-throttle branch is fully controllable: the first
// call for a given key returns true (lock acquired), subsequent calls false.
const mockSetnx = jest.fn();
jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: () => ({ setnx: mockSetnx }),
}));

import { NotificationService } from '../../../services/notifications/NotificationService';
import { PrismaClient } from '@meeshy/shared/prisma/client';

const NOON_UTC = new Date('2024-01-15T12:00:00Z');
const ALL_DAY_DND = { dndEnabled: true, dndStartTime: '00:00', dndEndTime: '23:59' };

const createdRow = (type: string) => ({ id: `notif-${type}`, type, isRead: false, createdAt: NOON_UTC });

const makeWorld = () => {
  const prisma: any = new PrismaClient();
  prisma.userConversationPreferences.findMany.mockResolvedValue([]);
  prisma.participant.count.mockResolvedValue(0);
  prisma.userPreferences.findUnique.mockResolvedValue({ notification: ALL_DAY_DND });
  prisma.user.findUnique.mockResolvedValue({
    username: 'victim', displayName: 'Victim', avatar: null, email: 'victim@example.com', systemLanguage: 'fr',
  });
  prisma.notification.create.mockImplementation(async ({ data }: any) => createdRow(data.type));
  mockSetnx.mockResolvedValue(true);

  const email = {
    sendSecurityAlertEmail: jest.fn().mockResolvedValue({ success: true }),
    sendNotificationEmail: jest.fn().mockResolvedValue({ success: true }),
    sendLoginAlertEmail: jest.fn().mockResolvedValue({ success: true }),
  };
  const service = new NotificationService(prisma);
  service.setEmailService(email as any);
  return { prisma, service, email };
};

describe('Ne pas déranger ne coupe que le push', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(NOON_UTC);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each(['wellness_check', 'inactivity_alert'] as const)('%s est écrite : sans cette ligne, rien ne la porterait (#26126)', async (type) => {
    const { prisma, service } = makeWorld();

    const result = await service.createNotification({
      userId: 'u1', type, priority: 'high', title: 'Léa', content: 'Aucun signe de vie', context: {}, metadata: { action: 'none' } as never,
    });

    expect(result).not.toBeNull();
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    'missed_call', 'friend_request', 'friend_accepted', 'user_mentioned', 'message_reply', 'message_reaction',
    'new_message', 'contact_recently_active', 'member_joined', 'system',
  ] as const)('%s est écrite dans la liste pendant la fenêtre', async (type) => {
    const { prisma, service } = makeWorld();

    const result = await service.createNotification({
      userId: 'u1', type, priority: 'normal', title: 'Léa', content: 'Bonjour', context: {}, metadata: { action: 'none' } as never,
    });

    expect(result).not.toBeNull();
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
  });

  it('un type que la personne a désactivé reste absent de la liste', async () => {
    const { prisma, service } = makeWorld();
    prisma.userPreferences.findUnique.mockResolvedValue({ notification: { ...ALL_DAY_DND, missedCallEnabled: false } });

    const result = await service.createNotification({
      userId: 'u1', type: 'missed_call', priority: 'high', content: 'Léa', context: {}, metadata: { action: 'none' } as never,
    });

    expect(result).toBeNull();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it("un appel manqué pendant la fenêtre n'envoie pas d'e-mail et ne consomme pas le seuil", async () => {
    const { service, email } = makeWorld();

    await service.createNotification({
      userId: 'u1', type: 'missed_call', priority: 'high', content: 'Léa', context: {}, metadata: { action: 'none' } as never,
    });

    expect(email.sendNotificationEmail).not.toHaveBeenCalled();
    expect(mockSetnx).not.toHaveBeenCalled();
  });

  it("« Tout va bien ? » envoie son e-mail pendant la fenêtre : le push coupé, rien d'autre ne poserait la question à temps", async () => {
    const { service, email } = makeWorld();

    await service.createNotification({
      userId: 'u1', type: 'wellness_check', priority: 'high', content: 'Tout va bien ?', context: {}, metadata: { action: 'none' } as never,
    });

    expect(email.sendNotificationEmail).toHaveBeenCalledTimes(1);
  });

  it("le même appel manqué hors de la fenêtre envoie son e-mail", async () => {
    const { prisma, service, email } = makeWorld();
    prisma.userPreferences.findUnique.mockResolvedValue({ notification: { ...ALL_DAY_DND, dndEnabled: false } });

    await service.createNotification({
      userId: 'u1', type: 'missed_call', priority: 'high', content: 'Léa', context: {}, metadata: { action: 'none' } as never,
    });

    expect(email.sendNotificationEmail).toHaveBeenCalledTimes(1);
  });

  it('une connexion depuis un appareil inconnu est écrite ; son e-mail part de la porte de connexion (#21220)', async () => {
    const { prisma, service, email } = makeWorld();

    const result = await service.createLoginNewDeviceNotification({ recipientUserId: 'u1' });

    expect(result).not.toBeNull();
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(email.sendLoginAlertEmail).not.toHaveBeenCalled();
    expect(email.sendSecurityAlertEmail).not.toHaveBeenCalled();
  });

  it("#21220 — l'alerte d'appareil inconnu ne consomme pas le seuil des alertes de sécurité", async () => {
    const { service, email } = makeWorld();
    const keys = new Set<string>();
    mockSetnx.mockImplementation(async (key: unknown) => {
      if (keys.has(String(key))) return false;
      keys.add(String(key));
      return true;
    });

    await service.createLoginNewDeviceNotification({ recipientUserId: 'u1' });
    await service.createPasswordChangedNotification({ recipientUserId: 'u1' });

    expect(email.sendSecurityAlertEmail).toHaveBeenCalledTimes(1);
    expect(email.sendSecurityAlertEmail.mock.calls[0]![0]).toMatchObject({ alertType: 'password_changed' });
  });

  it('la 2FA désactivée est écrite et prévient par e-mail', async () => {
    const { prisma, service, email } = makeWorld();

    const result = await service.createTwoFactorNotification({ recipientUserId: 'u1', enabled: false });

    expect(result).not.toBeNull();
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(email.sendSecurityAlertEmail).toHaveBeenCalledTimes(1);
  });

  it('un mot de passe changé est écrit et prévient par e-mail', async () => {
    const { prisma, service, email } = makeWorld();

    const result = await service.createPasswordChangedNotification({ recipientUserId: 'u1' });

    expect(result).not.toBeNull();
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(email.sendSecurityAlertEmail).toHaveBeenCalledTimes(1);
  });

  it('le push ne demande aucun contournement : le transport le garde silencieux', async () => {
    const { service } = makeWorld();
    const sendToUser = jest.fn().mockResolvedValue([]);
    service.setPushNotificationService({ sendToUser } as any);

    await service.createLoginNewDeviceNotification({ recipientUserId: 'u1' });
    await service.createNotification({
      userId: 'u1', type: 'missed_call', priority: 'high', content: 'Léa', context: {}, metadata: { action: 'none' } as never,
    });

    const requests = sendToUser.mock.calls as Array<[{ bypassDnd?: boolean }]>;
    expect(requests).toHaveLength(2);
    expect(requests.every(([request]) => request.bypassDnd !== true)).toBe(true);
  });
});
