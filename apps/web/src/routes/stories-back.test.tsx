import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StoriesHeader } from './stories-parts';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const view = () => window as Window & { readonly happyDOM?: { readonly setURL: (url: string) => void } };
const stubNavigation = (canGoBack: boolean) => Object.defineProperty(window, 'navigation', { value: { canGoBack }, configurable: true });
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => {
  mounter.unmountAll();
  Reflect.deleteProperty(window, 'navigation');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const backSpy = () => {
  const calls: number[] = [];
  const original = window.history.back.bind(window.history);
  window.history.back = () => {
    calls.push(1);
  };
  return { calls, restore: () => (window.history.back = original) };
};

async function tapBack() {
  view().happyDOM?.setURL('http://localhost/stories/mine');
  const host = await mounter.mount(<StoriesHeader language="fr" title="Mes stories" />);
  const before = window.history.length;
  await mounter.click(host.querySelector<HTMLElement>('header a'));
  return { pushed: window.history.length - before };
}

describe('le chevron de « Mes stories » et de « Toutes les stories »', () => {
  test('ouvert depuis /stories, il y revient en reculant l’historique', async () => {
    stubNavigation(true);
    const spy = backSpy();
    const { pushed } = await tapBack();
    spy.restore();
    expect(spy.calls).toHaveLength(1);
    expect(pushed).toBe(0);
    expect(window.location.pathname).toBe('/stories/mine');
  });

  test('sans entrée de Meeshy derrière lui, il remplace l’adresse par la liste sans rien empiler', async () => {
    stubNavigation(false);
    const spy = backSpy();
    const { pushed } = await tapBack();
    spy.restore();
    expect(spy.calls).toHaveLength(0);
    expect(pushed).toBe(0);
    expect(window.location.pathname).toBe('/chats');
  });
});
