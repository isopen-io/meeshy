/**
 * #26334 — un push retenu par le transporteur (téléphone hors réseau) ne
 * s'affiche pas après la fin du message qu'il annonce. Réglé sur une minute, un
 * message dont le push attendait deux minutes montrait son texte sur l'écran
 * verrouillé alors que plus aucune lecture ne le servait.
 *
 * @jest-environment node
 */
import { NotificationService } from '../../../services/notifications/NotificationService';
import { fcmMessageUntil } from '../../../services/push-deadline';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe('la fin d’un push FCM', () => {
  const ttlAt = (ms: number) => fcmMessageUntil({ android: {} }, 'android', new Date(NOW.getTime() + ms), NOW);

  it('le push s’attend autant que vit ce qu’il annonce', () => {
    expect(ttlAt(MINUTE)).toEqual({ android: { ttl: MINUTE } });
    expect(ttlAt(27 * DAY)).toEqual({ android: { ttl: 27 * DAY } });
  });

  it('échu pendant l’envoi, il ne s’attend plus', () => {
    expect(ttlAt(-1)).toEqual({ android: { ttl: 0 } });
  });

  it('sans fin, ou au-delà de ce que le transporteur garde, rien ne change', () => {
    expect(fcmMessageUntil({ android: {} }, 'android', null, NOW)).toEqual({ android: {} });
    expect(ttlAt(28 * DAY)).toEqual({ android: {} });
    expect(ttlAt((5 * 365 + 30) * DAY)).toEqual({ android: {} });
  });
});

describe('la notification d’un message', () => {
  const RECIPIENT = '507f1f77bcf86cd799439011';
  const SENDER = '507f1f77bcf86cd799439012';
  const ABOUT = { messageId: '507f1f77bcf86cd799439014', conversationId: '507f1f77bcf86cd799439013', messagePreview: 'Salut' };
  type Create = (service: NotificationService) => Promise<unknown>;
  const simple: Create = (service) => service.createMessageNotification({ recipientUserId: RECIPIENT, senderId: SENDER, ...ABOUT });

  /** Le double ne rend que les colonnes DEMANDÉES : une durée oubliée dans un `select` ne bornerait rien. */
  const pushedFor = async (lifetimeEndsAt: Date | null, { lifetimeSeconds = null, create = simple }: { lifetimeSeconds?: number | null; create?: Create } = {}) => {
    const pushed: Array<{ payload: { endsAt?: Date } }> = [];
    const row: Record<string, unknown> = { deletedAt: null, expiresAt: null, lifetimeEndsAt, lifetimeSeconds, isViewOnce: false, viewOnceCount: 0, messageType: 'text', content: 'Salut', translations: null, originalLanguage: 'fr' };
    const prisma = {
      message: { findUnique: async ({ select }: { select: Record<string, boolean> }) => Object.fromEntries(Object.entries(row).filter(([column]) => select[column])) },
      user: { findUnique: async () => ({ username: 'alice', displayName: 'Alice', avatar: null }), findFirst: async () => null, findMany: async () => [{ id: RECIPIENT }] },
      userPreferences: { findUnique: async () => null },
      userConversationPreferences: { findUnique: async () => null, findMany: async () => [] },
      conversation: { findUnique: async () => ({ title: 'Équipe', type: 'group' }) },
      notification: { create: async ({ data }: { data: object }) => ({ id: 'n1', ...data }), count: async () => 0, update: async () => ({}) },
    };
    const service = new NotificationService(prisma as never);
    service.setPushNotificationService({ sendToUser: async (options: never) => { pushed.push(options); return []; } } as never);
    await create(service);
    return pushed;
  };

  it('porte dans son push la fin du message', async () => {
    const endsAt = new Date(Date.now() + MINUTE);
    const [push] = await pushedFor(endsAt);
    expect(push.payload.endsAt).toEqual(endsAt);
  });

  it('n’en porte aucun quand le message n’a pas de fin', async () => {
    const [push] = await pushedFor(null);
    expect(push.payload).not.toHaveProperty('endsAt');
  });

  // En directe, l'échéance d'un message que personne n'a reçu est à plus de trente jours : seule la durée réglée borne.
  it.each<readonly [string, Create]>([
    ['un message', simple],
    ['une réponse', (service) => service.createReplyNotification({ recipientUserId: RECIPIENT, replierUserId: SENDER, ...ABOUT })],
    ['une mention', (service) => service.createMentionNotification({ mentionedUserId: RECIPIENT, mentionerUserId: SENDER, ...ABOUT })],
  ])('%s qui attend sa réception ne reste pas chez le transporteur plus longtemps que la durée réglée', async (_title, create) => {
    const [push] = await pushedFor(new Date(Date.now() + 30 * DAY + 5 * MINUTE), { lifetimeSeconds: 300, create });
    const left = (push.payload.endsAt?.getTime() ?? Number.POSITIVE_INFINITY) - Date.now();
    expect(left).toBeLessThanOrEqual(5 * MINUTE);
    expect(left).toBeGreaterThan(4 * MINUTE);
  });
});

describe('la notification réécrite par une édition', () => {
  const ROW = '64d000000000000000000004';
  const announced = async (expiresAt: Date | null, readMessage: () => Promise<{ lifetimeSeconds: number } | null> = async () => null) => {
    const pushed: Array<{ payload: { endsAt?: Date; data: Record<string, string> } }> = [];
    const row = {
      id: ROW, userId: '64a000000000000000000001', type: 'new_message', priority: 'normal', title: null, subtitle: null, content: 'Petit message texte',
      context: { conversationId: 'c1', messageId: 'm1' }, metadata: {}, isRead: false, readAt: null, createdAt: new Date(), expiresAt, delivery: { emailSent: false, pushSent: true },
    };
    const service = new NotificationService({
      notification: { findUnique: async () => row, count: async () => 0, update: async () => row },
      message: { findUnique: readMessage },
      userPreferences: { findUnique: async () => null },
      userConversationPreferences: { findMany: async () => [] },
      $runCommandRaw: async () => ({}),
    } as never);
    const io = { to: () => io, emit: () => true };
    service.setSocketIO(io as never, new Map());
    service.setPushNotificationService({ sendToUser: async (options: never) => { pushed.push(options); return [{ success: true, tokenId: 't' }]; } } as never);
    await service.announceNotificationsReproduced([{ id: ROW, userId: row.userId }]);
    await service.flushPendingRevocations();
    return pushed;
  };

  it('re-sonne jusqu’à la fin du message, pas au-delà', async () => {
    const endsAt = new Date(Date.now() + MINUTE);
    const [push] = await announced(endsAt);
    expect(push.payload.data.type).toBe('new_message');
    expect(push.payload.endsAt).toEqual(endsAt);
  });

  it('tant que le message attend sa réception, la durée réglée la borne aussi', async () => {
    const waiting = new Date(Date.now() + 30 * DAY + 5 * MINUTE);
    const [push] = await announced(waiting, async () => ({ lifetimeSeconds: 300 }));
    expect((push.payload.endsAt?.getTime() ?? 0) - Date.now()).toBeLessThanOrEqual(5 * MINUTE);
    const [unread] = await announced(waiting, async () => { throw new Error('socket timeout'); });
    expect(unread.payload.endsAt).toEqual(waiting);
  });

  it('une échéance proche se suffit : la durée ne se relit pas', async () => {
    const readMessage = jest.fn(async () => ({ lifetimeSeconds: 300 }));
    const [push] = await announced(new Date(Date.now() + MINUTE), readMessage);
    expect(push.payload.endsAt).toBeDefined();
    expect(readMessage).not.toHaveBeenCalled();
  });

  it('ne re-sonne plus une fois le message échu : la bannière d’avant est retirée', async () => {
    const pushed = await announced(new Date(Date.now() - 1000));
    expect(pushed.map((push) => push.payload.data.type)).toEqual(['notification_revoked']);
  });
});

describe('chaque transporteur reçoit la borne', () => {
  type Sent = { android?: { ttl?: number }; apns?: { headers?: Record<string, string> }; webpush?: { headers?: Record<string, string> }; expiry?: number };
  const originalEnv = { ...process.env };
  afterEach(() => { process.env = originalEnv; });

  const sentTo = async (token: Record<string, unknown>, payload: Record<string, unknown>): Promise<Sent> => {
    process.env = { ...originalEnv, ENABLE_PUSH_NOTIFICATIONS: 'true', APNS_BUNDLE_ID: 'me.meeshy.app' };
    jest.resetModules();
    const { PushNotificationService } = await import('../../../services/PushNotificationService');
    const sent: Sent[] = [];
    const service = new PushNotificationService({
      userPreferences: { findUnique: async () => null },
      pushToken: { findMany: async () => [{ id: 't1', token: 'tok', sessionId: null, apnsEnvironment: 'production', ...token }], update: async () => ({}) },
      userSession: { findMany: async () => [{ id: 'live-session' }] },
    } as never);
    Object.assign(service, {
      initialized: true,
      firebaseMessaging: { send: async (message: Sent) => { sent.push(message); return 'id'; } },
      apnsClientProduction: { send: async (note: Sent) => { sent.push(note); return { sent: [{ device: 'x' }], failed: [] }; } },
    });
    await service.sendToUser({ userId: 'u1', types: ['apns', 'fcm'], payload: { title: 'Alice', body: 'Salut', data: { type: 'new_message', conversationId: 'c1' }, ...payload } } as never);
    expect(sent).toHaveLength(1);
    return sent[0];
  };

  const seconds = (at: unknown) => Number(at) * 1000 - Date.now();

  it('APNs direct', async () => {
    const note = await sentTo({ type: 'apns', platform: 'ios', bundleId: 'me.meeshy.app', appVersion: '3.0.0' }, { endsAt: new Date(Date.now() + MINUTE) });
    expect(seconds(note.expiry)).toBeLessThanOrEqual(MINUTE);
    expect(seconds(note.expiry)).toBeGreaterThan(MINUTE - 10_000);
  });

  it('iOS par FCM', async () => {
    const message = await sentTo({ type: 'fcm', platform: 'ios', bundleId: 'me.meeshy.app', appVersion: '3.0.0' }, { endsAt: new Date(Date.now() + MINUTE), collapseId: 'conv-c1' });
    expect(message.apns?.headers).toMatchObject({ 'apns-collapse-id': 'conv-c1' });
    expect(seconds(message.apns?.headers?.['apns-expiration'])).toBeLessThanOrEqual(MINUTE);
    expect(seconds(message.apns?.headers?.['apns-expiration'])).toBeGreaterThan(MINUTE - 10_000);
  });

  it.each([
    ['l’app Android native', { bundleId: 'me.meeshy.app', appVersion: '3.1.0' }],
    ['la coque et les versions qui affichent le bloc `notification`', { bundleId: null, appVersion: null }],
  ])('%s', async (_name, token) => {
    const message = await sentTo({ type: 'fcm', platform: 'android', ...token }, { endsAt: new Date(Date.now() + MINUTE), collapseId: 'conv-c1' });
    expect(message.android).toMatchObject({ collapseKey: 'conv-c1' });
    expect(message.android?.ttl).toBeLessThanOrEqual(MINUTE);
    expect(message.android?.ttl).toBeGreaterThan(MINUTE - 10_000);
  });

  it('le web, sans perdre son sujet', async () => {
    const message = await sentTo({ type: 'fcm', platform: 'web', bundleId: null, appVersion: null }, { endsAt: new Date(Date.now() + MINUTE), collapseId: 'conv-c1' });
    expect(message.webpush?.headers).toMatchObject({ Topic: 'conv-c1' });
    expect(Number(message.webpush?.headers?.TTL)).toBeLessThanOrEqual(60);
    expect(Number(message.webpush?.headers?.TTL)).toBeGreaterThan(50);
  });

  it('sans borne, rien ne change', async () => {
    const web = await sentTo({ type: 'fcm', platform: 'web', bundleId: null, appVersion: null }, { collapseId: 'conv-c1' });
    expect(web.webpush?.headers).toEqual({ Topic: 'conv-c1' });
    const android = await sentTo({ type: 'fcm', platform: 'android', bundleId: null, appVersion: null }, {});
    expect(android.android).not.toHaveProperty('ttl');
    const ios = await sentTo({ type: 'fcm', platform: 'ios', bundleId: 'me.meeshy.app', appVersion: '3.0.0' }, {});
    expect(ios.apns).not.toHaveProperty('headers');
  });
});
