import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { PINNED_BAND_HEIGHT, PINNED_BAND_INSET_VAR } from '@/lib/lens/pinned-rail';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { usePinnedBandInset } from './use-pinned-band-inset';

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

type Mounted = { readonly root: Root; readonly container: HTMLDivElement };

const mounted: Mounted[] = [];

function Screen({ pinned }: { readonly pinned: boolean }) {
  usePinnedBandInset(pinned);
  return <div data-screen />;
}

function mount(pinned: boolean): Mounted {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => {
    root.render(<Screen pinned={pinned} />);
  });
  const entry = { root, container };
  mounted.push(entry);
  return entry;
}

function published(): string {
  return document.documentElement.style.getPropertyValue(PINNED_BAND_INSET_VAR);
}

afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => {
      root.unmount();
    });
    container.remove();
  }
});

describe('usePinnedBandInset — la hauteur de la bande est publiée à la racine du document (#24573)', () => {
  test('bande révélée : la racine porte la hauteur de la loi, que l’écran ET la couche des disques lisent', () => {
    mount(true);

    expect(published()).toBe(`${PINNED_BAND_HEIGHT}px`);
  });

  test('au repos : la racine porte zéro, jamais une valeur héritée d’un écran précédent', () => {
    mount(false);

    expect(published()).toBe('0px');
  });

  test('la révélation puis le retour suivent le booléen de l’écran', () => {
    const { root } = mount(false);

    act(() => {
      root.render(<Screen pinned />);
    });
    expect(published()).toBe(`${PINNED_BAND_HEIGHT}px`);

    act(() => {
      root.render(<Screen pinned={false} />);
    });
    expect(published()).toBe('0px');
  });

  test('l’écran démonté ne laisse rien derrière lui : un écran sans rail retrouve son couloir', () => {
    const { root } = mount(true);

    act(() => {
      root.unmount();
    });

    expect(published()).toBe('');
  });
});
