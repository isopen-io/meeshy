import { describe, expect, test } from 'bun:test';

import { CALL_RING_TIMEOUT_MS } from '@meeshy/shared/types/call-rules';

import { createIncomingWake } from './call-incoming-wake';

const harness = (options: { readonly loads: ReadonlyArray<'fail' | 'ok'>; readonly mayRing?: () => boolean }) => {
  let clock = 0;
  const timers: Array<{ at: number; run: () => void }> = [];
  const log = { loads: 0, failed: 0, recovered: 0, retry: null as (() => void) | null };
  const wake = createIncomingWake({
    load: () => {
      const verdict = options.loads[Math.min(log.loads, options.loads.length - 1)];
      log.loads += 1;
      return verdict === 'ok' ? Promise.resolve() : Promise.reject(new Error('chunk'));
    },
    mayRing: options.mayRing ?? (() => true),
    fail: (retry) => {
      log.failed += 1;
      log.retry = retry;
    },
    recovered: () => (log.recovered += 1),
    now: () => clock,
    later: (run, ms) => void timers.push({ at: clock + ms, run }),
  });
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };
  const advance = async (ms: number) => {
    const target = clock + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (next === undefined || next.at > target) break;
      timers.shift();
      clock = next.at;
      next.run();
      await settle();
    }
    clock = target;
  };
  return { wake, log, settle, advance };
};

describe('un appel entrant dont le moteur ne vient pas', () => {
  test('import en échec puis réussite : le moteur vient sans second événement', async () => {
    const { wake, log, settle, advance } = harness({ loads: ['fail', 'ok'] });
    wake();
    await settle();
    expect(log.loads).toBe(1);
    await advance(1_000);
    expect(log.loads).toBe(2);
    expect(log.recovered).toBe(1);
    expect(log.failed).toBe(0);
  });

  test('échec durable : l’échec est dit UNE fois, dans la sonnerie, et se rejoue', async () => {
    const { wake, log, settle, advance } = harness({ loads: ['fail'] });
    wake();
    await settle();
    await advance(CALL_RING_TIMEOUT_MS + 10_000);
    expect(log.failed).toBe(1);
    expect(log.loads).toBeGreaterThan(2);
    const attempts = log.loads;
    wake();
    await settle();
    await advance(CALL_RING_TIMEOUT_MS + 10_000);
    expect(log.loads).toBeGreaterThan(attempts);
    expect(log.failed).toBe(1);
  });

  test('plusieurs événements pendant la retente ne la multiplient pas', async () => {
    const { wake, log, settle } = harness({ loads: ['fail'] });
    wake();
    wake();
    wake();
    await settle();
    expect(log.loads).toBe(1);
  });

  test('appel fini entre-temps : plus rien n’est retenté ni dit', async () => {
    let ringing = true;
    const { wake, log, settle, advance } = harness({ loads: ['fail'], mayRing: () => ringing });
    wake();
    await settle();
    ringing = false;
    await advance(CALL_RING_TIMEOUT_MS);
    expect(log.loads).toBe(1);
    expect(log.failed).toBe(0);
  });

  test('« Réessayer » relance la retente et un moteur venu efface l’échec', async () => {
    const { wake, log, settle, advance } = harness({ loads: ['fail'] });
    wake();
    await settle();
    await advance(CALL_RING_TIMEOUT_MS + 10_000);
    expect(log.failed).toBe(1);
    const before = log.loads;
    log.retry?.();
    await settle();
    expect(log.loads).toBe(before + 1);
  });
});
