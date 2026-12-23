import { afterEach, describe, expect, test } from 'bun:test';

import { CALL_RING_TIMEOUT_MS } from '@meeshy/shared/types/call-rules';

import { createIncomingWake } from './call-incoming-wake';
import { bindCallTransport, listenCallEvents, pendingCallMayRing, resetCallTransportForTests, setCallEngineWake } from './call-transport';

afterEach(() => resetCallTransportForTests());

type Verdict = 'fail' | 'ok';

const harness = (options: { readonly loads: ReadonlyArray<Verdict>; readonly mayRing?: () => boolean; readonly onLoaded?: () => void }) => {
  const clock = { now: 0 };
  const timers: Array<{ at: number; run: () => void }> = [];
  const onlineListeners = new Set<() => void>();
  const log = { loads: 0, failed: 0, recovered: 0, expired: 0, retry: null as (() => void) | null };
  const wake = createIncomingWake({
    load: () => {
      const verdict = options.loads[Math.min(log.loads, options.loads.length - 1)];
      log.loads += 1;
      if (verdict === 'fail') return Promise.reject(new Error('chunk'));
      options.onLoaded?.();
      return Promise.resolve();
    },
    mayRing: options.mayRing ?? (() => true),
    fail: (retry) => {
      log.failed += 1;
      log.retry = retry;
    },
    recovered: () => (log.recovered += 1),
    expire: () => (log.expired += 1),
    now: () => clock.now,
    later: (run, ms) => void timers.push({ at: clock.now + ms, run }),
    online: (run) => {
      onlineListeners.add(run);
      return () => onlineListeners.delete(run);
    },
  });
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };
  const advance = async (ms: number) => {
    const target = clock.now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (next === undefined || next.at > target) break;
      timers.shift();
      clock.now = next.at;
      next.run();
      await settle();
    }
    clock.now = target;
  };
  const goOnline = async () => {
    for (const run of [...onlineListeners]) run();
    await settle();
  };
  return { wake, log, settle, advance, goOnline, onlineListeners };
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

  test('échec durable : retenté à 1 s puis 3 s, dit aussitôt PENDANT la sonnerie, et la retente continue', async () => {
    const { wake, log, settle, advance } = harness({ loads: ['fail'] });
    wake();
    await settle();
    await advance(1_000);
    expect(log.loads).toBe(2);
    expect(log.failed).toBe(0);
    await advance(3_000);
    expect(log.loads).toBe(3);
    expect(log.failed).toBe(1);
    await advance(CALL_RING_TIMEOUT_MS);
    expect(log.loads).toBeGreaterThan(4);
    expect(log.failed).toBe(1);
  });

  test('la sonnerie passée : la retente s’arrête et les appels en file ne sonneront plus en retard', async () => {
    const { wake, log, settle, advance, onlineListeners } = harness({ loads: ['fail'] });
    wake();
    await settle();
    await advance(CALL_RING_TIMEOUT_MS + 10_000);
    const attempts = log.loads;
    expect(log.expired).toBe(1);
    expect(onlineListeners.size).toBe(0);
    await advance(60_000);
    expect(log.loads).toBe(attempts);
  });

  test('le retour en ligne retente aussitôt, sans attendre le délai', async () => {
    const { wake, log, settle, advance, goOnline } = harness({ loads: ['fail', 'fail', 'fail', 'ok'] });
    wake();
    await settle();
    await advance(4_000);
    expect(log.loads).toBe(3);
    await goOnline();
    expect(log.loads).toBe(4);
    expect(log.recovered).toBe(1);
  });

  test('plusieurs événements pendant la retente ne la multiplient pas', async () => {
    const { wake, log, settle, advance } = harness({ loads: ['fail'] });
    wake();
    wake();
    wake();
    await settle();
    expect(log.loads).toBe(1);
    wake();
    await advance(999);
    expect(log.loads).toBe(1);
  });

  test('appel fini entre-temps : plus rien n’est retenté ni dit', async () => {
    const ringing = { now: true };
    const { wake, log, settle, advance, onlineListeners } = harness({ loads: ['fail'], mayRing: () => ringing.now });
    wake();
    await settle();
    ringing.now = false;
    await advance(CALL_RING_TIMEOUT_MS);
    expect(log.loads).toBe(1);
    expect(log.failed).toBe(0);
    expect(onlineListeners.size).toBe(0);
  });

  test('« Réessayer » pendant la retente part aussitôt, et un moteur venu efface l’échec', async () => {
    const { wake, log, settle, advance } = harness({ loads: ['fail', 'fail', 'fail', 'ok'] });
    wake();
    await settle();
    await advance(4_000);
    expect(log.failed).toBe(1);
    log.retry?.();
    await settle();
    expect(log.loads).toBe(4);
    expect(log.recovered).toBe(1);
  });

  test('un nouvel appel après une sonnerie perdue se dit de nouveau', async () => {
    const { wake, log, settle, advance } = harness({ loads: ['fail'] });
    wake();
    await settle();
    await advance(CALL_RING_TIMEOUT_MS + 10_000);
    expect(log.failed).toBe(1);
    wake();
    await settle();
    await advance(4_000);
    expect(log.failed).toBe(2);
  });
});

describe('le port d’appel et sa retente', () => {
  test('chargeur qui rejette une fois puis rend le moteur : l’appel en file sonne sans second événement', async () => {
    const seen: string[] = [];
    const { wake, settle, advance } = harness({
      loads: ['fail', 'ok'],
      mayRing: pendingCallMayRing,
      onLoaded: () => void listenCallEvents((event) => seen.push(event), () => undefined),
    });
    setCallEngineWake(wake);
    const binding = bindCallTransport({ connected: () => true, emit: () => undefined, request: async () => null });
    binding.dispatch('call:initiated', { callId: 'a' });
    await settle();
    expect(seen).toEqual([]);
    await advance(1_000);
    expect(seen).toEqual(['call:initiated']);
  });
});
