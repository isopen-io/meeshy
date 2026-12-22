import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMoodComposeCatalog } from '@/lib/i18n-mood-compose-catalog';
import StatusComposeScreen, { MOOD_CHOICES, MoodRefusal } from '@/routes/status-compose';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

/**
 * **L'EN-TÊTE DE LA COMPOSITION D'HUMEUR** (#25763) — celui d'iOS
 * (`ComposerMoodSurface.swift:428-452`) : la croix, la question « Comment tu
 * te sens ? », et « Publier » à côté de ce qu'il publie, jamais en bas.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadMoodComposeCatalog('fr');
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
  appQueryClient.clear();
});

async function mount(): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <StatusComposeScreen />
      </QueryClientProvider>,
    );
  });
  return container;
}

function required<T extends Element>(el: ParentNode, selector: string): T {
  const found = el.querySelector<T>(selector);
  if (found === null) throw new Error(`absent : ${selector}`);
  return found;
}

describe('l’en-tête pose la question et porte Publier', () => {
  test('le titre est la question « Comment tu te sens ? », plus « Mon humeur »', async () => {
    const el = await mount();
    const header = required<HTMLElement>(el, 'header');
    expect(required<HTMLElement>(header, 'h1').textContent).toBe('Comment tu te sens ?');
    expect(el.textContent).not.toContain('Mon humeur');
  });

  test('l’ordre de l’en-tête est celui d’iOS : la croix, la question, Publier', async () => {
    const el = await mount();
    const header = required<HTMLElement>(el, 'header');
    const close = required<HTMLElement>(header, 'a[aria-label="Fermer"]');
    const title = required<HTMLElement>(header, 'h1');
    const publish = required<HTMLElement>(header, '[data-mood-publish]');
    expect(close.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(title.compareDocumentPosition(publish) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(publish.textContent).toBe('Publier');
  });

  test('Publier n’existe qu’une fois, dans l’en-tête', async () => {
    const el = await mount();
    expect(el.querySelectorAll('[data-mood-publish]').length).toBe(1);
  });

  test('Publier est éteint tant que rien n’est choisi, et s’allume au choix', async () => {
    const el = await mount();
    const publish = required<HTMLElement>(el, '[data-mood-publish]');
    expect(publish.getAttribute('aria-disabled')).toBe('true');
    act(() => required<HTMLElement>(el, `[data-mood-choice="${MOOD_CHOICES[0] ?? ''}"]`).click());
    expect(required<HTMLElement>(el, '[data-mood-publish]').getAttribute('aria-disabled')).toBeNull();
  });

  test('Publier éteint ne publie rien', async () => {
    const el = await mount();
    act(() => required<HTMLElement>(el, '[data-mood-publish]').click());
    expect(document.body.querySelector('dialog')).toBeNull();
  });

  test('Publier est une cible de 44 points', async () => {
    const el = await mount();
    expect(required<HTMLElement>(el, '[data-mood-publish]').style.minHeight).toBe('44px');
  });
});

describe('le refus se dit dans le ton d’erreur', () => {
  test('le refus lit le jeton sémantique déclaré --color-error, jamais un jeton inventé', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<MoodRefusal language="fr" />));
    const refusal = required<HTMLElement>(container, '[data-mood-error]');
    expect(refusal.getAttribute('role')).toBe('alert');
    expect(refusal.style.color).toBe('var(--color-error)');
    expect(refusal.textContent).toBe("Votre humeur n'a pas pu être publiée.");
  });
});
