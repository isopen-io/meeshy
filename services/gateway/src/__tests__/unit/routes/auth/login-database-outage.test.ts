/**
 * @jest-environment node
 *
 * Une base coupée n'est ni un mauvais mot de passe ni un essai : la réponse est 503 et l'essai est rendu, sans quoi la
 * personne qui a raison reste fermée dehors un quart d'heure après le retour du service. Vrais limiteurs.
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';
import { registerLoginRoutes } from '../../../../routes/auth/login';
import { SessionLookupUnavailableError } from '../../../../services/auth/session-admission';

const outage = () => jest.fn<any>().mockRejectedValue(new SessionLookupUnavailableError(new Error('Server selection timeout')));

const mount = async (authService: Record<string, unknown>) => {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async () => undefined);
  registerLoginRoutes({ fastify: app, authService, redis: null, prisma: null } as never);
  await app.ready();
  return app;
};

describe.each([
  ['/login', { username: 'alice', password: 'secret123' }, 'authenticate'],
  ['/login/2fa', { twoFactorToken: 'jeton', code: '123456' }, 'completeAuthWith2FA'],
])('POST %s pendant une coupure de la base', (url, payload, method) => {
  it('rend 503 à chaque essai, jamais un refus d’identifiants ni un plafond', async () => {
    const app = await mount({ [method]: outage() });
    const answers: Array<{ status: number; code: unknown }> = [];
    for (let i = 0; i < 8; i += 1) {
      const response = await app.inject({ method: 'POST', url, payload });
      answers.push({ status: response.statusCode, code: response.json().code });
    }

    expect(answers).toEqual(Array.from({ length: 8 }, () => ({ status: 503, code: 'AUTH_UNAVAILABLE' })));
    await app.close();
  });
});
