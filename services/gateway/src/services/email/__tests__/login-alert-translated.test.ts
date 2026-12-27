/**
 * L'alerte « nouvelle connexion » se lit dans la langue de son destinataire :
 * c'est l'e-mail qui permet de couper un compte volé.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockAxiosPost = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock('axios', () => ({ __esModule: true, default: { post: (...args: unknown[]) => mockAxiosPost(...args) } }));

import { EmailService } from '../../EmailService';
import { registerEmailRecipientLookup } from '../recipient-policy';
import { getAlertTypeLabel, getDigestTranslations, translations, type SupportedLanguage } from '../translations';

const originalEnv = { ...process.env };

const sentLoginAlert = async (language: string): Promise<{ subject: string; textContent: string; htmlContent: string }> => {
  await new EmailService().sendLoginAlertEmail({
    to: 'user@example.com', name: 'Alex', language,
    deviceName: 'iPhone 15', deviceOS: 'iOS 26', appOrBrowser: 'Meeshy iOS', location: 'Lyon', ip: '203.0.113.7',
    loginTime: new Date('2026-12-20T10:30:00Z'), timezone: 'Europe/Paris', latitude: 45.76, longitude: 4.83,
    previousDeviceName: 'MacBook Pro', previousLocation: 'Lyon', previousLoginTime: new Date('2026-12-10T09:00:00Z'),
    revokeAllUrl: 'https://meeshy.me/revoke-all',
  });
  return mockAxiosPost.mock.calls[0]?.[1] as { subject: string; textContent: string; htmlContent: string };
};

describe('alerte « nouvelle connexion » par langue', () => {
  beforeEach(() => {
    process.env = { ...originalEnv, BREVO_API_KEY: 'brevo-key' };
    registerEmailRecipientLookup(async () => 'verified');
    mockAxiosPost.mockReset();
    mockAxiosPost.mockResolvedValue({ data: { messageId: 'm1' }, status: 200, headers: {} });
  });
  afterEach(() => {
    process.env = originalEnv;
  });

  it.each([
    ['fr', 'Nouvelle connexion détectée', 'Une connexion a été effectuée sur votre compte.', 'Déconnecter tous mes appareils'],
    ['es', 'Nuevo inicio de sesión', 'Se ha iniciado sesión en tu cuenta.', 'Desconectar todos mis dispositivos'],
    ['pt', 'Novo login detectado', 'Foi feito um login na sua conta.', 'Desconectar todos os meus dispositivos'],
    ['it', 'Nuovo accesso rilevato', 'È stato effettuato un accesso al tuo account.', 'Disconnetti tutti i miei dispositivi'],
    ['de', 'Neue Anmeldung erkannt', 'Bei deinem Konto hat eine Anmeldung stattgefunden.', 'Alle meine Geräte abmelden'],
    ['en', 'New login detected', 'A login was made to your account.', 'Disconnect all my devices'],
  ])('%s : objet, phrase et bouton partent dans cette langue', async (language, title, intro, button) => {
    const mail = await sentLoginAlert(language);

    expect(mail.subject).toBe(`${title} - Meeshy`);
    expect(mail.textContent).toContain(intro);
    expect(mail.htmlContent).toContain(button);
  });

  it.each(['es', 'pt', 'it', 'de'] as const)('%s : aucune phrase ne reste en anglais', (language: SupportedLanguage) => {
    const untranslated = Object.entries(translations.en.loginAlert)
      .filter(([key, english]) => translations[language].loginAlert[key as keyof typeof translations.en.loginAlert] === english)
      .map(([key]) => key);

    expect(untranslated).toEqual([]);
  });
});

describe('les e-mails d’alerte et de résumé gardent leurs accents', () => {
  it('fr : les libellés d’alerte', () => {
    expect(getAlertTypeLabel('login_new_device', 'fr').description).toBe('Une connexion a été effectuée depuis un nouvel appareil ou navigateur.');
    expect(getAlertTypeLabel('password_changed', 'fr').label).toBe('Mot de passe modifié');
    expect(getAlertTypeLabel('missed_call', 'fr').label).toBe('Appel manqué');
  });

  it.each([
    ['fr', 'managePrefs', 'Gérer mes préférences email'],
    ['es', 'linkValidity', 'Este enlace de acceso es válido durante 24 h.'],
    ['pt', 'subject', 'Você tem {count} notificações não lidas - Meeshy'],
    ['it', 'linkValidity', 'Questo link di accesso è valido per 24 h.'],
    ['de', 'buttonText', 'Meeshy öffnen'],
  ])('%s : le résumé quotidien (%s)', (language, key, expected) => {
    expect(getDigestTranslations(language)[key]).toBe(expected);
  });
});
