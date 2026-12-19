/**
 * #21180 — une messagerie d'appel manqué part en `voicemail` vers un appareil
 * qui la route, et se REPLIE en `new_message` vers tout autre : même
 * conversation, même message, même bannière. iOS la route depuis la 1.1.10 (#21239).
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

const IOS = (appVersion: string) => ({ id: 'ios', token: 'apns-tok', type: 'apns', platform: 'ios', bundleId: 'me.meeshy.app', apnsEnvironment: 'production', appVersion });
const ANDROID = { id: 'and', token: 'fcm-tok', type: 'fcm', platform: 'android', bundleId: 'me.meeshy.app', apnsEnvironment: null, appVersion: '1.0.0' };

const voicemailPush = {
  userId: 'u-peer',
  payload: {
    title: 'Jean',
    body: 'Message après un appel manqué',
    data: { type: 'voicemail', conversationId: 'conv-1', messageId: 'msg-1', notificationId: 'n-1' },
  },
};

describe('PushNotificationService — la messagerie d’appel manqué (#21180)', () => {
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
    mockPrisma.userPreferences.findUnique.mockResolvedValue({ notification: { pushEnabled: true } });
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('Android : se replie en new_message, mêmes conversation et message, même bannière', async () => {
    const svc = await service();
    mockPrisma.pushToken.findMany.mockResolvedValue([ANDROID]);

    const results = await svc.sendToUser(voicemailPush);

    expect(results).toEqual([expect.objectContaining({ success: true })]);
    const message = mockFirebaseMessagingSend.mock.calls[0][0] as Record<string, any>;
    expect(message.data).toMatchObject({ type: 'new_message', conversationId: 'conv-1', messageId: 'msg-1' });
    expect(message.notification).toMatchObject({ title: 'Jean', body: 'Message après un appel manqué' });
  });

  it('iOS sous le plancher : se replie en new_message dans la charge APNs', async () => {
    const svc = await service();
    mockPrisma.pushToken.findMany.mockResolvedValue([IOS('1.1.9 (1994)')]);

    await svc.sendToUser(voicemailPush);

    const note = mockApnsSend.mock.calls[0][0] as Record<string, any>;
    expect(note.payload).toMatchObject({ type: 'new_message', conversationId: 'conv-1', messageId: 'msg-1' });
  });

  it('iOS au plancher : reçoit voicemail dans la charge APNs, mêmes conversation et message (#21239)', async () => {
    const svc = await service();
    mockPrisma.pushToken.findMany.mockResolvedValue([IOS('1.1.10 (2001)')]);

    await svc.sendToUser(voicemailPush);

    const note = mockApnsSend.mock.calls[0][0] as Record<string, any>;
    expect(note.payload).toMatchObject({ type: 'voicemail', conversationId: 'conv-1', messageId: 'msg-1' });
  });
});
