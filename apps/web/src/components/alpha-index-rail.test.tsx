import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { AlphaLetter } from '@/lib/discover/alpha-index';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ALPHA_INDEX_RAIL_WIDTH, AlphaIndexRail } from './alpha-index-rail';

/**
 * **LE RAIL A…Z PUIS #** (#22495, C1–C5) — vingt-sept lettres, les vides en retrait mais touchables ; au clavier et
 * au lecteur d'écran, UN curseur qui passe d'une lettre pleine à la voisine et rend la lettre où aller.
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

function monter(filled: readonly AlphaLetter[], jumps: AlphaLetter[]): HTMLElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<AlphaIndexRail filled={filled} label="Index alphabétique" othersLabel="Autres" onJump={(letter) => jumps.push(letter)} />);
  });
  return container.querySelector<HTMLElement>('[role="slider"]') as HTMLElement;
}

const touche = (rail: HTMLElement, key: string): void => {
  act(() => {
    rail.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
};

describe('le rail A…Z puis # (C1–C5)', () => {
  test('vingt-sept lettres, cachées au lecteur ; les vides marquées, une cible de 44 de large', () => {
    monter(['B', 'K', '#'], []);
    const letters = [...container.querySelectorAll('[data-alpha-index-letter]')];
    expect(letters.map((el) => el.textContent).join('')).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ#');
    expect(letters.every((el) => el.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(letters.filter((el) => !el.hasAttribute('data-empty')).map((el) => el.textContent)).toEqual(['B', 'K', '#']);
    expect(container.querySelector<HTMLElement>('[data-alpha-index]')?.style.width).toBe(`${ALPHA_INDEX_RAIL_WIDTH}px`);
    expect(ALPHA_INDEX_RAIL_WIDTH).toBeGreaterThanOrEqual(44);
  });

  test('au lecteur, UN curseur nommé « Index alphabétique », qui dit sa lettre', () => {
    const rail = monter(['B', 'K'], []);
    expect(rail.getAttribute('aria-label')).toBe('Index alphabétique');
    expect(rail.getAttribute('aria-orientation')).toBe('vertical');
    expect(rail.getAttribute('tabindex')).toBe('0');
    expect(rail.getAttribute('aria-valuetext')).toBe('B');
  });

  test('l’incrément (flèche haut, ce que VoiceOver et TalkBack envoient sur un curseur vertical) mène à la lettre pleine suivante, le décrément à la précédente', () => {
    const jumps: AlphaLetter[] = [];
    const rail = monter(['B', 'K', '#'], jumps);
    touche(rail, 'ArrowUp');
    touche(rail, 'ArrowUp');
    touche(rail, 'ArrowUp');
    touche(rail, 'ArrowDown');
    expect(jumps).toEqual(['B', 'K', '#', 'K']);
    expect(rail.getAttribute('aria-valuetext')).toBe('K');
    touche(rail, 'ArrowRight');
    touche(rail, 'ArrowLeft');
    expect(jumps.slice(4)).toEqual(['#', 'K']);
  });

  test('la valeur dite et la valeur lue désignent la même lettre, même avant le premier geste', () => {
    const rail = monter(['B', 'K'], []);
    expect(rail.getAttribute('aria-valuetext')).toBe('B');
    expect(rail.getAttribute('aria-valuenow')).toBe('1');
    touche(rail, 'End');
    expect(rail.getAttribute('aria-valuenow')).toBe('10');
  });

  test('au glisser, l’hôte n’est rappelé que quand la lettre visée change ; un nouvel appui rappelle toujours', () => {
    const jumps: AlphaLetter[] = [];
    const rail = monter(['B', 'K'], jumps);
    const pointer = (type: string): void => {
      act(() => {
        rail.dispatchEvent(new PointerEvent(type, { bubbles: true, clientY: 4, pointerId: 1 }));
      });
    };
    pointer('pointerdown');
    pointer('pointermove');
    pointer('pointermove');
    pointer('pointerup');
    pointer('pointerdown');
    pointer('pointerup');
    expect(jumps).toEqual(['B', 'B']);
  });

  test('Début et Fin vont aux bords ; « # » se dit « Autres »', () => {
    const jumps: AlphaLetter[] = [];
    const rail = monter(['B', 'K', '#'], jumps);
    touche(rail, 'End');
    expect(rail.getAttribute('aria-valuetext')).toBe('Autres');
    touche(rail, 'Home');
    expect(jumps).toEqual(['#', 'B']);
  });

  test('une autre touche ne bouge rien', () => {
    const jumps: AlphaLetter[] = [];
    const rail = monter(['B', 'K'], jumps);
    touche(rail, 'a');
    expect(jumps).toEqual([]);
  });
});
