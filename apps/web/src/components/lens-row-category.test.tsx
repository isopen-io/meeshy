import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Conversation } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { RowIntent } from '@/lib/view/row-actions';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { LensRow } from './lens-row';

const group = (categoryId?: string) =>
  ({
    id: 'c-lyon',
    type: 'group',
    title: 'Équipe Lyon',
    status: 'active',
    visibility: 'private',
    isActive: true,
    memberCount: 4,
    participants: [],
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    unreadCount: 0,
    userPreferences: categoryId === undefined ? [] : [{ categoryId }],
    currentUserRole: 'creator',
  }) as unknown as Conversation;

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/chats' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function mount(conversation: Conversation, magnified = true) {
  const intents: [string, RowIntent][] = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <ul>
        <LensRow
          conversation={conversation}
          languages={['fr']}
          viewerId="u-moi"
          flags={{ isPinned: false, isMuted: false, isArchived: false }}
          unreadCount={0}
          onRowAction={() => undefined}
          onRowIntent={(id, intent) => intents.push([id, intent])}
          categories={[
            { id: 'cat-a', name: 'Travail' },
            { id: 'cat-b', name: 'Famille' },
          ]}
          status={{ magnified, alpha: 1, scale: 1, breathing: 0 }}
        />
      </ul>,
    );
  });
  return { intents };
}

const pill = () => container.querySelector<HTMLButtonElement>('[data-lens-category]');
const entry = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find((b) => b.textContent === label);

describe('la rangée magnifiée porte sa catégorie, actionnable comme sur iOS (#21704)', () => {
  test('la pastille dit la section et remplace « Groupe »', () => {
    mount(group('cat-a'));
    expect(pill()?.textContent).toBe('Travail');
    expect(container.textContent).not.toContain('Groupe');
  });

  test('sans catégorie, la pastille invite à classer', () => {
    mount(group());
    expect(pill()?.textContent).toBe('Classer');
  });

  test('c’est un bouton hors du lien de la rangée, hors du parcours Tab', () => {
    mount(group('cat-a'));
    expect(pill()?.closest('a')).toBeNull();
    expect(pill()?.tabIndex).toBe(-1);
  });

  test('le lecteur d’écran entend la catégorie actuelle, puis l’action qu’elle ouvre', () => {
    mount(group('cat-a'));
    expect(pill()?.getAttribute('aria-label')).toBe('Travail, Déplacer vers…');
  });

  test('sans catégorie, le lecteur d’écran entend seulement « Classer »', () => {
    mount(group());
    expect(pill()?.getAttribute('aria-label')).toBe('Classer');
  });

  test('la cible agrandie de la pastille passe SOUS le lien de la rangée : toucher le nom ouvre la conversation', () => {
    mount(group('cat-a'));
    expect(pill()?.className.split(/\s+/)).not.toContain('z-10');
    expect(container.querySelector('[data-row-primary]')?.className.split(/\s+/)).toContain('relative');
  });

  test('l’appui ouvre le choix de catégorie, et y choisir une section la déplace', async () => {
    const { intents } = mount(group());
    await act(async () => {
      pill()?.click();
    });
    expect(entry('Travail')).toBeDefined();
    expect(entry('Famille')).toBeDefined();
    await act(async () => {
      entry('Famille')?.click();
    });
    expect(intents).toEqual([['c-lyon', { kind: 'moveTo', categoryId: 'cat-b' }]]);
  });
});

describe('hors magnification, la pastille n’existe pas (#21704)', () => {
  test('une rangée ordinaire ne porte aucune pastille de catégorie', () => {
    mount(group('cat-a'), false);
    expect(pill()).toBeNull();
  });
});
