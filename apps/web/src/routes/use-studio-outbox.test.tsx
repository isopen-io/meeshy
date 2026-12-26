import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createPublicationKeyring } from '@/lib/stories/publication-mutation-key';
import { emptyStudioDraft } from '@/lib/stories/studio';
import type { StudioOutbox, StudioOutboxRecord } from '@/lib/stories/studio-outbox';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useStudioOutbox, type StudioOutboxSession } from './use-studio-outbox';

/**
 * #22338 — `write()` distribue une fermeture `.then(setDurable)` sur
 * `store.save` ; l'effet de lecture est gardé, pas `write`. Une sauvegarde
 * résolue après le démontage pose `durable` sur un écran parti. Le cas monté
 * sous StrictMode prouve qu'un refus de l'appareil éteint bien `durable`.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

function deferredSave(): { readonly promise: Promise<boolean>; readonly resolve: (value: boolean) => void; readonly state: { calls: number } } {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((res) => {
    resolve = res;
  });
  return { promise, resolve, state: { calls: 0 } };
}

function storeWith(save: ReturnType<typeof deferredSave>): StudioOutbox {
  return {
    load: async () => null,
    save: async (_viewerId: string, _record: StudioOutboxRecord) => {
      /* Compté avant l'attente : le témoin sait que l'écriture est partie. */
      save.state.calls += 1;
      return save.promise;
    },
    clear: async () => true,
  };
}

function mountOutbox(store: StudioOutbox, strict: boolean): { readonly current: () => StudioOutboxSession } {
  let latest: StudioOutboxSession | null = null;
  function Probe() {
    latest = useStudioOutbox({
      outbox: store,
      viewerId: 'v-1',
      draft: emptyStudioDraft('fr'),
      setDraft: () => undefined,
      language: 'fr',
      blobs: { current: new Set<string>() },
      purged: { current: false },
      keyring: createPublicationKeyring(() => 'key-1'),
      onResume: () => undefined,
    });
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

async function flushUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 20 && !predicate(); attempt += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('useStudioOutbox — sauvegarde résolue après démontage (#22338)', () => {
  test('sous StrictMode, un refus de l’appareil éteint durable', async () => {
    const save = deferredSave();
    const probe = mountOutbox(storeWith(save), true);
    await flushUntil(() => save.state.calls > 0 || probe.current().durable === false);
    save.resolve(false);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(probe.current().durable).toBe(false);
  });

  test('un refus résolu après le démontage ne programme AUCUN rendu, même sans window', async () => {
    const save = deferredSave();
    const probe = mountOutbox(storeWith(save), false);
    await flushUntil(() => save.state.calls > 0);
    /* L'écriture est partie (l'effet de lecture a chargé) ; la porte reste
       fermée jusqu'au geste du témoin. */
    expect(probe.current().durable).toBe(true);
    act(() => {
      root.unmount();
    });
    const realWindow = globalThis.window;
    delete (globalThis as { window?: unknown }).window;
    try {
      save.resolve(false);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      (globalThis as { window?: unknown }).window = realWindow;
    }
    expect(probe.current().durable).toBe(true);
  });
});
