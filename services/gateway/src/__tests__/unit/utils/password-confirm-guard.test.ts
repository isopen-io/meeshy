/**
 * Le plafond des gestes qui redemandent le mot de passe : dix essais par compte
 * et par dix minutes, d'où qu'ils viennent.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { passwordConfirmGuard } from '../../../utils/password-confirm-guard';

const PLAFOND = 10;

describe('le plafond de confirmation du mot de passe', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'setTimeout'] });
    app = Fastify({ trustProxy: true });
    app.addHook('onRequest', async (request) => {
      const { 'x-compte': userId, 'x-porteur': porteur } = request.headers;
      if (userId) Object.assign(request, porteur === 'authContext' ? { authContext: { userId } } : { user: { userId } });
    });
    app.post('/confirmer', { preHandler: passwordConfirmGuard() }, async () => ({ success: true }));
    await app.ready();
  });
  afterEach(async () => {
    jest.useRealTimers();
    await app.close();
  });

  const essayer = async (compte: string | null, adresse: string, porteur = 'user') => {
    const { statusCode } = await app.inject({
      method: 'POST',
      url: '/confirmer',
      headers: { 'x-forwarded-for': adresse, ...(compte ? { 'x-compte': compte, 'x-porteur': porteur } : {}) },
    });
    return statusCode;
  };
  const enSerie = async (nombre: number, essai: (rang: number) => Promise<number>) => {
    const reponses: number[] = [];
    for (let rang = 1; rang <= nombre; rang += 1) reponses.push(await essai(rang));
    return reponses;
  };

  it('le onzième essai d’un compte est refusé, même si chaque essai vient d’une autre adresse', async () => {
    const reponses = await enSerie(PLAFOND + 1, (rang) => essayer('alice', `203.0.113.${rang}`));

    expect(reponses).toEqual([...Array(PLAFOND).fill(200), 429]);
  });

  it('le compte a un seul seau, que la route le lise par la session ou par le contexte', async () => {
    const reponses = await enSerie(PLAFOND + 1, (rang) => essayer('alice', '203.0.113.1', rang % 2 ? 'user' : 'authContext'));

    expect(reponses.at(-1)).toBe(429);
  });

  it('un autre compte, depuis la même adresse, garde ses essais', async () => {
    await enSerie(PLAFOND + 1, () => essayer('alice', '203.0.113.1'));

    expect(await essayer('bob', '203.0.113.1')).toBe(200);
  });

  it('dix minutes plus tard, le compte retrouve ses essais', async () => {
    await enSerie(PLAFOND + 1, () => essayer('alice', '203.0.113.1'));

    jest.setSystemTime(Date.now() + 10 * 60 * 1000 - 1000);
    expect(await essayer('alice', '203.0.113.1')).toBe(429);
    jest.setSystemTime(Date.now() + 2000);
    expect(await essayer('alice', '203.0.113.1')).toBe(200);
  });
});
