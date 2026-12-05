import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadRowMenuCatalog } from '@/lib/i18n-row-menu-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { RowMenuMore, RowSubmenuChoice } from '@/lib/view/row-actions';

import { RowActions } from './row-actions';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadRowMenuCatalog('fr');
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

const MORE: RowMenuMore = { details: true, rename: true, organize: true, favorite: '🔥', block: 'block' };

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
            canDelete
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

const menu = (): HTMLElement | null => document.body.querySelector('[role="menu"]:not([data-leaving])');
const press = (key: string) =>
  act(() => {
    menu()?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });

describe('RowActions — le menu se range en sections comme iOS (#21704)', () => {
  test('la tête, Détails, l’organisation, « Plus d’options » puis le départ', () => {
    mount();
    openMenu();
    expect(labels()).toEqual(['Épingler', 'Silence', 'Non lu', 'Détails', 'Renommer', 'Favori', 'Déplacer vers…', 'Plus d’options', 'Supprimer']);
  });

  test('la tête tient sur une rangée de trois tuiles', () => {
    mount();
    openMenu();
    const tiles = menu()?.querySelector('[data-row-menu-tiles]');
    expect([...(tiles?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual(['Épingler', 'Silence', 'Non lu']);
  });

  test('un trait sépare l’organisation, les options et le départ', () => {
    mount();
    openMenu();
    expect(menu()?.querySelectorAll('[role="separator"]').length).toBe(3);
  });

  test('Archiver et Bloquer s’atteignent par « Plus d’options »', () => {
    const { actions } = mount();
    openMenu();
    expect(labels()).not.toContain('Archiver');
    const trigger = item('Plus d’options');
    expect(trigger?.getAttribute('aria-haspopup')).toBe('menu');
    act(() => {
      trigger?.click();
    });
    expect(menuLabel()).toBe('Plus d’options');
    expect(labels().slice(1)).toEqual(['Archiver', 'Bloquer']);
    act(() => {
      item('Archiver')?.click();
    });
    expect(actions).toEqual(['archive']);
  });

  test('au clavier : Flèche droite entre dans « Plus d’options », Échap ou Flèche gauche en sort sans fermer', () => {
    mount();
    openMenu();
    for (const _ of ['mute', 'read', 'details', 'rename', 'favorite', 'moveTo', 'more']) press('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Plus d’options');
    press('ArrowRight');
    expect(menuLabel()).toBe('Plus d’options');
    press('Escape');
    expect(menuLabel()).toBe('Actions de conversation');
    press('ArrowRight');
    expect(menuLabel()).toBe('Plus d’options');
    press('ArrowLeft');
    expect(menuLabel()).toBe('Actions de conversation');
  });
});
