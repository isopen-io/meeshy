/**
 * Un fournisseur push NON INITIALISÉ est une panne du SERVEUR (#26126) : trois envois de suite désactivaient les
 * appareils sains de tout le monde, et ils ne recevaient plus rien une fois la configuration revenue.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => {
  const quiet = { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return { enhancedLogger: { ...quiet, child: () => quiet }, notificationLogger: quiet, pushLogger: quiet, securityLogger: quiet };
});

const ENV = { ...process.env };

const sendTo = async (token: { type: string; platform: string }) => {
  const pushToken = {
    findMany: jest.fn(async () => [{ id: 't1', token: 'abc', bundleId: 'me.meeshy.app', ...token }]),
    findUnique: jest.fn(async () => ({ failedAttempts: 2 })),
    update: jest.fn(async () => ({})),
  };
  const userPreferences = { findUnique: jest.fn(async () => null) };
  const userSession = { findMany: jest.fn(async () => [{ id: 's1' }]) };
  const { PushNotificationService } = await import('../../../services/PushNotificationService');
  const service = new PushNotificationService({ pushToken, userPreferences, userSession } as never);
  const results = await service.sendToUser({ userId: 'u1', payload: { title: 'T', body: 'B' } });
  return { results, pushToken };
};

describe('un fournisseur push non initialisé', () => {
  beforeEach(() => {
    jest.resetModules();
    process.env = { ...ENV, ENABLE_PUSH_NOTIFICATIONS: 'true', ENABLE_APNS_PUSH: 'true', ENABLE_FCM_PUSH: 'true', APNS_KEY_ID: '', APNS_TEAM_ID: '', APNS_KEY_PATH: '', FIREBASE_ADMIN_CREDENTIALS_PATH: '' };
  });

  it.each([
    { type: 'apns', platform: 'ios', error: /APNS .* not initialized/ },
    { type: 'fcm', platform: 'android', error: /Firebase not initialized/ },
  ])('$type : l’envoi échoue, le jeton reste actif et son compteur ne bouge pas', async ({ type, platform, error }) => {
    const { results, pushToken } = await sendTo({ type, platform });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ success: false, error: expect.stringMatching(error) });
    expect(pushToken.update).not.toHaveBeenCalled();
  });
});
