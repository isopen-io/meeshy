/**
 * LES JOBS DU JEU (#9384, #9390) — la passe des ligues ne se chevauche pas et
 * survit à un échec ; le nocturne ne calcule qu'une fois par jour UTC, après 3 h,
 * et un des deux calculs qui échoue ne retient pas l'autre.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { GameLeagueJob } from '../../../jobs/game-league';
import { GAME_NIGHTLY_CLAIM_TTL_SECONDS, GameNightlyJob } from '../../../jobs/game-nightly';
import { RedisCacheStore } from '../../../services/CacheStore';

jest.mock('../../../utils/logger-enhanced', () => {
  const quiet = () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() });
  return { enhancedLogger: { ...quiet(), child: quiet } };
});

const report = { snapshots: 0, settled: 0, placed: 0, purged: 0 };

describe('GameLeagueJob', () => {
  it('lance runDue une fois par passage et rend son rapport', async () => {
    const runDue = jest.fn<() => Promise<typeof report>>().mockResolvedValue(report);
    const job = new GameLeagueJob({} as never, { runDue } as never, { expireOld: jest.fn<() => Promise<number>>().mockResolvedValue(0) } as never);
    expect(await job.runNow()).toEqual(report);
    expect(runDue).toHaveBeenCalledTimes(1);
  });

  it('clôt aussi les duos des semaines révolues, et son échec ne retient pas le passage', async () => {
    const runDue = jest.fn<() => Promise<typeof report>>().mockResolvedValue(report);
    const expireOld = jest.fn<() => Promise<number>>().mockRejectedValue(new Error('down'));
    const job = new GameLeagueJob({} as never, { runDue } as never, { expireOld } as never);
    expect(await job.runNow()).toEqual(report);
    expect(expireOld).toHaveBeenCalledTimes(1);
  });

  it('ne se chevauche pas : un passage en cours fait refuser le suivant', async () => {
    let release: (value: typeof report) => void = () => undefined;
    const runDue = jest.fn<() => Promise<typeof report>>().mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const job = new GameLeagueJob({} as never, { runDue } as never, { expireOld: jest.fn<() => Promise<number>>().mockResolvedValue(0) } as never);

    const first = job.runNow();
    expect(await job.runNow()).toBeNull();
    release(report);
    await first;
    expect(runDue).toHaveBeenCalledTimes(1);
  });

  it('un échec est avalé, et le passage suivant a lieu', async () => {
    const runDue = jest.fn<() => Promise<typeof report>>().mockRejectedValueOnce(new Error('down')).mockResolvedValue(report);
    const job = new GameLeagueJob({} as never, { runDue } as never, { expireOld: jest.fn<() => Promise<number>>().mockResolvedValue(0) } as never);
    expect(await job.runNow()).toBeNull();
    expect(await job.runNow()).toEqual(report);
  });

  it('start arme un intervalle, stop le coupe', () => {
    jest.useFakeTimers();
    try {
      const runDue = jest.fn<() => Promise<typeof report>>().mockResolvedValue(report);
      const job = new GameLeagueJob({} as never, { runDue } as never, { expireOld: jest.fn<() => Promise<number>>().mockResolvedValue(0) } as never);
      job.start();
      jest.advanceTimersByTime(15 * 60 * 1000);
      expect(runDue).toHaveBeenCalledTimes(1);
      job.stop();
      jest.advanceTimersByTime(60 * 60 * 1000);
      expect(runDue).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('GameNightlyJob', () => {
  const rarity = () => ({
    recomputeRarity: jest.fn<() => Promise<unknown>>().mockResolvedValue({ population: 0, keys: 0 }),
    recomputeMythic: jest.fn<() => Promise<unknown>>().mockResolvedValue([]),
  });

  const claims = () => {
    const taken = new Set<string>();
    return {
      setnx: async (key: string) => (taken.has(key) ? false : (taken.add(key), true)),
      del: async (key: string) => { taken.delete(key); },
    };
  };

  it('ne calcule pas avant 3 h UTC', async () => {
    const service = rarity();
    const job = new GameNightlyJob({} as never, service as never, claims());
    expect(await job.runIfDue(new Date('2026-10-06T02:59:00Z'))).toBe(false);
    expect(service.recomputeRarity).not.toHaveBeenCalled();
  });

  it('calcule une fois par jour UTC, puis de nouveau le lendemain', async () => {
    const service = rarity();
    const job = new GameNightlyJob({} as never, service as never, claims());

    expect(await job.runIfDue(new Date('2026-10-06T03:00:00Z'))).toBe(true);
    expect(await job.runIfDue(new Date('2026-10-06T15:00:00Z'))).toBe(false);
    expect(await job.runIfDue(new Date('2026-10-07T03:30:00Z'))).toBe(true);

    expect(service.recomputeRarity).toHaveBeenCalledTimes(2);
    expect(service.recomputeMythic).toHaveBeenCalledTimes(2);
  });

  it('un calcul qui échoue ne retient pas l’autre, et le jour n’est pas marqué fait (rattrapage au tour suivant)', async () => {
    const service = rarity();
    service.recomputeRarity.mockRejectedValueOnce(new Error('down'));
    const job = new GameNightlyJob({} as never, service as never, claims());

    expect(await job.runIfDue(new Date('2026-10-06T03:00:00Z'))).toBe(false);
    expect(service.recomputeMythic).toHaveBeenCalledTimes(1);

    expect(await job.runIfDue(new Date('2026-10-06T03:30:00Z'))).toBe(true);
  });

  it('règle une fois par nuit les saisons laissées sans récompense ; leur échec ne fait pas refaire les deux balayages (#26477)', async () => {
    const service = rarity();
    const settleForgotten = jest.fn<(now?: Date) => Promise<number>>().mockRejectedValue(new Error('down'));
    const job = new GameNightlyJob({} as never, service as never, claims(), { settleForgotten });

    expect(await job.runIfDue(new Date('2026-10-06T03:00:00Z'))).toBe(true);
    expect(await job.runIfDue(new Date('2026-10-06T03:30:00Z'))).toBe(false);

    expect(settleForgotten).toHaveBeenCalledTimes(1);
  });
});

describe('GameNightlyJob — une fois par jour pour TOUTE la passerelle (#9691)', () => {
  const rarity = () => ({
    recomputeRarity: jest.fn<() => Promise<unknown>>().mockResolvedValue({ population: 0, keys: 0 }),
    recomputeMythic: jest.fn<() => Promise<unknown>>().mockResolvedValue([]),
  });

  const withStore = async (body: (store: RedisCacheStore) => Promise<void>) => {
    const store = new RedisCacheStore('');
    try {
      await body(store);
    } finally {
      await store.close();
    }
  };

  it('un redémarrage le même jour après 3 h ne refait pas le calcul', async () => {
    await withStore(async (store) => {
      const service = rarity();
      const before = new GameNightlyJob({} as never, service as never, store);
      expect(await before.runIfDue(new Date('2026-10-06T03:00:00Z'))).toBe(true);

      const afterRestart = new GameNightlyJob({} as never, service as never, store);
      expect(await afterRestart.runIfDue(new Date('2026-10-06T14:30:00Z'))).toBe(false);

      expect(service.recomputeRarity).toHaveBeenCalledTimes(1);
      expect(service.recomputeMythic).toHaveBeenCalledTimes(1);
    });
  });

  it('deux instances au même passage ne font qu’un calcul', async () => {
    await withStore(async (store) => {
      const service = rarity();
      const a = new GameNightlyJob({} as never, service as never, store);
      const b = new GameNightlyJob({} as never, service as never, store);
      const now = new Date('2026-10-06T03:00:00Z');

      const ran = await Promise.all([a.runIfDue(now), b.runIfDue(now)]);

      expect(ran.filter(Boolean)).toHaveLength(1);
      expect(service.recomputeRarity).toHaveBeenCalledTimes(1);
      expect(service.recomputeMythic).toHaveBeenCalledTimes(1);
    });
  });

  it('un calcul qui échoue rend le jour : une autre instance le refait au passage suivant', async () => {
    await withStore(async (store) => {
      const failing = rarity();
      failing.recomputeMythic.mockRejectedValueOnce(new Error('down'));
      const a = new GameNightlyJob({} as never, failing as never, store);
      expect(await a.runIfDue(new Date('2026-10-06T03:00:00Z'))).toBe(false);

      const other = rarity();
      const b = new GameNightlyJob({} as never, other as never, store);
      expect(await b.runIfDue(new Date('2026-10-06T03:30:00Z'))).toBe(true);
      expect(other.recomputeRarity).toHaveBeenCalledTimes(1);
    });
  });

  it('le lendemain se calcule de nouveau, même sur un magasin qui garde la veille', async () => {
    await withStore(async (store) => {
      const service = rarity();
      const job = new GameNightlyJob({} as never, service as never, store);
      expect(await job.runIfDue(new Date('2026-10-06T03:00:00Z'))).toBe(true);

      const nextDay = new GameNightlyJob({} as never, service as never, store);
      expect(await nextDay.runIfDue(new Date('2026-10-07T03:00:00Z'))).toBe(true);
      expect(service.recomputeRarity).toHaveBeenCalledTimes(2);
    });
  });

  it('un magasin qui JETTE ne retient pas le calcul : le jour se tient alors par processus', async () => {
    const service = rarity();
    const broken = {
      setnx: jest.fn<() => Promise<boolean>>().mockRejectedValue(new Error('redis down')),
      del: jest.fn<() => Promise<void>>().mockRejectedValue(new Error('redis down')),
    };
    const job = new GameNightlyJob({} as never, service as never, broken);

    expect(await job.runIfDue(new Date('2026-10-06T03:00:00Z'))).toBe(true);
    expect(await job.runIfDue(new Date('2026-10-06T03:30:00Z'))).toBe(false);
    expect(service.recomputeRarity).toHaveBeenCalledTimes(1);
  });

  it('la réservation du jour porte une durée de vie bornée', async () => {
    const service = rarity();
    const setnx = jest.fn<(key: string, value: string, ttl?: number) => Promise<boolean>>().mockResolvedValue(true);
    const job = new GameNightlyJob({} as never, service as never, { setnx, del: jest.fn<() => Promise<void>>().mockResolvedValue() });

    await job.runIfDue(new Date('2026-10-06T03:00:00Z'));

    expect(setnx).toHaveBeenCalledTimes(1);
    const [key, , ttl] = setnx.mock.calls[0];
    expect(key).toBe('game:nightly:2026-10-06');
    expect(ttl).toBe(GAME_NIGHTLY_CLAIM_TTL_SECONDS);
    expect(GAME_NIGHTLY_CLAIM_TTL_SECONDS).toBeGreaterThan(24 * 60 * 60);
    expect(GAME_NIGHTLY_CLAIM_TTL_SECONDS).toBeLessThanOrEqual(48 * 60 * 60);
  });
});
