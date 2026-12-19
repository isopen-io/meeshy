import { AsyncLocalStorage } from 'node:async_hooks';
import { beforeEach, expect, test } from 'bun:test';

/**
 * LA SONDE DE RÉGIME (#21472) : le contexte asynchrone posé par un `beforeEach`
 * atteint-il le corps du témoin ?
 *
 * C'est de cette seule réponse que dépend la PROPRIÉTÉ des `act()` — donc le
 * mécanisme 1 de la garde. Mesuré le 2026-12-04 : oui sous bun 1.3.14 (la
 * version épinglée par la CI), non sous bun 1.4.4 (celle des conteneurs de
 * session). La sonde n'affirme rien sur une version : elle MESURE l'hôte qui
 * la joue, et `act-leak-guard.test.ts` en déduit ce que la garde peut tenir.
 */
const owners = new AsyncLocalStorage<number>();
beforeEach(() => owners.enterWith(1));

test('la propriété du contexte asynchrone, mesurée', () => {
  process.stderr.write(`PROPRIETE_DU_CONTEXTE=${owners.getStore() === 1 ? 'oui' : 'non'}\n`);
  expect(true).toBe(true);
});
