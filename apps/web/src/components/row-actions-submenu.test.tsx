import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { RowMenuMore, RowSubmenuChoice } from '@/lib/view/row-actions';

import { RowActions } from './row-actions';

/**
 * LE MENU D'UNE LIGNE PORTE LES SOUS-MENUS D'iOS (#10593) — « Favori › » et
 * « Déplacer vers… › » remplacent le panneau par leurs entrées, un « Retour »
 * en tête ; le clavier y entre et en sort ; une entrée choisie part vers
 * l'écran et referme le menu.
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

const MORE: RowMenuMore = { details: true, rename: true, organize: true, favorite: '🔥', block: null };

function mount(): { readonly actions: string[]; readonly choices: RowSubmenuChoice[] } {
  const actions: string[] = [];
  const choices: RowSubmenuChoice[] = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <ul>
        <li data-row>
          <RowActions
            flags={{ isPinned: false, isMuted: false, isArchived: false }}
            unread={false}
            magnified
            language="fr"
            more={MORE}
            categoryId="cat-b"
            categories={[
              { id: 'cat-a', name: 'Travail' },
              { id: 'cat-b', name: 'Proches' },
            ]}
            onAction={(id) => actions.push(id)}
            onChoice={(choice) => choices.push(choice)}
          />
        </li>
      </ul>,
    );
  });
  return { actions, choices };
}

/* Le menu OUVERT : celui qui SORT (`data-leaving`, le temps du fondu — #18327) n'en est plus un. */
const items = (): HTMLButtonElement[] => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"]:not([data-leaving]) button')];
const labels = (): string[] => items().map((b) => b.textContent ?? '');
const item = (label: string): HTMLButtonElement | undefined => items().find((b) => b.textContent === label);
const menuLabel = (): string | null => document.body.querySelector('[role="menu"]:not([data-leaving])')?.getAttribute('aria-label') ?? null;

function openMenu(): void {
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Actions de conversation"]');
  act(() => {
    button?.click();
  });
}

describe('RowActions — les sous-menus Favori et Déplacer vers…', () => {
  test('« Favori » s’annonce comme une porte de menu et ouvre ses huit emojis, le courant coché', () => {
    mount();
    openMenu();
    const trigger = item('Favori');
    expect(trigger?.getAttribute('aria-haspopup')).toBe('menu');
    act(() => {
      trigger?.click();
    });
    expect(menuLabel()).toBe('Favori');
    expect(labels()).toEqual(['Favori', '⭐️', '❤️', '🔥', '💎', '🎯', '✨', '🏆', '💡', 'Retirer le favori']);
    expect(item('🔥')?.getAttribute('aria-checked')).toBe('true');
    expect(item('💎')?.getAttribute('aria-checked')).toBe('false');
  });

  test('choisir un emoji le remet à l’écran et referme le menu', () => {
    const { choices } = mount();
    openMenu();
    act(() => {
      item('Favori')?.click();
    });
    act(() => {
      item('💎')?.click();
    });
    expect(choices).toEqual([{ kind: 'favorite', emoji: '💎' }]);
    expect(menuLabel()).toBeNull();
  });

  test('refermé depuis un sous-menu, le bouton de la ligne reprend son nom pendant que le menu sort', () => {
    mount();
    openMenu();
    act(() => {
      item('Favori')?.click();
    });
    act(() => {
      item('💎')?.click();
    });
    const button = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"][aria-expanded]');
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    expect(button?.getAttribute('aria-label')).toBe('Actions de conversation');
  });

  test('« Déplacer vers… » : les catégories puis « Mes conversations » ; retoucher la courante la vide', () => {
    const { choices } = mount();
    openMenu();
    act(() => {
      item('Déplacer vers…')?.click();
    });
    expect(labels()).toEqual(['Déplacer vers…', 'Travail', 'Proches', 'Mes conversations']);
    act(() => {
      item('Proches')?.click();
    });
    expect(choices).toEqual([{ kind: 'moveTo', categoryId: null }]);
  });

  test('le retour ramène le menu principal ; « Détails » et « Renommer » partent vers l’écran', () => {
    const { actions } = mount();
    openMenu();
    act(() => {
      item('Favori')?.click();
    });
    act(() => {
      items()[0]?.click();
    });
    expect(menuLabel()).toBe('Actions de conversation');
    expect(labels()).toContain('Déplacer vers…');
    act(() => {
      item('Détails')?.click();
    });
    openMenu();
    act(() => {
      item('Renommer')?.click();
    });
    expect(actions).toEqual(['details', 'rename']);
  });

  test('au clavier : Flèche droite entre dans le sous-menu, Flèche gauche en sort', () => {
    mount();
    openMenu();
    const menu = (): HTMLElement | null => document.body.querySelector('[role="menu"]:not([data-leaving])');
    const press = (key: string) =>
      act(() => {
        menu()?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    for (const _ of ['mute', 'read', 'details', 'rename', 'favorite']) press('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Favori');
    press('ArrowRight');
    expect(menuLabel()).toBe('Favori');
    press('ArrowLeft');
    expect(menuLabel()).toBe('Actions de conversation');
  });

  /**
   * ÉCHAP DANS UN SOUS-MENU RAMÈNE AU MENU, IL NE FERME PAS TOUT (#21834).
   *
   * `useRovingMenu` écoute `Escape` sur le DOCUMENT pour refermer la couche —
   * et le sous-menu est une couche DANS la couche. Le témoin du navigateur
   * (`check-row-menu-more.mjs`) voyait le panneau entier partir ; aucun
   * témoin de `bun test` ne posait la question, parce que la seule sortie
   * couverte était la FLÈCHE, qui n'a pas de jumeau au document.
   */
  test('au clavier : Échap dans un sous-menu ramène au menu sans le fermer', () => {
    mount();
    openMenu();
    const menu = (): HTMLElement | null => document.body.querySelector('[role="menu"]:not([data-leaving])');
    const press = (key: string) =>
      act(() => {
        menu()?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    for (const _ of ['mute', 'read', 'details', 'rename', 'favorite']) press('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Favori');
    press('ArrowRight');
    expect(menuLabel()).toBe('Favori');
    press('Escape');
    expect(menuLabel()).toBe('Actions de conversation');
  });

  test('au clavier : Échap dans « Plus d’options » ramène au menu sans le fermer', () => {
    mount();
    openMenu();
    const menu = (): HTMLElement | null => document.body.querySelector('[role="menu"]:not([data-leaving])');
    const press = (key: string) =>
      act(() => {
        menu()?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    for (let i = 0; i < 15 && document.activeElement?.textContent !== 'Plus d’options'; i += 1) press('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Plus d’options');
    press('ArrowRight');
    expect(menuLabel()).toBe('Plus d’options');
    press('Escape');
    expect(menuLabel()).toBe('Actions de conversation');
  });

  /** Et Échap dans le menu PRINCIPAL ferme bien, lui (la non-régression du jumeau). */
  test('au clavier : Échap dans le menu principal referme le panneau', () => {
    mount();
    openMenu();
    const menu = (): HTMLElement | null => document.body.querySelector('[role="menu"]:not([data-leaving])');
    expect(menuLabel()).toBe('Actions de conversation');
    act(() => {
      menu()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(menuLabel()).toBeNull();
  });

  /**
   * ET ÉCHAP DÉCIDE PAREIL QUAND LE FOCUS N'EST PAS DANS LE MENU (#21834).
   *
   * C'est la situation RÉELLE du navigateur, mesurée : l'échange du sous-menu
   * démonte le bouton focalisé, `activeElement` retombe sur `body`, et Échap
   * y arrive avant l'image qui repose le focus. Sa cible n'est alors PAS le
   * `[role="menu"]`, donc le seul écouteur qui le voit est celui du DOCUMENT —
   * qui refermait la couche entière, sous-menu ouvert ou pas.
   *
   * Le témoin dispatche donc sur `document.body`, jamais sur le menu : c'est
   * la seule façon d'interroger la loi du REPLI, et la flèche n'en a pas de
   * jumelle.
   */
  test('Échap reçu hors du menu, un sous-menu ouvert, ramène au menu sans fermer la couche', () => {
    mount();
    openMenu();
    act(() => {
      item('Favori')?.click();
    });
    expect(menuLabel()).toBe('Favori');
    act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(menuLabel()).toBe('Actions de conversation');
  });

  /** Le jumeau : hors du menu ET sans sous-menu, Échap referme bien la couche. */
  test('Échap reçu hors du menu, aucun sous-menu, referme la couche', () => {
    mount();
    openMenu();
    expect(menuLabel()).toBe('Actions de conversation');
    act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(menuLabel()).toBeNull();
  });
});
