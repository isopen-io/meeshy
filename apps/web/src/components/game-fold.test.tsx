import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubReducedMotion } from '@/test-support/match-media';
import { stubPrototype } from '@/test-support/prototype-patch';

import { GameFold, useOneOpen } from './game-fold';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();
const scrolled: Element[] = [];
const restores: Array<() => void> = [];

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression/regles' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  unmountAll();
  scrolled.length = 0;
  restores.splice(0).forEach((restore) => restore());
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

function Folds() {
  const folds = useOneOpen('a');
  return (
    <>
      {['a', 'b'].map((id) => (
        <GameFold key={id} id={id} open={folds.isOpen(id)} onToggle={() => folds.toggle(id)} title={`Rangée ${id}`}>
          <p>{id}</p>
        </GameFold>
      ))}
    </>
  );
}

describe('une rangée du carnet se déplie comme sur iOS (#25400)', () => {
  test('le bouton répond au toucher et porte un chevron, pas « + » ni « − »', async () => {
    const host = await mount(<Folds />);
    const button = host.querySelector<HTMLButtonElement>('[data-game-fold="b"] button');
    expect(button?.className).toContain('game-press');
    expect(button?.querySelector('[data-game-fold-chevron] svg')).not.toBeNull();
    expect(button?.textContent).not.toMatch(/[+−]/);
  });

  test('le chevron tourne quand la rangée s’ouvre', async () => {
    const host = await mount(<Folds />);
    expect(host.querySelector('[data-game-fold="a"] [data-game-fold-chevron]')?.getAttribute('data-open')).toBe('true');
    expect(host.querySelector('[data-game-fold="b"] [data-game-fold-chevron]')?.getAttribute('data-open')).toBe('false');
  });

  test('ouvrir une rangée garde son en-tête sous le doigt, et son panneau entre en glissant', async () => {
    restores.push(stubPrototype(Element.prototype, 'scrollIntoView', function scrollIntoView(this: Element) {
      scrolled.push(this);
    }));
    const host = await mount(<Folds />);
    const button = host.querySelector<HTMLButtonElement>('[data-game-fold="b"] button');
    await click(button);
    expect(scrolled).toEqual([button as Element]);
    expect(host.querySelector('#b-panel')?.hasAttribute('data-game-rise')).toBe(true);
    expect(host.querySelector('#a-panel')?.hasAttribute('hidden')).toBe(true);
  });

  test('au premier rendu, rien ne défile', async () => {
    restores.push(stubPrototype(Element.prototype, 'scrollIntoView', function scrollIntoView(this: Element) {
      scrolled.push(this);
    }));
    await mount(<Folds />);
    expect(scrolled).toEqual([]);
  });
});

describe('une rangée refermée fond avant de se cacher (#18328)', () => {
  const press = async (host: HTMLElement, id: string) => click(host.querySelector<HTMLButtonElement>(`[data-game-fold="${id}"] button`));
  const panelOf = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`#${id}-panel`);

  test('refermée par son bouton : montée le temps du fondu, puis cachée', async () => {
    const host = await mount(<Folds />);
    await press(host, 'a');
    expect(panelOf(host, 'a')?.hidden).toBe(false);
    expect(panelOf(host, 'a')?.hasAttribute('data-leaving')).toBe(true);
    expect(host.querySelector('[data-game-fold="a"] button')?.getAttribute('aria-expanded')).toBe('false');
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 30)));
    expect(panelOf(host, 'a')?.hidden).toBe(true);
  });

  test('fermée parce qu’une autre s’ouvre, elle cède sa place aussitôt', async () => {
    const host = await mount(<Folds />);
    await press(host, 'b');
    expect(panelOf(host, 'a')?.hidden).toBe(true);
    expect(panelOf(host, 'b')?.hidden).toBe(false);
  });

  test('sous réduction des animations, la fermeture est immédiate', async () => {
    restores.push(stubReducedMotion(true));
    const host = await mount(<Folds />);
    await press(host, 'a');
    expect(panelOf(host, 'a')?.hidden).toBe(true);
  });
});
