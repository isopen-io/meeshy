import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadGlobalSearchCatalog } from '@/lib/i18n-global-search-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { LoadMore, SearchStatus } from './global-search-results';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadGlobalSearchCatalog('fr');
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const pressable = (button: HTMLButtonElement | null) => {
  expect(button?.className).toContain('btn-press');
  expect(button?.className).toContain('focus-visible:outline-2');
  expect(button?.style.outlineColor).toBe('var(--color-ios-brand)');
};

describe('les boutons de la recherche générale répondent au toucher et au clavier, comme la cloche', () => {
  test('« Réessayer » se presse et montre son focus', async () => {
    const host = await mounter.mount(<SearchStatus language="fr" state="error" isEmpty emptyKey="people.empty" onRetry={noop} />);
    pressable(host.querySelector<HTMLButtonElement>('[data-search-state="error"] button'));
  });

  test('« Charger plus » se presse et montre son focus', async () => {
    const host = await mounter.mount(<LoadMore language="fr" busy={false} onMore={noop} />);
    pressable(host.querySelector<HTMLButtonElement>('[data-search-more]'));
  });
});
