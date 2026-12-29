import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useRef } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { patchPrototypes } from '@/test-support/prototype-patch';
import { installHapticsDriver, type HapticCue } from './haptics';
import { usePullToRefresh, type PullToRefresh } from './use-pull-to-refresh';

/**
 * `usePullToRefresh` (#6195) — happy-dom ne construit pas de vrai
 * `TouchEvent` exploitable ; ce témoin CAPTURE les écouteurs posés par le
 * hook (motif « AUCUN écouteur `scroll`… » de `use-out-of-view.test.tsx`) et
 * les appelle directement avec des charges synthétiques minimales.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

/** Le descripteur d'origine de `scrollTop`, capturé APRÈS l'enregistrement de
 *  happy-dom : `HTMLDivElement` n'existe pas avant lui (voir `mount`). */
let savedScrollTop: PropertyDescriptor | undefined;

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  savedScrollTop = Object.getOwnPropertyDescriptor(HTMLDivElement.prototype, 'scrollTop');
});

afterAll(async () => {
  await act(async () => {});
  /* Le descripteur d'origine est RENDU — voir le doc-comment de `mount`. */
  if (savedScrollTop === undefined) Reflect.deleteProperty(HTMLDivElement.prototype, 'scrollTop');
  else Object.defineProperty(HTMLDivElement.prototype, 'scrollTop', savedScrollTop);
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

type Handlers = {
  touchstart?: (e: unknown) => void;
  touchmove?: (e: unknown) => void;
  touchend?: (e: unknown) => void;
  touchcancel?: (e: unknown) => void;
};

let handlers: Handlers;
let removed: (keyof Handlers)[];
let rendreEcouteurs: () => void = () => undefined;

beforeEach(() => {
  handlers = {};
  removed = [];
  const originalAdd = Element.prototype.addEventListener;
  const originalRemove = Element.prototype.removeEventListener;
  rendreEcouteurs = patchPrototypes([
    [
      Element.prototype,
      'addEventListener',
      {
        value: function patchedAdd(this: Element, type: string, listener: unknown, options?: unknown) {
          if (type === 'touchstart' || type === 'touchmove' || type === 'touchend' || type === 'touchcancel') {
            (handlers as Record<string, unknown>)[type] = listener;
            return;
          }
          return (originalAdd as (...a: unknown[]) => void).call(this, type, listener, options);
        },
      },
    ],
    [
      Element.prototype,
      'removeEventListener',
      {
        value: function patchedRemove(this: Element, type: string, listener: unknown, options?: unknown) {
          if (type === 'touchstart' || type === 'touchmove' || type === 'touchend' || type === 'touchcancel') {
            removed.push(type as keyof Handlers);
            return;
          }
          return (originalRemove as (...a: unknown[]) => void).call(this, type, listener, options);
        },
      },
    ],
  ]);
});

afterEach(() => {
  rendreEcouteurs();
});

let container: HTMLDivElement;
let root: Root;
let captured!: PullToRefresh;
let scrollTopValue = 0;
let onRefreshImpl: () => Promise<void> = () => Promise.resolve();
let matchMediaReduced = false;

function Host({ threshold = 90 }: { readonly threshold?: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  captured = usePullToRefresh({ root: ref, onRefresh: () => onRefreshImpl(), threshold });
  return <div ref={ref} data-testid="root" />;
}

/**
 * `scrollTop` RENDU À SON ÉTAT, et c'est la correction d'une fuite mesurée
 * (#21658).
 *
 * `mount` redéfinissait `HTMLDivElement.prototype.scrollTop` — un accesseur
 * SANS mutateur, lisant une variable de module — et **rien ne le rendait**.
 * Après ce fichier, tout `<div>` du processus portait un `scrollTop` en lecture
 * seule : les modules étant en mode strict, une affectation `el.scrollTop = x`
 * y LÈVE au lieu d'être ignorée, ce qui casse le rendu des fichiers suivants.
 *
 * Mesuré en rejouant l'ordre du run de CI : **ce fichier, suivi des 232
 * derniers, rend 195 rouges** — soit l'essentiel des 200 que `Tests · web`
 * rendait sur `dev` sans qu'aucune mesure locale ne les reproduise. Les
 * victimes sont les familles `kit`, `admin` et `game`, dont les témoins
 * d'animation et de clic lisent un DOM qui n'a pas été rendu.
 *
 * Deux choses sont réparées, et aucune ne subsume l'autre : le descripteur
 * d'origine est RENDU dans `afterAll`, et la redéfinition porte désormais un
 * mutateur — pour qu'un code qui écrit `scrollTop` pendant ce fichier-ci ne
 * lève pas non plus.
 */
function mount(props: { readonly threshold?: number } = {}): HTMLDivElement {
  const c = document.createElement('div');
  document.body.appendChild(c);
  const r = createRoot(c);
  container = c;
  root = r;
  Object.defineProperty(HTMLDivElement.prototype, 'scrollTop', {
    configurable: true,
    get() {
      return scrollTopValue;
    },
    set(value: number) {
      scrollTopValue = value;
    },
  });
  act(() => {
    r.render(<Host {...props} />);
  });
  return c;
}

function touch(clientY: number) {
  return { touches: [{ clientY }], preventDefault: () => undefined };
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  scrollTopValue = 0;
  matchMediaReduced = false;
});

let originalMatchMedia: typeof window.matchMedia;

beforeEach(() => {
  originalMatchMedia = window.matchMedia;
  (window as unknown as { matchMedia: typeof window.matchMedia }).matchMedia = ((query: string) => ({
    matches: matchMediaReduced,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  window.matchMedia = originalMatchMedia;
});

describe('usePullToRefresh', () => {
  test('touchstart avec scrollTop > 0 ⇒ idle, offsetPx 0, preventDefault jamais appelé', () => {
    scrollTopValue = 10;
    mount();
    let preventDefaultCalled = false;
    act(() => {
      handlers.touchstart?.(touch(0));
    });
    act(() => {
      handlers.touchmove?.({ touches: [{ clientY: 45 }], preventDefault: () => (preventDefaultCalled = true) });
    });
    expect(captured.phase).toEqual({ kind: 'idle' });
    expect(captured.offsetPx).toBe(0);
    expect(preventDefaultCalled).toBe(false);
  });

  test('scrollTop === 0 + touchmove +45 (seuil 90) ⇒ pulling(0.5), offsetPx 45, preventDefault appelé', () => {
    mount({ threshold: 90 });
    act(() => {
      handlers.touchstart?.(touch(100));
    });
    let preventDefaultCalled = false;
    act(() => {
      handlers.touchmove?.({ touches: [{ clientY: 145 }], preventDefault: () => (preventDefaultCalled = true) });
    });
    expect(captured.phase).toEqual({ kind: 'pulling', progress: 0.5 });
    expect(captured.offsetPx).toBe(45);
    expect(preventDefaultCalled).toBe(true);
  });

  /**
   * LE DÉFILEMENT NATIF RESTE LIBRE (revue-correction #6195, défaut
   * BLOQUANT) — au sommet de la liste, un doigt qui remonte veut DÉFILER, pas
   * tirer. `preventDefault()` sur ce geste-là fige la Lentille : plus aucune
   * rangée n'est atteignable au doigt tant qu'on n'est pas déjà défilé, ce
   * qu'aucune capture de bureau ne montre (la souris ne produit pas de
   * `touchmove`).
   */
  test('scrollTop === 0 + touchmove VERS LE HAUT ⇒ aucun preventDefault, le défilement natif reste libre', () => {
    mount({ threshold: 90 });
    act(() => {
      handlers.touchstart?.(touch(300));
    });
    let preventDefaultCalled = false;
    act(() => {
      handlers.touchmove?.({ touches: [{ clientY: 250 }], preventDefault: () => (preventDefaultCalled = true) });
    });
    expect(preventDefaultCalled).toBe(false);
    expect(captured.phase).toEqual({ kind: 'idle' });
    expect(captured.offsetPx).toBe(0);
  });

  test('un tirer qui REVIENT sous son origine rend la main au défilement natif', () => {
    mount({ threshold: 90 });
    act(() => {
      handlers.touchstart?.(touch(300));
    });
    act(() => {
      handlers.touchmove?.(touch(340));
    });
    expect(captured.phase.kind).toBe('pulling');
    let preventDefaultCalled = false;
    act(() => {
      handlers.touchmove?.({ touches: [{ clientY: 290 }], preventDefault: () => (preventDefaultCalled = true) });
    });
    expect(preventDefaultCalled).toBe(false);
    expect(captured.phase).toEqual({ kind: 'idle' });
  });

  /** Un PREMIER échantillon à distance NULLE (glissement lent) ne doit ni voler
   * le défilement ni TUER le tirer : le suivant tranche. */
  test('touchmove à distance NULLE ne bloque rien et laisse le tirer vivre', () => {
    mount({ threshold: 90 });
    act(() => {
      handlers.touchstart?.(touch(300));
    });
    let preventDefaultCalled = false;
    act(() => {
      handlers.touchmove?.({ touches: [{ clientY: 300 }], preventDefault: () => (preventDefaultCalled = true) });
    });
    expect(preventDefaultCalled).toBe(false);
    expect(captured.phase).toEqual({ kind: 'idle' });
    act(() => {
      handlers.touchmove?.(touch(400));
    });
    expect(captured.phase).toEqual({ kind: 'armed' });
  });

  test('+90 ⇒ armed', () => {
    mount({ threshold: 90 });
    act(() => {
      handlers.touchstart?.(touch(0));
    });
    act(() => {
      handlers.touchmove?.(touch(90));
    });
    expect(captured.phase).toEqual({ kind: 'armed' });
  });

  test('touchend depuis armed ⇒ onRefresh appelé UNE fois, refreshing puis completing(ok) puis idle', async () => {
    let calls = 0;
    onRefreshImpl = () => {
      calls += 1;
      return Promise.resolve();
    };
    mount({ threshold: 90 });
    act(() => {
      handlers.touchstart?.(touch(0));
    });
    act(() => {
      handlers.touchmove?.(touch(90));
    });
    act(() => {
      handlers.touchend?.({});
    });
    expect(captured.phase.kind).toBe('refreshing');
    expect(calls).toBe(1);

    for (let i = 0; i < 10 && captured.phase.kind !== 'completing'; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(captured.phase).toEqual({ kind: 'completing', outcome: 'ok' });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    expect(captured.phase).toEqual({ kind: 'idle' });
  });

  test('onRefresh REJETTE ⇒ completing outcome:failed puis idle, jamais de throw', async () => {
    onRefreshImpl = () => Promise.reject(new Error('offline'));
    mount({ threshold: 90 });
    act(() => {
      handlers.touchstart?.(touch(0));
    });
    act(() => {
      handlers.touchmove?.(touch(90));
    });
    expect(() => {
      act(() => {
        handlers.touchend?.({});
      });
    }).not.toThrow();

    for (let i = 0; i < 10 && captured.phase.kind !== 'completing'; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(captured.phase).toEqual({ kind: 'completing', outcome: 'failed' });
  });

  test('touchend depuis pulling ⇒ idle, onRefresh jamais appelé', () => {
    let calls = 0;
    onRefreshImpl = () => {
      calls += 1;
      return Promise.resolve();
    };
    mount({ threshold: 90 });
    act(() => {
      handlers.touchstart?.(touch(0));
    });
    act(() => {
      handlers.touchmove?.(touch(30));
    });
    act(() => {
      handlers.touchend?.({});
    });
    expect(captured.phase).toEqual({ kind: 'idle' });
    expect(calls).toBe(0);
  });

  test('un second touchstart pendant refreshing est ignoré', () => {
    let calls = 0;
    onRefreshImpl = () => {
      calls += 1;
      return new Promise(() => {});
    };
    mount({ threshold: 90 });
    act(() => {
      handlers.touchstart?.(touch(0));
    });
    act(() => {
      handlers.touchmove?.(touch(90));
    });
    act(() => {
      handlers.touchend?.({});
    });
    expect(captured.phase.kind).toBe('refreshing');
    act(() => {
      handlers.touchstart?.(touch(0));
    });
    act(() => {
      handlers.touchmove?.(touch(200));
    });
    expect(captured.phase.kind).toBe('refreshing');
    expect(calls).toBe(1);
  });

  test('prefers-reduced-motion ⇒ offsetPx reste 0 à chaque phase, les phases vivent', () => {
    matchMediaReduced = true;
    mount({ threshold: 90 });
    act(() => {
      handlers.touchstart?.(touch(0));
    });
    act(() => {
      handlers.touchmove?.(touch(45));
    });
    expect(captured.phase).toEqual({ kind: 'pulling', progress: 0.5 });
    expect(captured.offsetPx).toBe(0);
    act(() => {
      handlers.touchmove?.(touch(90));
    });
    expect(captured.phase).toEqual({ kind: 'armed' });
    expect(captured.offsetPx).toBe(0);
  });

  test('démontage ⇒ les quatre écouteurs sont retirés', () => {
    mount();
    act(() => {
      root.unmount();
    });
    expect(new Set(removed)).toEqual(new Set(['touchstart', 'touchmove', 'touchend', 'touchcancel']));
  });

  test('sous StrictMode, un rafraîchissement différé passe par completing puis idle (#22338)', async () => {
    const gate: { release?: () => void } = {};
    onRefreshImpl = () =>
      new Promise<void>((resolve) => {
        gate.release = resolve;
      });
    const c = document.createElement('div');
    document.body.appendChild(c);
    const r = createRoot(c);
    container = c;
    root = r;
    Object.defineProperty(HTMLDivElement.prototype, 'scrollTop', {
      configurable: true,
      get() {
        return scrollTopValue;
      },
      set(value: number) {
        scrollTopValue = value;
      },
    });
    act(() => {
      r.render(
        <StrictMode>
          <Host threshold={90} />
        </StrictMode>,
      );
    });
    act(() => {
      handlers.touchstart?.(touch(0));
    });
    act(() => {
      handlers.touchmove?.(touch(90));
    });
    act(() => {
      handlers.touchend?.({});
    });
    expect(captured.phase.kind).toBe('refreshing');
    gate.release?.();
    for (let i = 0; i < 10 && captured.phase.kind !== 'completing'; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(captured.phase).toEqual({ kind: 'completing', outcome: 'ok' });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    expect(captured.phase).toEqual({ kind: 'idle' });
  });

  test('le seuil franchi vibre UNE fois, la réussite confirme, l’échec ne confirme rien (#21704)', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    onRefreshImpl = () => Promise.resolve();
    try {
      mount({ threshold: 90 });
      act(() => {
        handlers.touchstart?.(touch(0));
      });
      act(() => {
        handlers.touchmove?.(touch(45));
      });
      expect(cues).toEqual([]);
      act(() => {
        handlers.touchmove?.(touch(90));
      });
      act(() => {
        handlers.touchmove?.(touch(120));
      });
      expect(cues).toEqual(['medium']);
      act(() => {
        handlers.touchend?.({});
      });
      for (let i = 0; i < 10 && captured.phase.kind !== 'completing'; i += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
      expect(captured.phase.kind).toBe('completing');
      expect(cues).toEqual(['medium', 'success']);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 450));
      });
      onRefreshImpl = () => Promise.reject(new Error('offline'));
      act(() => {
        handlers.touchstart?.(touch(0));
      });
      act(() => {
        handlers.touchmove?.(touch(90));
      });
      act(() => {
        handlers.touchend?.({});
      });
      for (let i = 0; i < 10 && captured.phase.kind !== 'completing'; i += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
      expect(captured.phase).toEqual({ kind: 'completing', outcome: 'failed' });
      expect(cues).toEqual(['medium', 'success', 'medium']);
    } finally {
      installHapticsDriver(null);
      onRefreshImpl = () => Promise.resolve();
    }
  });
});

/**
 * #22338 — `onTouchEnd` distribue une promesse `.then/.catch/.finally` qui
 * pose `setPhase` et arme un minuteur dans `.finally`. Retirer les écouteurs
 * au démontage ne stoppe pas une promesse déjà partie : sans garde locale,
 * la résolution tardive programme un rendu et un minuteur sans propriétaire.
 */
describe('usePullToRefresh — rafraîchissement résolu après démontage (#22338)', () => {
  test('un rafraîchissement résolu après le démontage n’arme AUCUN minuteur et ne programme AUCUN rendu, même sans window', async () => {
    const gate: { release?: () => void } = {};
    onRefreshImpl = () =>
      new Promise<void>((resolve) => {
        gate.release = resolve;
      });
    mount({ threshold: 90 });
    act(() => {
      handlers.touchstart?.(touch(0));
    });
    act(() => {
      handlers.touchmove?.(touch(90));
    });
    act(() => {
      handlers.touchend?.({});
    });
    expect(captured.phase.kind).toBe('refreshing');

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

    act(() => {
      root.unmount();
    });
    const realWindow = globalThis.window;
    delete (globalThis as { window?: unknown }).window;
    try {
      gate.release?.();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      (globalThis as { window?: unknown }).window = realWindow;
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
    }
    expect(pending.size).toBe(0);
    expect(captured.phase.kind).toBe('refreshing');
  });
});
