/**
 * Le témoin SERVI du valideur partagé (#24770).
 *
 * `createValidator` est la porte de validation que des dizaines de routes
 * d'administration et de messages montent en `preHandler`. Son repli — la
 * branche « ce n'est pas une `ZodError`, donc je ne sais pas ce que c'est » —
 * servait `error instanceof Error ? error.message : 'Unknown error'` sous un
 * 500 : une seule ligne, et le texte de n'importe quelle exception levée
 * pendant la validation partait vers le client, sur chacune de ces routes.
 *
 * Le cliquet `__tests__/security/internal-error-text-sweep.test.ts` garde la
 * SOURCE. Ce témoin-ci garde la VALEUR SERVIE, et les deux ne se subsument pas :
 * le balayage lit un littéral, lui seul traverse le sérialiseur
 * (`app.inject()`, jamais un double du handler) et voit ce qui sort vraiment.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { createValidator } from '../helpers';

const SENTINELLE = 'mongodb://root:hunter2@10.0.0.4:27017/meeshy';

/**
 * Un schéma dont l'analyse LÈVE une exception ordinaire plutôt que de rendre
 * une `ZodError` — c'est exactement ce que fait un raffinement qui touche la
 * base, le disque ou un service pendant la validation.
 */
const schemaQuiLeve = z.object({ x: z.number() }).transform(() => {
  throw new Error(SENTINELLE);
});

async function monter(): Promise<FastifyInstance> {
  const app = Fastify();
  app.post('/porte', { preHandler: createValidator(schemaQuiLeve, 'body') }, async () => ({ success: true }));
  await app.ready();
  return app;
}

describe('createValidator — le repli ne sert pas le texte de l’exception', () => {
  it('rend 500 avec un libellé fixe, et la sentinelle ne part nulle part', async () => {
    const app = await monter();
    try {
      const res = await app.inject({ method: 'POST', url: '/porte', payload: { x: 1 } });

      expect(res.statusCode).toBe(500);
      const body = res.json();
      expect(body.success).toBe(false);
      expect(body.error).toBe('Validation error');
      // Les DEUX champs de l'enveloppe, pas seulement `error` : c'est par
      // `message` que onze des vingt-huit fuites de ce lot voyageaient.
      expect(res.body).not.toContain(SENTINELLE);
    } finally {
      await app.close();
    }
  });

  it('rend toujours 400 et la phrase de la saisie quand c’est une ZodError', async () => {
    const app = Fastify();
    app.post('/porte', { preHandler: createValidator(z.object({ x: z.string() }), 'body') }, async () => ({ success: true }));
    await app.ready();
    try {
      const res = await app.inject({ method: 'POST', url: '/porte', payload: { x: 1 } });

      expect(res.statusCode).toBe(400);
      // Une saisie à corriger est écrite POUR l'appelant : elle reste servie.
      expect(res.json().errors).toEqual([
        expect.objectContaining({ field: 'x' }),
      ]);
    } finally {
      await app.close();
    }
  });
});
