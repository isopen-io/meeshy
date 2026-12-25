/**
 * #26453 — le non-lu d'un push ne se calcule que si un appareil peut le recevoir.
 *
 * Mesuré : 26,6 opérations MongoDB par destinataire d'un message de groupe, dont
 * la moitié pour une pastille calculée AVANT de savoir si le compte a un seul
 * jeton de push. Le producteur fournit le calcul ; la livraison l'appelle, une
 * fois le jeton trouvé et l'envoi autorisé.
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
const USER = 'a'.repeat(24);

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
const PREFS = { pushEnabled: true, notificationBadgeEnabled: true, soundEnabled: true, dndEnabled: false };
const MESSAGE = { title: 'Ana', body: 'Salut', data: { type: 'new_message', conversationId: 'c1' } };

describe('PushNotificationService — le non-lu à la demande (#26453)', () => {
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
    mockPrisma.userPreferences.findUnique.mockResolvedValue({ notification: PREFS });
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  const send = async (unread: () => Promise<{ badge?: number; conversationUnread?: number }>, preferences?: Record<string, unknown>) =>
    (await service()).sendToUser({ userId: USER, types: ['apns', 'fcm'], payload: MESSAGE, unread, ...(preferences ? { preferences: preferences as never } : {}) });
  const delivered = () => MockApnsNotification.mock.results.at(-1)?.value as { badge?: number; payload?: Record<string, unknown> };

  it('aucun jeton : ni pastille calculée, ni préférence lue', async () => {
    mockPrisma.pushToken.findMany.mockResolvedValue([]);
    const unread = jest.fn(async () => ({ badge: 3 }));

    await send(unread);

    expect(unread).not.toHaveBeenCalled();
    expect(mockPrisma.userPreferences.findUnique).not.toHaveBeenCalled();
  });

  it('push coupé par la personne : la pastille n’est pas calculée', async () => {
    mockPrisma.pushToken.findMany.mockResolvedValue([IOS]);
    mockPrisma.userPreferences.findUnique.mockResolvedValue({ notification: { ...PREFS, pushEnabled: false } });
    const unread = jest.fn(async () => ({ badge: 3 }));

    await send(unread);

    expect(unread).not.toHaveBeenCalled();
    expect(mockApnsSend).not.toHaveBeenCalled();
  });

  it('un appareil : la pastille et le non-lu de la conversation partent avec le push', async () => {
    mockPrisma.pushToken.findMany.mockResolvedValue([IOS]);

    await send(async () => ({ badge: 3, conversationUnread: 2 }));

    expect(delivered().badge).toBe(3);
    expect(delivered().payload).toMatchObject({ unreadCount: '3', conversationUnread: '2' });
  });

  it('pastille refusée par la personne : l’icône reçoit 0, le total reste dans les données', async () => {
    mockPrisma.pushToken.findMany.mockResolvedValue([IOS]);
    mockPrisma.userPreferences.findUnique.mockResolvedValue({ notification: { ...PREFS, notificationBadgeEnabled: false } });

    await send(async () => ({ badge: 3 }));

    expect(delivered().badge).toBe(0);
    expect(delivered().payload).toMatchObject({ unreadCount: '3' });
  });

  it('un calcul en panne n’empêche pas le push : il part sans pastille', async () => {
    mockPrisma.pushToken.findMany.mockResolvedValue([IOS]);

    await send(async () => { throw new Error('db down'); });

    expect(mockApnsSend).toHaveBeenCalledTimes(1);
    expect(delivered().badge).toBeUndefined();
  });

  it('des préférences déjà lues par le producteur ne sont pas relues', async () => {
    mockPrisma.pushToken.findMany.mockResolvedValue([IOS]);

    await send(async () => ({}), PREFS);

    expect(mockPrisma.userPreferences.findUnique).not.toHaveBeenCalled();
    expect(mockApnsSend).toHaveBeenCalledTimes(1);
  });
});
