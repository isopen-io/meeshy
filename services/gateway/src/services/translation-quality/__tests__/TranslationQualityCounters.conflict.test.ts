/**
 * @jest-environment node
 *
 * Tous les lecteurs d'une paire écrivent la MÊME ligne du jour : MongoDB annule celle des deux écritures qui se
 * croisent (P2034). Une annulation n'a rien écrit, elle se rejoue ; les autres pannes se journalisent sans insister.
 */
import { describe, expect, it, jest } from '@jest/globals';
import { TranslationQualityCounters } from '../TranslationQualityCounters';

const REPORT = { signal: 'shown', sourceLanguage: 'en', targetLanguage: 'fr', engine: 'meeshy', kind: 'message' } as const;

const counting = (...failures: readonly string[]) => {
  const upsert = jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({});
  failures.forEach((code) => upsert.mockRejectedValueOnce(Object.assign(new Error(code), { code })));
  const onError = jest.fn();
  const counters = new TranslationQualityCounters({ translationPairDay: { upsert } } as never, onError);
  return { upsert, onError, report: () => counters.reported(REPORT as never) };
};

describe('les compteurs de qualité sous écritures croisées', () => {
  it('une écriture annulée par un conflit se rejoue et compte', async () => {
    const h = counting('P2034', 'P2034');
    await h.report();

    expect(h.upsert).toHaveBeenCalledTimes(3);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it('une base en panne se dit une fois, sans insister', async () => {
    const h = counting('P1001');
    await h.report();

    expect(h.upsert).toHaveBeenCalledTimes(1);
    expect(h.onError).toHaveBeenCalledTimes(1);
  });
});
