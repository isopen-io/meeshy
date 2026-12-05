import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useEffacingControl } from './use-effacing-control';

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

const DELAY = 40;

function Harness({ active, delay = DELAY }: { readonly active: boolean; readonly delay?: number }) {
  const { effaced, reveal } = useEffacingControl(active, delay);
  return <button type="button" data-effaced={String(effaced)} onClick={reveal} />;
}

const render = (active: boolean, delay: number = DELAY): void => {
  act(() => {
    root.render(<Harness active={active} delay={delay} />);
  });
};

const mount = (active: boolean, delay: number = DELAY): HTMLButtonElement => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  render(active, delay);
  return container.querySelector('button')!;
};

const wait = async (ms: number): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};

describe('useEffacingControl — un contrôle qui s’efface pendant la lecture (#9577)', () => {
  test('au repos, il reste affiché, aussi longtemps qu’on attende', async () => {
    const button = mount(false);
    await wait(DELAY * 2);
    expect(button.getAttribute('data-effaced')).toBe('false');
  });

  test('la lecture partie, il est encore là, puis s’efface au bout du délai', async () => {
    const button = mount(true);
    expect(button.getAttribute('data-effaced')).toBe('false');
    await wait(DELAY * 2);
    expect(button.getAttribute('data-effaced')).toBe('true');
  });

  test('un toucher le ramène et réarme le délai', async () => {
    const button = mount(true);
    await wait(DELAY * 2);
    act(() => button.click());
    expect(button.getAttribute('data-effaced')).toBe('false');
    await wait(DELAY * 2);
    expect(button.getAttribute('data-effaced')).toBe('true');
  });

  /**
   * LE SEUL TÉMOIN DE CE FICHIER QUI A UNE FENÊTRE À DEUX BORDS, et c'est pour
   * cela qu'il a son propre délai, GÉNÉREUX (#21798).
   *
   * Les cinq autres n'attendent qu'un effacement DÉJÀ dû (`DELAY * 2`) : un
   * dépassement d'horloge ne peut que les aider. Celui-ci affirme le
   * contraire — « pas encore effacé » —, donc il n'est vrai que tant qu'on
   * observe AVANT `clic + delai`. Avec l'ancien `DELAY = 40` et une seconde
   * attente de `DELAY * 0.6`, la marge était de **16 ms** : mesuré sur l'arbre
   * de ce lot, vert 8 fois sur 8 isolé et ROUGE 2 fois sur 5 sous charge CPU,
   * sans qu'une ligne du sujet ait changé. Une suite de 2 945 fichiers n'offre
   * pas 16 ms de garantie, et le rouge tombait sur le lot qui passait là.
   *
   * 400 ms de délai contre 40 ms d'attente après le clic : la marge est de
   * **360 ms**, et le témoin ne coûte que 0,3 s de plus. Les autres gardent
   * `DELAY = 40`, donc la suite ne ralentit pas.
   */
  test('un toucher avant l’échéance repousse l’effacement', async () => {
    const DELAI_GENEREUX = 400;
    const button = mount(true, DELAI_GENEREUX);
    await wait(DELAI_GENEREUX * 0.6);
    act(() => button.click());
    await wait(40);
    expect(button.getAttribute('data-effaced')).toBe('false');
  });

  test('la pause le ramène et le garde affiché', async () => {
    const button = mount(true);
    await wait(DELAY * 2);
    render(false);
    expect(button.getAttribute('data-effaced')).toBe('false');
    await wait(DELAY * 2);
    expect(button.getAttribute('data-effaced')).toBe('false');
  });

  test('la lecture qui reprend réarme le délai depuis zéro', async () => {
    const button = mount(true);
    await wait(DELAY * 2);
    render(false);
    render(true);
    expect(button.getAttribute('data-effaced')).toBe('false');
    await wait(DELAY * 2);
    expect(button.getAttribute('data-effaced')).toBe('true');
  });
});
