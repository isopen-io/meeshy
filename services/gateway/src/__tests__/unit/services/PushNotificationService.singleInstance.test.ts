/**
 * #26468 — un seul service de push par passerelle, initialisé une seule fois.
 *
 * Après un redémarrage, une rafale de messages appelait `initialize()` pendant que le premier appel chargeait encore
 * ses modules : chacun ouvrait ses deux clients APNs, et les orphelins gardaient leurs minuteries jusqu'à l'arrêt. Un
 * second exemplaire du service cachait en plus l'état du disjoncteur qui sert les messages.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockProvider = jest.fn(() => ({ send: jest.fn(), shutdown: jest.fn() }));

jest.mock('@parse/node-apn', () => ({ __esModule: true, Provider: mockProvider, Notification: jest.fn() }), { virtual: true });

const APNS_ENV = {
  ENABLE_PUSH_NOTIFICATIONS: 'true',
  ENABLE_FCM_PUSH: 'false',
  ENABLE_APNS_PUSH: 'true',
  APNS_KEY_ID: 'KEY',
  APNS_TEAM_ID: 'TEAM',
  APNS_BUNDLE_ID: 'me.meeshy.app',
  APNS_KEY_CONTENT: 'clé',
};

const prisma = {} as never;

describe('le service de push', () => {
  const before = process.env;
  let push: typeof import('../../../services/PushNotificationService');

  beforeEach(async () => {
    jest.resetModules();
    mockProvider.mockClear();
    process.env = { ...before, ...APNS_ENV };
    push = await import('../../../services/PushNotificationService');
    process.env = before;
  });

  it('n’ouvre qu’un client APNs par environnement quand dix envois l’initialisent ensemble', async () => {
    const service = push.getPushNotificationService(prisma);

    await Promise.all(Array.from({ length: 10 }, () => service.initialize()));

    expect(mockProvider).toHaveBeenCalledTimes(2);
    expect(await service.deliveryTransports()).toEqual({ apns: true, fcm: false });
  });

  it('rouvre ses clients après un arrêt', async () => {
    const service = push.getPushNotificationService(prisma);
    await service.initialize();
    await service.shutdown();

    await service.initialize();

    expect(mockProvider).toHaveBeenCalledTimes(4);
  });
});
