/**
 * #21220 — l'alerte « Nouvelle connexion » échappe le HTML des valeurs
 * déclarées par l'appareil (audit adversarial, constat C1).
 *
 * Extrait de `EmailService.test.ts` (§ sendLoginAlertEmail) — ce fichier
 * dépassait son budget de taille hérité après l'ajout de ce témoin, suivant
 * le patron déjà établi des sibling `EmailService.*.test.ts` du répertoire.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

const originalEnv = { ...process.env };
const mockAxiosPost = jest.fn<any>();

async function getEmailServiceWithEnv(envOverrides: Record<string, string> = {}) {
  delete process.env.BREVO_API_KEY;
  delete process.env.SENDGRID_API_KEY;
  delete process.env.MAILGUN_API_KEY;
  delete process.env.MAILGUN_DOMAIN;
  delete process.env.EMAIL_FROM_NAME;
  delete process.env.EMAIL_FROM;

  Object.keys(envOverrides).forEach((key) => {
    process.env[key] = envOverrides[key];
  });

  jest.resetModules();
  jest.doMock('axios', () => ({ __esModule: true, default: { post: mockAxiosPost } }));

  (await import('../../../services/email/recipient-policy')).registerEmailRecipientLookup(async () => 'verified'); // #8238
  const module = await import('../../../services/EmailService');
  return { EmailService: module.EmailService, module };
}

function createSuccessResponse(data: any = {}) {
  return Promise.resolve({
    data,
    status: 200,
    headers: { 'x-message-id': 'mock-message-id' },
  });
}

const baseData = {
  to: 'user@example.com',
  name: 'Alice',
  language: 'en',
  deviceName: 'iPhone 15',
  deviceOS: 'iOS 17',
  appOrBrowser: 'Meeshy iOS',
  location: 'Paris, France',
  ip: '1.2.3.4',
  loginTime: new Date('2024-01-15T10:30:00Z'),
  timezone: 'Europe/Paris',
  latitude: 48.8566,
  longitude: 2.3522,
  previousDeviceName: 'MacBook Pro',
  previousLocation: 'Lyon, France',
  previousLoginTime: new Date('2024-01-10T09:00:00Z'),
  revokeAllUrl: 'https://meeshy.me/revoke-all',
};

describe('EmailService — sendLoginAlertEmail', () => {
  beforeEach(() => {
    mockAxiosPost.mockReset();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('#21220 — le modèle déclaré par l’appareil n’injecte aucun HTML dans l’alerte', async () => {
    const { EmailService } = await getEmailServiceWithEnv({ BREVO_API_KEY: 'brevo-key' });
    const service = new EmailService();
    mockAxiosPost.mockReturnValueOnce(createSuccessResponse({ messageId: 'la-005' }));

    await service.sendLoginAlertEmail({
      ...baseData,
      deviceName: '<a href="https://evil.example">Vérifiez</a>',
      location: '<img src=x>',
    });

    const html = (mockAxiosPost.mock.calls[0]![1] as { htmlContent: string }).htmlContent;
    expect(html).not.toContain('<a href="https://evil.example');
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('&lt;a href=&quot;https://evil.example&quot;&gt;');
  });
});
