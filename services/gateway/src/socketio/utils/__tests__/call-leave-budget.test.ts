/**
 * #23404 — « un pré-vol de nettoyage d'appel qui ne nettoie rien ne consomme
 * plus le budget qui terminera l'appel ».
 *
 * Les témoins tournent contre le VRAI `SocketRateLimiter` — pas un double. Ce
 * qu'on garde est une propriété de COMPTE sur deux seaux et leurs fenêtres :
 * un double qui rend ce qu'on lui dit ne peut pas la voir (§ « un témoin de
 * VALEUR n'atteste une clause que si son double la LIT »).
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import {
  SOCKET_RATE_LIMITS,
  SocketRateLimiter,
  type RateLimitConfig,
} from '../../../utils/socket-rate-limiter';
import { spendCallLeaveBudget } from '../call-leave-budget';

const ACTOR = 'user_a';
const BUDGET = SOCKET_RATE_LIMITS.CALL_LEAVE;
const ALLOWANCE = SOCKET_RATE_LIMITS.CALL_LEAVE_NOOP;

const countOf = async (limiter: SocketRateLimiter, config: RateLimitConfig): Promise<number> =>
  (await limiter.getRateLimitInfo(ACTOR, config)).count;

describe('spendCallLeaveBudget — le débit des verbes de départ d\'appel et son rendu (#23404)', () => {
  let limiter: SocketRateLimiter;

  const spend = () => spendCallLeaveBudget({ limiter, actorKey: ACTOR });

  beforeEach(() => {
    limiter = new SocketRateLimiter();
  });

  afterEach(() => {
    limiter.destroy();
  });

  it('un départ nominal passe et dépense un jeton', async () => {
    const budget = await spend();

    expect(budget.allowed).toBe(true);
    expect(await countOf(limiter, BUDGET)).toBe(1);
  });

  it('UN NETTOYAGE QUI N\'A RIEN NETTOYÉ REND SON JETON : le seau retombe à zéro', async () => {
    const budget = await spend();
    expect(await countOf(limiter, BUDGET)).toBe(1);

    await budget.rendre();

    expect(await countOf(limiter, BUDGET)).toBe(0);
  });

  it('un départ RÉEL ne rend rien — le rendu n\'est pas automatique', async () => {
    await spend();

    expect(await countOf(limiter, BUDGET)).toBe(1);
  });

  it('le rendu est IDEMPOTENT : deux appels ne rendent pas le jeton d\'un autre geste', async () => {
    const premier = await spend();
    await spend();
    expect(await countOf(limiter, BUDGET)).toBe(2);

    await premier.rendre();
    await premier.rendre();

    expect(await countOf(limiter, BUDGET)).toBe(1);
  });

  it('un geste REFUSÉ ne rend rien (#20795) — sonder un seau plein resterait gratuit', async () => {
    for (let i = 0; i < BUDGET.maxRequests; i += 1) await spend();
    expect(await countOf(limiter, BUDGET)).toBe(BUDGET.maxRequests);

    const refuse = await spend();
    expect(refuse.allowed).toBe(false);

    await refuse.rendre();

    expect(await countOf(limiter, BUDGET)).toBeGreaterThanOrEqual(BUDGET.maxRequests);
  });

  it('LE RENDU EST BORNÉ PAR SON ALLOCATION : au-delà, un no-op paie comme tout geste', async () => {
    const budgets = [];
    for (let i = 0; i < ALLOWANCE.maxRequests + 3; i += 1) budgets.push(await spend());

    for (const budget of budgets) await budget.rendre();

    /* Les `ALLOWANCE.maxRequests` premiers rendus passent ; les suivants non —
       le seau garde donc exactement ce que l'allocation n'a pas couvert. C'est
       la seule propriété à garder : le COMPTE du seau d'allocation est un
       détail d'implémentation (une tentative de rendu refusée s'y compte
       aussi), et l'asserter gèlerait la mécanique au lieu de la règle. */
    expect(await countOf(limiter, BUDGET)).toBe(3);
  });

  it('l\'allocation est DÉRIVÉE du besoin : un appel sortant par pré-vol, cinq appels par minute, et autant de départs', () => {
    /* `CALL_INITIATE` borne les appels sortants, donc les pré-vols ; chaque
       appel commencé peut rendre un `call:leave` no-op. L'allocation ne se
       multiplie pas, elle s'additionne (#23402 : une allocation s'écrit sur le
       besoin ÉNONCÉ). */
    expect(ALLOWANCE.maxRequests).toBe(SOCKET_RATE_LIMITS.CALL_INITIATE.maxRequests * 2);
    expect(ALLOWANCE.windowMs).toBe(BUDGET.windowMs);
  });

  it('le seau reste PARTAGÉ avec les autres départs : le rendu dispense le geste, pas la famille', () => {
    expect(SOCKET_RATE_LIMITS.CALL_LEAVE.maxRequests).toBe(20);
    expect(ALLOWANCE.maxRequests).toBeLessThan(BUDGET.maxRequests);
  });
});
