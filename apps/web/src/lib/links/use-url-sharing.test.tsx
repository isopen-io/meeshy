import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useUrlSharing, type UrlSharing } from './use-url-sharing';

/**
 * #22338 — `copy()` distribue une fermeture qui, après `await` du presse-papiers,
 * pose `setCopiedId` et arme un minuteur. Le nettoyage de démontage n'annule
 * que le minuteur déjà armé : une copie résolue trop tard réarme un minuteur
 * sans propriétaire et programme un rendu sur un écran parti. Patron #22298 :
 * promesse différée, démontage, résolution tardive, minuteur espionné et
 * `delete globalThis.window` pour la condition de la CI.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;
let previousClipboard: PropertyDescriptor | undefined;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  if (previousClipboard === undefined) Reflect.deleteProperty(navigator, 'clipboard');
  else Object.defineProperty(navigator, 'clipboard', previousClipboard);
});

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function stubClipboard(writeText: () => Promise<void>): void {
  previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
}

type TimerRegistry = {
  readonly pending: Map<number, () => void>;
  readonly restore: () => void;
};

function armTimerRegistry(): TimerRegistry {
  const pending = new Map<number, () => void>();
  let nextId = 0;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = ((cb: () => void) => {
    nextId += 1;
    pending.set(nextId, cb);
    return nextId;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((id?: number) => {
    if (id !== undefined) pending.delete(id);
  }) as unknown as typeof clearTimeout;
  return {
    pending,
    restore: () => {
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
    },
  };
}

function mountSharing(strict: boolean): { readonly current: () => UrlSharing } {
  let latest: UrlSharing | null = null;
  function Probe() {
    latest = useUrlSharing('fr');
    return null;
  }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(strict ? <StrictMode>{<Probe />}</StrictMode> : <Probe />);
  });
  return {
    current: () => {
      if (latest === null) throw new Error('sonde non montée');
      return latest;
    },
  };
}

const flushMicrotasks = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

describe('useUrlSharing — copie tardive après démontage (#22338)', () => {
  test('sous StrictMode, une copie réussie pose copiedId', async () => {
    stubClipboard(async () => undefined);
    const probe = mountSharing(true);
    act(() => {
      probe.current().copy('lien-1', 'https://meeshy.example/lien-1');
    });
    await flushMicrotasks();
    expect(probe.current().copiedId).toBe('lien-1');
  });

  test('une copie résolue après le démontage n’arme AUCUN minuteur', async () => {
    const gate = deferred<void>();
    stubClipboard(() => gate.promise);
    const probe = mountSharing(false);
    act(() => {
      probe.current().copy('lien-1', 'https://meeshy.example/lien-1');
    });
    const registry = armTimerRegistry();
    try {
      act(() => {
        root.unmount();
      });
      gate.resolve(undefined);
      await flushMicrotasks();
      expect(registry.pending.size).toBe(0);
    } finally {
      registry.restore();
    }
  });

  test('une copie résolue après le démontage ne programme AUCUN rendu, même sans window (trace de la CI)', async () => {
    const gate = deferred<void>();
    stubClipboard(() => gate.promise);
    const probe = mountSharing(false);
    act(() => {
      probe.current().copy('lien-1', 'https://meeshy.example/lien-1');
    });
    act(() => {
      root.unmount();
    });
    const realWindow = globalThis.window;
    delete (globalThis as { window?: unknown }).window;
    try {
      gate.resolve(undefined);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      (globalThis as { window?: unknown }).window = realWindow;
    }
    /* Le rendu capturé avant le démontage n'a jamais été réécrit. */
    expect(probe.current().copiedId).toBeNull();
  });
});
