/**
 * #23405 — « un geste d'enregistrement d'appel sans effet ne consomme plus son
 * budget ». Quatrième et dernier budget de la classe relevée par #23402.
 *
 * Deux moitiés, et aucune ne subsume l'autre : le DÉBIT rendable (ce fichier,
 * contre le VRAI limiteur — une propriété de COMPTE ne se mesure pas sur un
 * double) et le DISCRIMINANT, c'est-à-dire ce que l'autorité DÉCLARE inerte
 * (`callRecording-sans-effet-23405.test.ts`).
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import {
  SOCKET_RATE_LIMITS,
  SocketRateLimiter,
  type RateLimitConfig,
} from '../../../utils/socket-rate-limiter';
import { spendCallRecordingBudget } from '../call-recording-budget';

const ACTOR = 'user_rec';
const BUDGET = SOCKET_RATE_LIMITS.CALL_RECORDING;
const ALLOWANCE = SOCKET_RATE_LIMITS.CALL_RECORDING_NOOP;

const countOf = async (limiter: SocketRateLimiter, config: RateLimitConfig): Promise<number> =>
  (await limiter.getRateLimitInfo(ACTOR, config)).count;

describe('spendCallRecordingBudget — le débit des verbes d\'enregistrement et son rendu (#23405)', () => {
  let limiter: SocketRateLimiter;

  const spend = () => spendCallRecordingBudget({ limiter, actorKey: ACTOR });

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

  it('UN GESTE SANS EFFET REND SON JETON : le seau retombe à zéro', async () => {
    const budget = await spend();

    await budget.rendre();

    expect(await countOf(limiter, BUDGET)).toBe(0);
  });

  it('un geste REFUSÉ ne rend rien (#20795)', async () => {
    for (let i = 0; i < BUDGET.maxRequests; i += 1) await spend();

    const refuse = await spend();
    expect(refuse.allowed).toBe(false);
    await refuse.rendre();

    expect(await countOf(limiter, BUDGET)).toBeGreaterThanOrEqual(BUDGET.maxRequests);
  });

  it('LE RENDU EST BORNÉ : au-delà de l\'allocation, un geste sans effet paie comme tout geste', async () => {
    const budgets = [];
    for (let i = 0; i < ALLOWANCE.maxRequests + 2; i += 1) budgets.push(await spend());

    for (const budget of budgets) await budget.rendre();

    expect(await countOf(limiter, BUDGET)).toBe(2);
  });

  it('l\'allocation est DÉRIVÉE : deux fils de consentement dans la minute, deux gestes duplicables par fil', () => {
    /* La fenêtre de consentement vaut 30 s, donc au plus DEUX fils aboutissent
       dans la minute du seau ; un participant n'y émet que son consentement et
       son arrêt. 2 × 2 = 4, et le chiffre ne s'arrondit pas (#23402). */
    expect(ALLOWANCE.maxRequests).toBe(4);
    expect(ALLOWANCE.windowMs).toBe(BUDGET.windowMs);
    expect(ALLOWANCE.maxRequests).toBeLessThan(BUDGET.maxRequests);
  });
});
