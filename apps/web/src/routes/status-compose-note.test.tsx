import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMoodComposeCatalog } from '@/lib/i18n-mood-compose-catalog';
import StatusComposeScreen from '@/routes/status-compose';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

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

describe('Mon humeur — le champ « un mot » se dit une fois', () => {
  test('le libellé visible nomme le champ, sans le répéter en texte indicatif', async () => {
    const el = await mount();
    const field = el.querySelector<HTMLInputElement>('[data-mood-note]');
    expect(field?.closest('label')?.textContent).toContain('Un mot, si vous voulez');
    expect(field?.hasAttribute('placeholder')).toBe(false);
  });

  test('une humeur de la grille n’annonce pas une coupure que son style en ligne contredit', async () => {
    const el = await mount();
    const cell = el.querySelector<HTMLElement>('[data-mood-choice]');
    expect(cell?.className).not.toContain('motion-reduce:transition-none');
    expect(cell?.style.transition).toContain('var(--motion-morph-duration)');
  });
});
