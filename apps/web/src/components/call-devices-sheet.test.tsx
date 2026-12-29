import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallDevicesSheet } from './call-devices-sheet';

/**
 * LE RETOUR ANDROID REFERME LA FEUILLE DES PÉRIPHÉRIQUES (#8466) — c'est dans
 * la coque qu'elle sert le plus (écouteur, haut-parleur, Bluetooth), et c'est
 * là que le retour matériel est un `popstate`. Sans `useBackDismiss`, la
 * feuille restait ouverte pendant que le retour faisait reculer la page sous
 * l'écran d'appel ; Échap la fermait sur le web.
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

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

const mount = () => {
  let closed = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<CallDevicesSheet onClose={() => (closed += 1)} />);
  });
  return { closed: () => closed };
};

/** La sortie de la coque partagée (`CALL_SHEET_EXIT_MS` = 180 ms) : on attend un peu plus, jamais moins. */
const afterExit = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
};

describe('CallDevicesSheet — le retour matériel', () => {
  test('popstate ⇒ la feuille part en mouvement, puis onClose une fois', async () => {
    const { closed } = mount();
    expect(container.querySelector('[data-call-devices][data-call-sheet] [role="dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-call-sheet-panel]')).not.toBeNull();
    expect(container.querySelector('[data-call-sheet-scrim]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(container.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(container.querySelector('[data-call-sheet-panel]')?.hasAttribute('inert')).toBe(false);
    expect(closed()).toBe(0);
    await afterExit();
    expect(closed()).toBe(1);
  });

  test('ouverte ⇒ pose une entrée d’historique que le retour consomme', () => {
    mount();
    expect(typeof (window.history.state as { backDismiss?: unknown } | null)?.backDismiss).toBe('string');
  });

  test('Échap part en mouvement, puis onClose une fois', async () => {
    const { closed } = mount();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(container.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(closed()).toBe(0);
    await afterExit();
    expect(closed()).toBe(1);
  });

  test('le voile part par le même chemin', async () => {
    const { closed } = mount();
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-call-sheet-scrim]')?.click();
    });
    expect(container.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(closed()).toBe(0);
    await afterExit();
    expect(closed()).toBe(1);
  });

  test('le bouton de fermeture part par le même chemin', async () => {
    const { closed } = mount();
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-call-devices-close]')?.click();
    });
    expect(container.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(closed()).toBe(0);
    await afterExit();
    expect(closed()).toBe(1);
  });
});
