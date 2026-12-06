/**
 * #22036 — « un geste idempotent de réaction ne consomme pas son budget ».
 * Aucun témoin du dépôt ne l'énonçait, dans aucun sens.
 *
 * Les témoins tournent contre le VRAI `SocketRateLimiter` — pas un double. Ce
 * qu'on garde ici est une propriété de COMPTE sur deux seaux et leurs fenêtres :
 * un double qui rend ce qu'on lui dit ne peut pas la voir (§ « un témoin de
 * VALEUR n'atteste une clause que si son double la LIT »).
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import {
  SOCKET_RATE_LIMITS,
  SocketRateLimiter,
  type RateLimitConfig,
} from '../../../utils/socket-rate-limiter';
import { spendReactionBudget } from '../reaction-budget';

const ACTOR = 'user_a';
const BUDGET = SOCKET_RATE_LIMITS.REACTION_ADD;
const ALLOWANCE = SOCKET_RATE_LIMITS.REACTION_ADD_REPLAY;

// `getRateLimitInfo` est ASYNCHRONE depuis #21946 : elle lit le magasin partagé.
const countOf = async (limiter: SocketRateLimiter, config: RateLimitConfig): Promise<number> =>
  (await limiter.getRateLimitInfo(ACTOR, config)).count;

describe('spendReactionBudget — le débit d\'un geste de réaction et son rendu (#22036)', () => {
  let limiter: SocketRateLimiter;

  const spend = (budget: RateLimitConfig = BUDGET, allowance: RateLimitConfig = ALLOWANCE) =>
    spendReactionBudget({ limiter, actorKey: ACTOR, budget, replayAllowance: allowance });

  beforeEach(() => {
    limiter = new SocketRateLimiter();
  });

  afterEach(() => {
    limiter.destroy();
  });

  it('un geste nominal passe et dépense un jeton', async () => {
    const budget = await spend();

    expect(budget.allowed).toBe(true);
    expect(await countOf(limiter, BUDGET)).toBe(1);
  });

  it('UN GESTE IDEMPOTENT REND SON JETON : le seau retombe à zéro', async () => {
    const budget = await spend();
    expect(await countOf(limiter, BUDGET)).toBe(1);

    await budget.rendre();

    expect(await countOf(limiter, BUDGET)).toBe(0);
  });

  it('un geste ÉCRIVANT ne rend rien — le rendu n\'est pas automatique', async () => {
    await spend();

    // Pas d'appel à `rendre()` : c'est le site qui SAIT que la base n'a pas
    // bougé qui le décide, jamais ce module.
    expect(await countOf(limiter, BUDGET)).toBe(1);
  });

  it('LE SEAU ENTIER EN GESTES IDEMPOTENTS LAISSE PASSER LE GESTE SUIVANT, qui est NEUF', async () => {
    // Le scénario de l'issue : chaque tape est rejouée (double-fire d'interface
    // optimiste, réessai socket après un accusé perdu, second appareil). La
    // réaction existe déjà : le serveur n'écrit rien.
    for (let i = 0; i < BUDGET.maxRequests; i++) {
      const replay = await spend();
      expect(replay.allowed).toBe(true);
      await replay.rendre();
    }

    // Avant #22036, le seau était plein ici (30 jetons pour zéro écriture) et
    // ce geste-ci — le premier qui écrirait — était REFUSÉ.
    const neuf = await spend();

    expect(neuf.allowed).toBe(true);
  });

  it('UN GESTE REFUSÉ NE REND RIEN : sonder un seau plein reste payant', async () => {
    for (let i = 0; i < BUDGET.maxRequests; i++) await spend();

    const refuse = await spend();
    expect(refuse.allowed).toBe(false);

    const avant = await countOf(limiter, BUDGET);
    await refuse.rendre();

    expect(await countOf(limiter, BUDGET)).toBe(avant);
  });

  it('LE RENDU EST BORNÉ PAR L\'ALLOCATION — au-delà, un geste idempotent paie', async () => {
    // L'allocation se consomme à chaque RENDU, jamais à chaque geste.
    for (let i = 0; i < ALLOWANCE.maxRequests; i++) {
      const replay = await spend();
      await replay.rendre();
    }

    expect(await countOf(limiter, BUDGET)).toBe(0);
    expect(await countOf(limiter, ALLOWANCE)).toBe(ALLOWANCE.maxRequests);

    // Allocation épuisée : le comportement redevient EXACTEMENT celui d'avant
    // ce lot — la dégradation est monotone.
    const auDela = await spend();
    await auDela.rendre();

    expect(await countOf(limiter, BUDGET)).toBe(1);
  });

  it('un rendu demandé DEUX fois ne rend qu\'un jeton', async () => {
    const a = await spend();
    const b = await spend();
    expect(await countOf(limiter, BUDGET)).toBe(2);

    await a.rendre();
    await a.rendre();

    // Le second appel ne doit pas rendre le jeton de `b`.
    expect(await countOf(limiter, BUDGET)).toBe(1);
  });

  /**
   * La fenêtre roule par le TEMPS, pas par un `reset()` : deux entrées créées
   * dans la même milliseconde portent le MÊME `resetTime`, donc la même
   * identité, et l'identité ne peut rien distinguer là. C'est une propriété de
   * la fenêtre FIXE du magasin, pas du rendu — et c'est pourquoi ce témoin
   * avance l'horloge au lieu de vider le seau.
   */
  it('UNE FENÊTRE QUI A ROULÉ NE REÇOIT PAS LE JETON — elle ne l\'a jamais chargé', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-05T12:00:00.000Z'));
      const budget = await spend();
      expect(await countOf(limiter, BUDGET)).toBe(1);

      // La fenêtre expire entre le débit et le rendu : le magasin n'a plus
      // l'entrée qui portait ce jeton.
      jest.setSystemTime(new Date('2026-12-05T12:01:01.000Z'));
      const apresRoulement = await spend();
      expect(apresRoulement.allowed).toBe(true);
      expect(await countOf(limiter, BUDGET)).toBe(1);

      await budget.rendre();

      // Créditer ici volerait un jeton à une fenêtre qui ne l'a jamais compté :
      // un rendu échoue en rendant MOINS, jamais en rendant plus.
      expect(await countOf(limiter, BUDGET)).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('les deux SENS ont des seaux séparés : saturer les rejeux d\'ajout ne ferme pas le rendu d\'un retrait', async () => {
    for (let i = 0; i < ALLOWANCE.maxRequests; i++) {
      const replay = await spend();
      await replay.rendre();
    }

    const retrait = await spend(
      SOCKET_RATE_LIMITS.REACTION_REMOVE,
      SOCKET_RATE_LIMITS.REACTION_REMOVE_REPLAY
    );
    await retrait.rendre();

    expect(await countOf(limiter, SOCKET_RATE_LIMITS.REACTION_REMOVE)).toBe(0);
  });
});
