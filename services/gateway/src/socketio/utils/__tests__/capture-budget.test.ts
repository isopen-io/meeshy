/**
 * #23402 — le budget d'une déclaration de capture, et les trois propriétés que
 * ses deux jumeaux (`message-send-budget`, `reaction-budget`) gardent déjà.
 *
 * Relevé par l'audit adversarial du lot : ce module était le SEUL des trois
 * sans suite à lui, donc l'idempotence de `rendre`, son no-op sur un budget
 * refusé et la boucle des `extras` n'avaient aucun témoin direct. Une asymétrie
 * entre jumeaux est une question, pas un détail.
 *
 * Les témoins tournent contre le VRAI `SocketRateLimiter` : le module est pur,
 * et un double de limiteur ne pourrait pas dire si un jeton est revenu.
 *
 * @jest-environment node
 */

import { describe, it, expect, afterEach } from '@jest/globals';

import { SOCKET_RATE_LIMITS, SocketRateLimiter, type RateLimitConfig } from '../../../utils/socket-rate-limiter';
import { spendCaptureDeclarationBudget } from '../capture-budget';

const limiters: SocketRateLimiter[] = [];
afterEach(() => limiters.splice(0).forEach((limiter) => limiter.destroy()));

const KEY = 'acteur:conversation';

const BUDGET: RateLimitConfig = { maxRequests: 2, windowMs: 60_000, keyPrefix: 'test:capture:budget' };
const ALLOWANCE: RateLimitConfig = { maxRequests: 1, windowMs: 60_000, keyPrefix: 'test:capture:allowance' };
const VOISIN: RateLimitConfig = { maxRequests: 5, windowMs: 60_000, keyPrefix: 'test:capture:voisin' };

function makeLimiter(): SocketRateLimiter {
  const limiter = new SocketRateLimiter();
  limiters.push(limiter);
  return limiter;
}

const countOf = async (limiter: SocketRateLimiter, config: RateLimitConfig): Promise<number> =>
  (await limiter.getRateLimitInfo(KEY, config)).count;

describe('spendCaptureDeclarationBudget — le jeton revient, une fois, et sous allocation (#23402)', () => {
  it('rend le jeton du débit, et le seau retrouve son compte', async () => {
    const limiter = makeLimiter();

    const budget = await spendCaptureDeclarationBudget({ limiter, actorKey: KEY, budget: BUDGET, replayAllowance: ALLOWANCE });
    expect(budget.allowed).toBe(true);
    expect(await countOf(limiter, BUDGET)).toBe(1);

    await budget.rendre();
    expect(await countOf(limiter, BUDGET)).toBe(0);
  });

  it('ne rend qu’UNE fois — un second appel ne crédite pas le débit d’une autre déclaration', async () => {
    const limiter = makeLimiter();
    const budget = await spendCaptureDeclarationBudget({ limiter, actorKey: KEY, budget: BUDGET, replayAllowance: ALLOWANCE });

    await budget.rendre();
    await budget.rendre();
    await budget.rendre();

    expect(await countOf(limiter, BUDGET)).toBe(0);
    // Et l'allocation n'a été consommée qu'une fois, pas trois.
    expect(await countOf(limiter, ALLOWANCE)).toBe(1);
  });

  it('un budget REFUSÉ ne rend rien — la structure l’interdit, elle ne le recommande pas (#20795)', async () => {
    const limiter = makeLimiter();
    await spendCaptureDeclarationBudget({ limiter, actorKey: KEY, budget: BUDGET, replayAllowance: ALLOWANCE });
    await spendCaptureDeclarationBudget({ limiter, actorKey: KEY, budget: BUDGET, replayAllowance: ALLOWANCE });

    const refuse = await spendCaptureDeclarationBudget({ limiter, actorKey: KEY, budget: BUDGET, replayAllowance: ALLOWANCE });
    expect(refuse.allowed).toBe(false);

    const avant = await countOf(limiter, BUDGET);
    await refuse.rendre();
    expect(await countOf(limiter, BUDGET)).toBe(avant);
    // Un refus ne touche même pas l'allocation.
    expect(await countOf(limiter, ALLOWANCE)).toBe(0);
  });

  it('au-delà de l’allocation, le jeton reste consommé — dégradation MONOTONE', async () => {
    const limiter = makeLimiter();

    const premier = await spendCaptureDeclarationBudget({ limiter, actorKey: KEY, budget: BUDGET, replayAllowance: ALLOWANCE });
    await premier.rendre();
    expect(await countOf(limiter, BUDGET)).toBe(0);

    // L'allocation (1) est épuisée : le rejeu suivant paie, comme avant le lot.
    const second = await spendCaptureDeclarationBudget({ limiter, actorKey: KEY, budget: BUDGET, replayAllowance: ALLOWANCE });
    await second.rendre();
    expect(await countOf(limiter, BUDGET)).toBe(1);
  });

  /**
   * #23409 — LE RENDU NE TOUCHE QUE LE SEAU DE LA DÉCLARATION.
   *
   * #23402 lui faisait aussi porter les jetons pris plus bas, par un canal
   * `extras`. Ce canal est retiré : le jeton HORAIRE des avis se rend au
   * MESSAGE qui n'a rien écrit, sans allocation, parce que ce seau borne les
   * ÉCRITURES et que son rendu n'ouvre aucune lecture à borner. La portée
   * déclaration, elle, perdait un avis — à seau horaire presque plein, un rejeu
   * épinglait le plafond et fermait la capture suivante.
   *
   * Ce témoin est donc l'INVERSE de celui qu'il remplace, et c'est voulu : il
   * dira à qui veut rebrancher un canal d'`extras` que le jeton qu'il y mettrait
   * a déjà son rendu, ailleurs, sous une autre portée.
   */
  /**
   * CE QUE CE TÉMOIN NE PROUVE PAS, écrit parce que le premier jet affirmait le
   * contraire. Il disait « il dira à qui veut rebrancher un canal d'`extras`
   * que ce jeton a déjà son rendu ailleurs » — c'est faux, et l'audit
   * adversarial l'a montré : `rendre()` est appelé sans argument, donc
   * rebrancher `rendre(extras?)` à l'identique le laisserait **VERT**. C'était
   * une tautologie sur un appel d'arité zéro, et elle avait remplacé un témoin
   * qui, lui, pouvait tomber.
   *
   * Il garde donc une chose plus modeste : **l'ARITÉ DÉCLARÉE**. Et le second
   * audit a mesuré jusqu'où cela porte — une réouverture sur trois :
   *
   * | forme de réouverture | `rendre.length` | ce témoin |
   * |---|---|---|
   * | `rendre(extras?: readonly …[])` | 1 | **ROUGIT** ✓ |
   * | `rendre(extras = [])` | 0 | reste vert |
   * | `rendre(...extras)` | 0 | reste vert |
   *
   * Un paramètre par DÉFAUT et un paramètre de RESTE ne comptent pas dans
   * `Function.length`. Le témoin attrape donc la forme la plus probable, et
   * c'est écrit ici pour que personne ne le lise comme une garde complète.
   *
   * La propriété de FOND — un jeton horaire pris par un no-op est rendu quel
   * que soit le verdict de ses voisins — est gardée par
   * `contentCaptureNotices.test.ts` § « déclaration MIXTE » et § « ÉPINGLAGE »,
   * qui assertent le compte du seau et rougissent sous la mutation (mesuré :
   * 3 rouges).
   */
  it('ne rend QUE le seau de la déclaration, et sa signature n’admet aucun extra', async () => {
    const limiter = makeLimiter();
    const budget = await spendCaptureDeclarationBudget({ limiter, actorKey: KEY, budget: BUDGET, replayAllowance: ALLOWANCE });

    await limiter.spend(KEY, VOISIN);
    await limiter.spend(KEY, VOISIN);
    expect(await countOf(limiter, VOISIN)).toBe(2);

    // `rendre` est d'arité ZÉRO : le canal d'`extras` de #23402 n'existe plus,
    // et le type le dit. Le passer ne compile pas.
    expect(budget.rendre).toHaveLength(0);
    await budget.rendre();

    expect(await countOf(limiter, BUDGET)).toBe(0);
    expect(await countOf(limiter, VOISIN)).toBe(2);
  });

  it('l’allocation épuisée ne rend pas le débit — une seule question gouverne la déclaration', async () => {
    const limiter = makeLimiter();
    await (await spendCaptureDeclarationBudget({ limiter, actorKey: KEY, budget: BUDGET, replayAllowance: ALLOWANCE })).rendre();

    const budget = await spendCaptureDeclarationBudget({ limiter, actorKey: KEY, budget: BUDGET, replayAllowance: ALLOWANCE });
    await budget.rendre();

    expect(await countOf(limiter, BUDGET)).toBe(1);
  });

  it('le rendu nomme la clé du DÉBIT — jamais le seau de quelqu’un d’autre', async () => {
    const limiter = makeLimiter();
    const autreActeur = 'quelqu-un-autre:conversation';

    await limiter.spend(autreActeur, BUDGET);
    const budget = await spendCaptureDeclarationBudget({ limiter, actorKey: KEY, budget: BUDGET, replayAllowance: ALLOWANCE });
    await budget.rendre();

    expect(await countOf(limiter, BUDGET)).toBe(0);
    expect((await limiter.getRateLimitInfo(autreActeur, BUDGET)).count).toBe(1);
  });

  it('les deux budgets réels du chemin de capture sont ceux que le service dépense', () => {
    expect(SOCKET_RATE_LIMITS.MESSAGE_CAPTURE.maxRequests).toBe(6);
    // L'allocation ne dépasse pas le besoin ÉNONCÉ : un rejeu par déclaration.
    expect(SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_REPLAY.maxRequests).toBe(SOCKET_RATE_LIMITS.MESSAGE_CAPTURE.maxRequests);
    expect(SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_REPLAY.windowMs).toBe(SOCKET_RATE_LIMITS.MESSAGE_CAPTURE.windowMs);
  });
});
