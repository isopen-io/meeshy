import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { composerKeyboard, createScrollerGestureSubscriber } from '@/lib/view/use-thread-chrome';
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

  /** LE FIL DÉFILE SOUS LE TIROIR (#26167) — il tient la place du clavier, il suit sa règle. */
  const scrollUnder = (el: HTMLElement, velocity: number) => {
    el.className = 'thread-composer-chrome';
    const scroller = Object.assign(new EventTarget(), { scrollTop: 5_000 }) as unknown as HTMLElement;
    const folds: boolean[] = [];
    const unsubscribe = createScrollerGestureSubscriber(
      { current: scroller },
      { keyboard: composerKeyboard({ current: document.body }) },
    )((held) => folds.push(held));
    const finger = (type: string, at: number) => {
      const point = [{ clientY: 200 + (velocity * at) / 1_000 }];
      const event = new Event(type);
      Object.defineProperties(event, { timeStamp: { value: at }, touches: { value: type === 'touchend' ? [] : point }, changedTouches: { value: point } });
      scroller.dispatchEvent(event);
    };
    act(() => {
      finger('touchstart', 0);
      for (let at = 16; at <= 96; at += 16) {
        finger('touchmove', at);
        scroller.scrollTop = 5_000 - (velocity * at) / 1_000;
        scroller.dispatchEvent(new Event('scroll'));
      }
      finger('touchend', 96);
    });
    unsubscribe();
    return folds;
  };

  for (const { name, velocity } of [
    { name: 'lent', velocity: 300 },
    { name: 'normal', velocity: 1_200 },
    { name: 'fort vers les récents', velocity: -4_000 },
  ]) {
    test(`un défilement ${name} laisse le tiroir ouvert et la barre dépliée (#26167)`, async () => {
      const el = mount();
      await openDrawer(el);
      expect(scrollUnder(el, velocity)).toEqual([]);
      expect(panelOf(el)).not.toBeNull();
    });
  }

  test('un lancé fort vers les anciens ferme le tiroir, comme le clavier (#26167)', async () => {
    const el = mount();
    await openDrawer(el);
    expect(scrollUnder(el, 4_000)).toEqual([]);
    expect(panelOf(el)).toBeNull();
    expect(el.querySelector('[aria-label="Ouvrir le menu des pièces jointes"]')).not.toBeNull();
  });
});
