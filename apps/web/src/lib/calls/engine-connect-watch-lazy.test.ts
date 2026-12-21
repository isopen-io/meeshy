import { describe, expect, test } from 'bun:test';

import { lazyConnectWatch } from './engine-defaults';
import { createEngineConnectWatch, type EngineConnectWatchDeps } from './engine-connect-watch';

/**
 * LE GUET DE « CONNEXION… » EST UN CHUNK À PART (#24459, `budgets.json` › `call_connect_watch`) :
 * le moteur d'appel n'a plus de marge sous son plafond. Chargé dès que le moteur se construit ;
 * un armement demandé avant lui attend et passe à son arrivée, un arrêt l'annule, et un chunk
 * absent ne fige rien — l'armement suivant retente.
 */

const context = () => {
  const repeats: Array<{ readonly fn: () => void; stopped: boolean }> = [];
  const ctx: EngineConnectWatchDeps = {
    now: () => 0,
    repeat: (fn) => repeats.push({ fn, stopped: false }) - 1,
    stopRepeat: (handle) => {
      const entry = repeats[handle as number];
      if (entry !== undefined) entry.stopped = true;
    },
    read: () => null,
    answered: () => false,
    resuming: () => false,
    restartIce: () => undefined,
    fail: () => undefined,
  };
  const running = (): number => repeats.filter((entry) => !entry.stopped).length;
  return { ctx, running };
};

const heldLoad = () => {
  const pending: Array<{ readonly resolve: () => void; readonly reject: () => void }> = [];
  let calls = 0;
  const load = () => {
    calls += 1;
    return new Promise<{ readonly createEngineConnectWatch: typeof createEngineConnectWatch }>((resolve, reject) =>
      pending.push({ resolve: () => resolve({ createEngineConnectWatch }), reject: () => reject(new Error('chunk absent')) }),
    );
  };
  return { load, pending, calls: () => calls };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('lazyConnectWatch — le guet chargé à la demande (#24459)', () => {
  test('le chunk se charge dès la construction, sans armer le guet', async () => {
    const { ctx, running } = context();
    const { load, pending, calls } = heldLoad();
    lazyConnectWatch(ctx, load);
    expect(calls()).toBe(1);
    pending[0]?.resolve();
    await settle();
    expect(running()).toBe(0);
  });

  test('un armement demandé avant le chunk passe à son arrivée', async () => {
    const { ctx, running } = context();
    const { load, pending } = heldLoad();
    const watch = lazyConnectWatch(ctx, load);
    watch.start();
    expect(running()).toBe(0);
    pending[0]?.resolve();
    await settle();
    expect(running()).toBe(1);
    watch.stop();
    expect(running()).toBe(0);
  });

  test('un arrêt avant le chunk annule l\'armement qui attendait', async () => {
    const { ctx, running } = context();
    const { load, pending } = heldLoad();
    const watch = lazyConnectWatch(ctx, load);
    watch.start();
    watch.stop();
    pending[0]?.resolve();
    await settle();
    expect(running()).toBe(0);
  });

  test('un chunk absent ne fige rien : l\'armement suivant retente le chargement', async () => {
    const { ctx, running } = context();
    const { load, pending, calls } = heldLoad();
    const watch = lazyConnectWatch(ctx, load);
    pending[0]?.reject();
    await settle();
    watch.start();
    expect(calls()).toBe(2);
    pending[1]?.resolve();
    await settle();
    expect(running()).toBe(1);
  });
});
