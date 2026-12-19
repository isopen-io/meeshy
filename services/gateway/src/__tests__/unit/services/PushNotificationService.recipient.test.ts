/**
 * #18910 (serveur-transport-6) — le push « badge seul » (`badge_sync`) au chokepoint de livraison.
 *
 * Après une lecture faite ailleurs, la pastille de l'icône iOS doit redescendre sans bannière ni son :
 * `aps = { badge }` seul, sans alert, sans son, sans mutable-content, sans content-available (ce n'est pas un
 * push silencieux, que iOS bride), en-tête `apns-push-type: alert` et priorité 5, remplaçable par
 * `collapse-id badge-<userId>`. Il obéit à `pushEnabled` et à `notificationBadgeEnabled`, jamais à Ne pas
 * déranger : il ne montre rien.
 *
 * @jest-environment node
 */

const mockFirebaseMessagingSend = jest.fn();

jest.mock('firebase-admin/app', () => ({
  __esModule: true,
  getApps: jest.fn(() => []),
  initializeApp: jest.fn(),
  cert: jest.fn().mockReturnValue({}),
}));

jest.mock('firebase-admin/messaging', () => ({
  __esModule: true,
  getMessaging: jest.fn(() => ({ send: mockFirebaseMessagingSend })),
}));

const mockApnsSend = jest.fn();
const MockApnsProvider = jest.fn().mockImplementation(() => ({ send: mockApnsSend, shutdown: jest.fn() }));
const MockApnsNotification = jest.fn().mockImplementation(() => ({ alert: {}, sound: 'default', payload: undefined }));
jest.mock('@parse/node-apn', () => ({
  __esModule: true,
  default: { Provider: MockApnsProvider, Notification: MockApnsNotification },
  Provider: MockApnsProvider,
  Notification: MockApnsNotification,
}), { virtual: true });

const mockExistsSync = jest.fn();
const mockReadFileSync = jest.fn();
const mockStatSync = jest.fn();

jest.mock('fs', () => ({
  __esModule: true,
  default: { existsSync: mockExistsSync, readFileSync: mockReadFileSync, statSync: mockStatSync },
  existsSync: mockExistsSync,
  readFileSync: mockReadFileSync,
  statSync: mockStatSync,
}));

jest.mock('path', () => ({
  __esModule: true,
  default: { resolve: jest.fn((p: string) => p) },
  resolve: jest.fn((p: string) => p),
}));

const mockPrisma = {
  userPreferences: { findUnique: jest.fn() },
  pushToken: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
  },
  // Un compte qui garde une session vivante : ses jetons hérités (sans `sessionId`) partent (#18910).
  userSession: { findMany: jest.fn(async () => [{ id: 'live-session' }]) },
};

jest.mock('@meeshy/shared/prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));

const mockChildLogger = {
  trace: jest.fn(),
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  fatal: jest.fn(),
};

jest.mock('../../../utils/logger-enhanced', () => {
  const root = { ...mockChildLogger, child: jest.fn(() => mockChildLogger) };
  return {
    __esModule: true,
    enhancedLogger: root,
    performanceLogger: {
      start: jest.fn(() => ({ end: jest.fn() })),
      withTiming: jest.fn(async (_step: string, fn: () => Promise<unknown>) => fn()),
    },
    notificationLogger: mockChildLogger,
    default: root,
  };
});

import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const originalEnv = { ...process.env };

async function service() {
  process.env = {
    ...originalEnv,
    ENABLE_PUSH_NOTIFICATIONS: 'true',
    ENABLE_FCM_PUSH: 'true',
    ENABLE_APNS_PUSH: 'true',
    FIREBASE_ADMIN_CREDENTIALS_PATH: '/fake/firebase-creds.json',
    APNS_KEY_ID: 'k', APNS_TEAM_ID: 't', APNS_KEY_PATH: '/fake/key.p8', APNS_BUNDLE_ID: 'me.meeshy.app',
  };
  jest.resetModules();
  const { PushNotificationService } = await import('../../../services/PushNotificationService');
  return new PushNotificationService(mockPrisma as never);
}

const IOS = { id: 'ios', token: 'apns-tok', type: 'apns', platform: 'ios', bundleId: 'me.meeshy.app', apnsEnvironment: 'production', appVersion: '1.0.0' };
const PREFS_ON = { pushEnabled: true, notificationBadgeEnabled: true, dndEnabled: false, dndStartTime: '22:00', dndEndTime: '08:00', dndDays: [] };

describe('PushNotificationService — la charge APNs nomme son destinataire', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockExistsSync.mockReturnValue(true);
    mockStatSync.mockReturnValue({ isFile: () => true });
    mockReadFileSync.mockImplementation((path: unknown) => String(path).endsWith('.p8')
      ? '-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----'
      : JSON.stringify({ type: 'service_account', project_id: 'p', private_key: 'k', client_email: 'e@p.iam.gserviceaccount.com' }));
    mockFirebaseMessagingSend.mockResolvedValue('msg-id');
    mockApnsSend.mockResolvedValue({ sent: [{ device: 'apns-tok' }], failed: [] });
    mockPrisma.pushToken.update.mockResolvedValue({});
    mockPrisma.userPreferences.findUnique.mockResolvedValue({ notification: PREFS_ON });
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('nomme le compte destinataire (recipientUserId) dans la charge APNs, sans perdre ses autres champs', async () => {
    const svc = await service();
    mockPrisma.pushToken.findMany.mockResolvedValue([IOS]);

    await svc.sendToUser({
      userId: 'user-a',
      payload: { title: 'Alice', body: 'Bonjour', data: { type: 'new_message', conversationId: 'c1' } },
    });

    expect((mockApnsSend.mock.calls[0][0] as { payload: unknown }).payload).toEqual(
      expect.objectContaining({ recipientUserId: 'user-a', type: 'new_message', conversationId: 'c1' })
    );
  });

  it('nomme le destinataire même quand la charge APNs n\'a pas de data', async () => {
    const svc = await service();
    mockPrisma.pushToken.findMany.mockResolvedValue([IOS]);

    await svc.sendToUser({ userId: 'user-a', payload: { title: 'Meeshy', body: 'Nouveauté' } });

    expect((mockApnsSend.mock.calls[0][0] as { payload: unknown }).payload).toEqual({ recipientUserId: 'user-a' });
  });
});
