import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CALL_SHEET_EXIT_MS, CallSheet, useCallSheetExit } from './call-sheet';

/**
 * LA COQUE UNIQUE DES FEUILLES DE L'APPEL (#17572) — Sortie, Refus et
 * Ajouter partagent `CallSheet` : un voile, un panneau, une sortie de
 * `CALL_SHEET_EXIT_MS` pendant laquelle le panneau reste touchable (loi
 * 17.11). Avant, chacune réécrivait la coque et deux disparaissaient d'un
 * coup ; ce témoin échoue tant que la coque n'est pas partagée.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (root !== null) {
    act(() => {
      root?.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
});

const freshHost = (): HTMLDivElement => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  return container;
};

const wait = async (ms: number): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};

const afterExit = (): Promise<void> => wait(CALL_SHEET_EXIT_MS + 20);

const classes = (element: Element | null): readonly string[] => element?.className.split(' ') ?? [];

/** La feuille câblée par le hook, comme les trois feuilles réelles le seront. */
function Probe({ onClose }: { readonly onClose: () => void }) {
  const { leaving, close } = useCallSheetExit(onClose);
  return (
    <CallSheet leaving={leaving} close={close} scrimLabel="Fermer" ariaLabel="Feuille de probe">
      <p>corps</p>
    </CallSheet>
  );
}

describe('CallSheet — une seule coque', () => {
  test('la durée de sortie partagée est 180 ms, celle de `call-motion.css`', () => {
    expect(CALL_SHEET_EXIT_MS).toBe(180);
  });

  test('racine, voile et panneau portent les marques et les classes communes', () => {
    const host = freshHost();
    const panelRef = { current: null as HTMLDivElement | null };
    act(() => {
      root?.render(
        <CallSheet
          leaving={false}
          close={() => undefined}
          scrimLabel="Fermer"
          panelClassName="gap-4 overflow-y-auto p-4"
          panelRef={panelRef}
          ariaLabelledBy="probe-title"
          rootData={{ 'data-call-probe': '' }}
          panelData={{ 'data-call-probe-panel': '' }}
        >
          <h2 id="probe-title">Titre de probe</h2>
          <p>corps</p>
        </CallSheet>,
      );
    });
    const shell = host.querySelector('[data-call-probe]');
    expect(shell?.hasAttribute('data-call-sheet')).toBe(true);
    expect(shell?.hasAttribute('data-leaving')).toBe(false);
    for (const token of ['fixed', 'inset-0', 'z-[220]', 'flex', 'items-end', 'justify-center', 'sm:items-center']) expect(classes(shell)).toContain(token);

    const scrim = host.querySelector<HTMLElement>('[data-call-sheet-scrim]');
    expect(scrim?.tagName).toBe('BUTTON');
    expect(scrim?.getAttribute('aria-label')).toBe('Fermer');
    expect(scrim?.tabIndex).toBe(-1);
    expect(scrim?.style.background).toBe('var(--color-scrim)');
    for (const token of ['absolute', 'inset-0']) expect(classes(scrim)).toContain(token);

    const panel = host.querySelector<HTMLElement>('[data-call-sheet-panel]');
    expect(panel?.hasAttribute('data-call-probe-panel')).toBe(true);
    expect(panelRef.current).toBe(panel);
    expect(panel?.getAttribute('role')).toBe('dialog');
    expect(panel?.getAttribute('aria-modal')).toBe('true');
    expect(panel?.getAttribute('aria-labelledby')).toBe('probe-title');
    expect(panel?.style.background).toBe('var(--ios-indigo-950)');
    expect(panel?.style.color).toBe('var(--color-on-media)');
    for (const token of ['relative', 'flex', 'max-h-[85vh]', 'w-full', 'max-w-md', 'flex-col', 'rounded-t-card', 'pb-safe', 'sm:rounded-card', 'gap-4', 'overflow-y-auto', 'p-4']) expect(classes(panel)).toContain(token);
    expect(panel?.textContent).toContain('corps');
  });

  test('sans `ariaLabelledBy`, le panneau se nomme par `aria-label`', () => {
    const host = freshHost();
    act(() => {
      root?.render(
        <CallSheet leaving={false} close={() => undefined} scrimLabel="Fermer" ariaLabel="Feuille nommée">
          <p>corps</p>
        </CallSheet>,
      );
    });
    const panel = host.querySelector('[data-call-sheet-panel]');
    expect(panel?.getAttribute('aria-label')).toBe('Feuille nommée');
    expect(panel?.getAttribute('aria-labelledby')).toBeNull();
  });

  test('le voile appelle `close` au toucher', () => {
    const host = freshHost();
    let closes = 0;
    act(() => {
      root?.render(
        <CallSheet leaving={false} close={() => (closes += 1)} scrimLabel="Fermer" ariaLabel="Feuille de probe">
          <p>corps</p>
        </CallSheet>,
      );
    });
    act(() => host.querySelector<HTMLButtonElement>('[data-call-sheet-scrim]')?.click());
    expect(closes).toBe(1);
  });

  test('en partant, la racine porte `data-leaving` et le panneau reste touchable', () => {
    const host = freshHost();
    act(() => {
      root?.render(
        <CallSheet leaving={true} close={() => undefined} scrimLabel="Fermer" ariaLabel="Feuille de probe">
          <p>corps</p>
        </CallSheet>,
      );
    });
    const panel = host.querySelector<HTMLElement>('[data-call-sheet-panel]');
    const scrim = host.querySelector<HTMLElement>('[data-call-sheet-scrim]');
    expect(host.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(panel?.hasAttribute('inert')).toBe(false);
    expect(scrim?.hasAttribute('inert')).toBe(false);
    expect(panel?.style.pointerEvents).not.toBe('none');
    expect(scrim?.style.pointerEvents).not.toBe('none');
  });
});

describe('useCallSheetExit — la sortie retardée, unique', () => {
  test('au montage, la feuille n’est pas en partant', () => {
    const host = freshHost();
    act(() => {
      root?.render(<Probe onClose={() => undefined} />);
    });
    expect(host.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(false);
  });

  test('close pose `data-leaving`, onClose absent avant 180 ms, appelé une fois après', async () => {
    const host = freshHost();
    let closed = 0;
    act(() => {
      root?.render(<Probe onClose={() => (closed += 1)} />);
    });
    act(() => host.querySelector<HTMLButtonElement>('[data-call-sheet-scrim]')?.click());
    expect(host.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(closed).toBe(0);
    await wait(100);
    expect(closed).toBe(0);
    await wait(120);
    expect(closed).toBe(1);
  });

  test('un second appel pendant la sortie est ignoré', async () => {
    const host = freshHost();
    let closed = 0;
    act(() => {
      root?.render(<Probe onClose={() => (closed += 1)} />);
    });
    act(() => host.querySelector<HTMLButtonElement>('[data-call-sheet-scrim]')?.click());
    act(() => host.querySelector<HTMLButtonElement>('[data-call-sheet-scrim]')?.click());
    expect(host.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(closed).toBe(0);
    await afterExit();
    expect(closed).toBe(1);
  });

  test('démontée pendant la sortie, la feuille n’appelle jamais onClose', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const localRoot = createRoot(host);
    let closed = 0;
    act(() => {
      localRoot.render(<Probe onClose={() => (closed += 1)} />);
    });
    act(() => host.querySelector<HTMLButtonElement>('[data-call-sheet-scrim]')?.click());
    expect(host.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    act(() => {
      localRoot.unmount();
    });
    host.remove();
    await wait(CALL_SHEET_EXIT_MS + 40);
    expect(closed).toBe(0);
  });

  test('close est stable d’un rendu à l’autre', () => {
    const seen: Array<() => void> = [];
    function StableProbe({ onClose }: { readonly onClose: () => void }) {
      const { close } = useCallSheetExit(onClose);
      seen.push(close);
      return (
        <CallSheet leaving={false} close={close} scrimLabel="Fermer" ariaLabel="Feuille de probe">
          <p>corps</p>
        </CallSheet>
      );
    }
    freshHost();
    act(() => {
      root?.render(<StableProbe onClose={() => undefined} />);
    });
    act(() => {
      root?.render(<StableProbe onClose={() => undefined} />);
    });
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every((close) => close === seen[0])).toBe(true);
  });

  test('le panneau rendu par le hook ne porte pas `inert` en partant', async () => {
    const host = freshHost();
    act(() => {
      root?.render(<Probe onClose={() => undefined} />);
    });
    act(() => host.querySelector<HTMLButtonElement>('[data-call-sheet-scrim]')?.click());
    const panel = host.querySelector('[data-call-sheet-panel]');
    expect(host.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(panel?.hasAttribute('inert')).toBe(false);
    await afterExit();
  });
});
