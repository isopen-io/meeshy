/**
 * L'IDENTITÉ D'UNE FENÊTRE EST UNE SECONDE, DONC AUCUN BUDGET NE DESCEND SOUS
 * UNE SECONDE (#21946)
 *
 * `spend` rend `window`, l'identité que `giveBack` doit retrouver pour savoir
 * si son jeton appartient encore à la fenêtre vivante. Cette identité est le
 * `reset` du magasin partagé : un instant epoch en **SECONDES**
 * (`Math.ceil(resetAt / 1000)`, `RateLimiter.getRateLimitInfo`).
 *
 * La `Map` d'instance retirée par ce lot comparait des millisecondes, donc
 * n'avait pas cette contrainte. Le magasin de la grappe, lui, impose une
 * précondition de SOUNDNESS :
 *
 * > Deux fenêtres consécutives d'un même budget sont séparées par `windowMs`.
 * > Leurs `reset` ne diffèrent donc que si `windowMs >= 1000`.
 *
 * Sous une fenêtre de 500 ms, la fenêtre suivante porterait la MÊME identité
 * une fois sur deux, et `giveBack` créditerait une fenêtre qui n'a jamais
 * chargé son jeton — exactement la dette que #20795 interdit, réintroduite
 * par un budget qu'on croirait anodin.
 *
 * Le plus court des budgets vaut aujourd'hui 1 000 ms : la précondition tient,
 * **et elle tient de justesse.** C'est pourquoi elle est gelée ici plutôt que
 * laissée à la relecture — rien, dans l'écriture d'un budget neuf, ne fait
 * penser à l'identité d'une fenêtre.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { SOCKET_RATE_LIMITS, type RateLimitConfig } from '../socket-rate-limiter';

/**
 * La borne vient de la GRANULARITÉ de `reset`, pas d'un goût : une seconde.
 * L'écrire ici, et non en ligne, pour que le rouge NOMME la raison.
 */
const GRANULARITE_DE_L_IDENTITE_MS = 1_000;

const budgets = Object.entries(SOCKET_RATE_LIMITS) as ReadonlyArray<readonly [string, RateLimitConfig]>;

describe('L’identité d’une fenêtre impose un plancher à tout budget (#21946)', () => {
  it('le relevé n’est pas vide — une garde négative qui ne balaie rien reste verte', () => {
    expect(budgets.length).toBeGreaterThan(40);
  });

  it('aucun budget ne descend sous la granularité de l’identité de fenêtre', () => {
    const trop_courts = budgets
      .filter(([, config]) => config.windowMs < GRANULARITE_DE_L_IDENTITE_MS)
      .map(([nom, config]) => `${nom} (${config.windowMs} ms)`);

    expect(trop_courts).toEqual([]);
  });

  it('chaque budget porte les trois champs dont le seau est construit', () => {
    const incomplets = budgets
      .filter(
        ([, config]) =>
          !Number.isFinite(config.maxRequests) ||
          config.maxRequests <= 0 ||
          !Number.isFinite(config.windowMs) ||
          typeof config.keyPrefix !== 'string' ||
          config.keyPrefix.length === 0
      )
      .map(([nom]) => nom);

    expect(incomplets).toEqual([]);
  });

  /**
   * Un seau est clé par `keyPrefix` : deux budgets qui le partagent
   * partageraient leur FENÊTRE, et le plus serré des deux imposerait son
   * plafond à l'autre en silence.
   */
  it('deux budgets ne partagent jamais un keyPrefix', () => {
    const vus = new Map<string, string[]>();
    for (const [nom, config] of budgets) {
      const prefixe = config.keyPrefix ?? 'socket';
      vus.set(prefixe, [...(vus.get(prefixe) ?? []), nom]);
    }

    const partages = [...vus.entries()]
      .filter(([, noms]) => noms.length > 1)
      .map(([prefixe, noms]) => `${prefixe} ← ${noms.join(', ')}`);

    expect(partages).toEqual([]);
  });
});
