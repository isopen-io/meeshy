/**
 * LE CŒUR « DÉPENSER PUIS RENDRE SI RIEN N'A BOUGÉ » — ses propriétés, une
 * seule fois (#23447).
 *
 * Les cinq familles ont chacune leurs témoins, qui gardent leur DISCRIMINANT
 * (« qu'est-ce qui compte comme "rien n'a bougé" ? »). Ce qu'on garde ICI est
 * la MÉCANIQUE qu'elles partagent désormais, et surtout la seule propriété que
 * le cœur a gagnée en les accueillant : **une chaîne de plusieurs débits.**
 *
 * Les témoins tournent contre le VRAI `SocketRateLimiter` — une propriété de
 * COMPTE sur des seaux et leurs fenêtres ne se mesure pas sur un double qui
 * rend ce qu'on lui dit.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';

import { SOCKET_RATE_LIMITS, SocketRateLimiter, type RateLimitConfig } from '../../../utils/socket-rate-limiter';
import { spendUndoable, spendUndoableChain } from '../undoable-socket-budget';

const ACTOR = 'user_a';
const OTHER = 'user_a:conv_1';

/**
 * Deux seaux ÉTROITS, pour que « plein » s'atteigne en un geste ou deux — et
 * trois `keyPrefix` DISTINCTS, parce que c'est le préfixe, et lui seul, qui
 * sépare deux seaux d'un même acteur (`SocketRateLimiter.localKey` :
 * `${config.keyPrefix || 'socket'}:${clé}:${fenêtre}`). Sans préfixe, les trois
 * configs de ce fichier partageaient UN seau et les témoins mesuraient la
 * somme — mesuré en les écrivant.
 */
const PREMIER: RateLimitConfig = { windowMs: 60_000, maxRequests: 2, keyPrefix: 'test:undoable:premier' };
const SECOND: RateLimitConfig = { windowMs: 60_000, maxRequests: 1, keyPrefix: 'test:undoable:second' };
const ALLOCATION: RateLimitConfig = { windowMs: 60_000, maxRequests: 1, keyPrefix: 'test:undoable:allocation' };

describe('spendUndoableChain — N débits sous UNE allocation (#23447)', () => {
  let limiter: SocketRateLimiter;
  const countOf = async (key: string, config: RateLimitConfig): Promise<number> =>
    (await limiter.getRateLimitInfo(key, config)).count;

  const chain = () =>
    spendUndoableChain({
      limiter,
      debits: [
        { key: ACTOR, budget: PREMIER },
        { key: OTHER, budget: SECOND },
      ],
      allowance: { key: ACTOR, budget: ALLOCATION },
    });

  beforeEach(() => {
    limiter = new SocketRateLimiter();
  });

  afterEach(() => {
    limiter.destroy();
  });

  it('dépense les deux débits dans l’ordre, et les rend TOUS LES DEUX', async () => {
    const budget = await chain();

    expect(budget.refusal).toBeNull();
    expect(await countOf(ACTOR, PREMIER)).toBe(1);
    expect(await countOf(OTHER, SECOND)).toBe(1);

    await budget.rendre();

    expect(await countOf(ACTOR, PREMIER)).toBe(0);
    expect(await countOf(OTHER, SECOND)).toBe(0);
  });

  it('LE DÉBIT PRIS AVANT CELUI QUI REFUSE NE SE REND PAS — un geste refusé coûte une unité (#20795)', async () => {
    // On remplit le SECOND seau (plafond 1) par une première chaîne complète.
    const first = await chain();
    expect(first.refusal).toBeNull();

    const refused = await chain();

    expect(refused.refusal?.debit.budget).toBe(SECOND);
    expect(refused.refusal?.resetInMs).toBeGreaterThan(0);
    // Le premier débit de la chaîne REFUSÉE a bien été pris, et il reste payé.
    expect(await countOf(ACTOR, PREMIER)).toBe(2);

    // Et son `rendre` est un no-op : il n'y a pas d'autre chemin vers le rendu
    // qu'une chaîne admise.
    await refused.rendre();
    expect(await countOf(ACTOR, PREMIER)).toBe(2);
  });

  it('le rendu est IDEMPOTENT : deux appels ne rendent qu’une fois', async () => {
    const budget = await chain();

    await budget.rendre();
    await budget.rendre();

    expect(await countOf(ACTOR, PREMIER)).toBe(0);
    expect(await countOf(OTHER, SECOND)).toBe(0);
  });

  it('ALLOCATION ÉPUISÉE : le rendu s’arrête, et le comportement redevient celui d’avant le lot', async () => {
    const premier = await chain();
    await premier.rendre();
    // L'allocation (plafond 1) est consommée par ce premier rendu.

    await limiter.reset(OTHER, SECOND);
    const second = await chain();
    expect(second.refusal).toBeNull();
    const avant = await countOf(ACTOR, PREMIER);

    await second.rendre();

    expect(await countOf(ACTOR, PREMIER)).toBe(avant);
  });
});

describe('spendUndoable — le cas d’UN débit, sucre sur la chaîne (#23405, #23447)', () => {
  let limiter: SocketRateLimiter;
  const countOf = async (config: RateLimitConfig): Promise<number> =>
    (await limiter.getRateLimitInfo(ACTOR, config)).count;

  const one = () => spendUndoable({ limiter, actorKey: ACTOR, budget: SECOND, allowance: ALLOCATION });

  beforeEach(() => {
    limiter = new SocketRateLimiter();
  });

  afterEach(() => {
    limiter.destroy();
  });

  it('rend `allowed` et `resetInMs`, et son rendu ramène le seau à zéro', async () => {
    const budget = await one();

    expect(budget.allowed).toBe(true);
    expect(budget.resetInMs).toBeGreaterThan(0);

    await budget.rendre();
    expect(await countOf(SECOND)).toBe(0);
  });

  it('un refus rend `allowed: false`, sa fenêtre, et un rendu qui ne rend rien', async () => {
    await one();
    const refused = await one();

    expect(refused.allowed).toBe(false);
    expect(refused.resetInMs).toBeGreaterThan(0);

    // Un geste REFUSÉ compte quand même (#20795) — mesuré ici, et c'est pour
    // cela que l'assertion porte sur l'INVARIANCE du compte, jamais sur une
    // valeur qu'on croirait savoir : le rendu d'un refus ne change RIEN.
    const apresRefus = await countOf(SECOND);
    await refused.rendre();
    expect(await countOf(SECOND)).toBe(apresRefus);
  });
});
