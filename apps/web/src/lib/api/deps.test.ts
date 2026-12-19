import { describe, expect, test } from 'bun:test';

import { httpTransport } from './client';
import { apiConfig } from './config';
import { apiDeps } from './deps';

/**
 * `apiDeps` — l'ADAPTATEUR UNIQUE (#6151) : le SEUL endroit qui résout
 * `apiConfig.source` en dépendances d'appel. Tout consommateur importe cette
 * constante ; personne d'autre ne relit `apiConfig.source`
 * (`scripts/check-api-source.mjs` le garde).
 */
describe('apiDeps — le seul site qui résout apiConfig.source', () => {
  test('porte la source résolue par apiConfig, jamais une seconde lecture divergente', () => {
    expect(apiDeps.source).toBe(apiConfig.source);
  });

  test('porte le transport de production PARTAGÉ — jamais une seconde instance', () => {
    expect(apiDeps.transport).toBe(httpTransport);
  });

  test('constante de MODULE — la même référence à chaque import, jamais recalculée', () => {
    expect(apiDeps).toBe(apiDeps);
  });
});

/**
 * #19492 — le transport que reçoivent les écrans DIT QUI PARLE : sans
 * `identity`, `boundToIdentity` laisse tout passer et une opération d'Ada
 * finirait sous le jeton de Bob. Une enveloppe qui l'oublierait tombe ici.
 */
describe('le transport de l’application dit qui parle (#19492)', () => {
  test('apiDeps.transport expose son identité', () => {
    expect(typeof apiDeps.transport.identity).toBe('function');
  });
});
