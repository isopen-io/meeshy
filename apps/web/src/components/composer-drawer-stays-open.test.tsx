import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { Composer } from './composer';

/**
 * LE TIROIR DU (+) RESTE OUVERT PENDANT QU'ON CHOISIT (#21965, jumeau web d'iOS #22110) — un fichier choisi rejoint
 * la zone d'attachement et le tiroir reste là, sa tuile « Fichier » sous le doigt ; un fichier REFUSÉ aussi : la
 * tuile est la sortie (« choisir un autre fichier », #22103). Le (+) porte le nombre de pièces et le dit.
 */
describe('Composer — le tiroir du (+) reste ouvert (#21965)', () => {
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

  const mount = () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(<Composer onSend={() => {}} />);
    });
    return container;
  };

  const flush = async (condition?: () => boolean): Promise<void> => {
    const limite = Date.now() + 2000;
    for (;;) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
      });
      if (condition === undefined || condition() || Date.now() >= limite) return;
    }
  };

  const panelOf = (el: HTMLElement) => el.querySelector('[data-composer-panel]');

  const openDrawer = async (el: HTMLElement) => {
    act(() => {
      el.querySelector<HTMLButtonElement>('[aria-label="Ouvrir le menu des pièces jointes"]')!.click();
    });
    await flush(() => panelOf(el) !== null);
  };

  const pick = async (el: HTMLElement, file: File) => {
    const input = el.querySelector<HTMLInputElement>('[aria-label="Choisir un fichier"]')!;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    act(() => {
      Object.defineProperty(input, 'files', { value: transfer.files, configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
  };

  test('un fichier choisi rejoint la sélection, le tiroir reste ouvert et le (+) dit « 1 jointe »', async () => {
    const el = mount();
    await openDrawer(el);

    await pick(el, new File([new Uint8Array([1, 2, 3])], 'notes.pdf', { type: 'application/pdf' }));

    expect(el.querySelector('[aria-label="Supprimer notes.pdf"]')).not.toBeNull();
    expect(panelOf(el)).not.toBeNull();
    expect(el.querySelector('[aria-label="Fermer le menu des pièces jointes, 1 jointe"]')).not.toBeNull();
  });

  test('un fichier trop lourd est refusé, et la tuile « Fichier » reste sous le doigt pour en choisir un autre', async () => {
    const el = mount();
    await openDrawer(el);
    const huge = new File([new Uint8Array([1])], 'film.mov', { type: 'video/quicktime' });
    Object.defineProperty(huge, 'size', { value: 51 * 1024 * 1024, configurable: true });

    await pick(el, huge);

    expect(el.textContent).toContain('« film.mov » dépasse 50 Mo');
    expect(panelOf(el)).not.toBeNull();
    expect(el.querySelector('[aria-label="Choisir un fichier"]')).not.toBeNull();
  });
});
