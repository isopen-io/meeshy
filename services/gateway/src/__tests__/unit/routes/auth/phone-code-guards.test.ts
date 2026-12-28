/**
 * Ce qu'un inconnu peut apprendre et essayer sur `POST /auth/send-phone-code`, `POST /auth/verify-phone` et
 * `POST /auth/resend-verification` : la même réponse que le contact ait un compte ou non, et des plafonds par adresse
 * et par numéro. Schémas réels.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';
import { registerMagicLinkRoutes } from '../../../../routes/auth/magic-link';

const makeAuthService = (overrides: Record<string, unknown> = {}) => ({
  jwtSecret: 'test-secret',
  sendPhoneVerificationCode: jest.fn<any>().mockResolvedValue({ success: true }),
  verifyPhone: jest.fn<any>().mockResolvedValue({ success: true }),
  ...overrides,
});

const buildApp = async ({ authService = makeAuthService() }: { authService?: ReturnType<typeof makeAuthService> } = {}) => {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async () => undefined);
  registerMagicLinkRoutes({ fastify: app, authService, prisma: {} } as never);
  await app.ready();
  return app;
};

describe('POST /send-phone-code et /verify-phone — un inconnu n’apprend rien et n’essaie pas sans fin', () => {
  it.each(['unknown', 'already_verified'])('répond comme un succès quand le motif est « %s »', async (reason) => {
    const nominal = await buildApp();
    const refuse = await buildApp({
      authService: makeAuthService({
        sendPhoneVerificationCode: jest.fn<any>().mockResolvedValue({ success: false, reason, error: 'motif interne' }),
      }),
    });
    const demande = { method: 'POST', url: '/send-phone-code', payload: { phoneNumber: '+33612345678' } } as const;
    const [attendu, servi] = [await nominal.inject(demande), await refuse.inject(demande)];

    expect(servi.statusCode).toBe(attendu.statusCode);
    expect(servi.json()).toEqual(attendu.json());
    await Promise.all([nominal.close(), refuse.close()]);
  });

  it('ferme la vérification après cinq essais sur un même numéro, quelle que soit son écriture', async () => {
    const verifyPhone = jest.fn<any>().mockResolvedValue({ success: false, error: 'Code invalide.' });
    const app = await buildApp({ authService: makeAuthService({ verifyPhone }) });
    const ecritures = ['+33612345678', '+33 612345678', '+336 12345678', '+33 6 12 34 56 78', '+33612 345678', '+3361234 5678'];
    const statuts: number[] = [];
    for (const phoneNumber of ecritures) {
      statuts.push((await app.inject({ method: 'POST', url: '/verify-phone', payload: { phoneNumber, code: '000000' } })).statusCode);
    }

    expect(statuts).toEqual([400, 400, 400, 400, 400, 429]);
    expect(verifyPhone).toHaveBeenCalledTimes(5);
    await app.close();
  });

  it('n’envoie pas plus de trois SMS par heure vers un même numéro', async () => {
    const sendPhoneVerificationCode = jest.fn<any>().mockResolvedValue({ success: true });
    const app = await buildApp({ authService: makeAuthService({ sendPhoneVerificationCode }) });
    const statuts: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      statuts.push((await app.inject({ method: 'POST', url: '/send-phone-code', payload: { phoneNumber: '+33612345678' } })).statusCode);
    }

    expect(statuts).toEqual([200, 200, 200, 429]);
    expect(sendPhoneVerificationCode).toHaveBeenCalledTimes(3);
    await app.close();
  });
});

describe('POST /resend-verification — la réponse ne dit rien du compte', () => {
  const demander = async (resendVerificationEmail: jest.Mock<any>) => {
    const app = await buildApp({ authService: makeAuthService({ resendVerificationEmail }) });
    const { statusCode, body } = await app.inject({ method: 'POST', url: '/resend-verification', payload: { email: 'alice@test.com' } });
    await app.close();
    return { statusCode, body };
  };

  it('adresse sans compte, déjà vérifiée, ou envoi raté : la même réponse', async () => {
    const inconnue = await demander(jest.fn<any>().mockResolvedValue({ success: true }));

    expect(inconnue.statusCode).toBe(200);
    expect(await demander(jest.fn<any>().mockResolvedValue({ success: false, error: 'Cette adresse email est déjà vérifiée.' }))).toEqual(inconnue);
    expect(await demander(jest.fn<any>().mockResolvedValue({ success: false, error: 'Erreur lors de l\'envoi de l\'email.' }))).toEqual(inconnue);
    expect(await demander(jest.fn<any>().mockRejectedValue(new Error('base injoignable')))).toEqual(inconnue);
  });

  it('elle n’attend pas l’envoi : sa durée ne dit rien non plus', async () => {
    const jamaisFini = jest.fn<any>(() => new Promise(() => undefined));

    expect((await demander(jamaisFini)).statusCode).toBe(200);
    expect(jamaisFini).toHaveBeenCalledWith('alice@test.com');
  });
});
