import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StudioShell } from './story-compose-shell';

/**
 * LE ✕ DU STUDIO (#18335) — il REFERME, il n'avance pas. Depuis l'app, il
 * recule l'historique : l'auteur revient exactement où il était. À l'arrivée
 * directe (lien profond, rechargement), rien de Meeshy n'est derrière lui :
 * il REMPLACE l'adresse par la destination d'origine — la liste pour une
 * story, le flux pour un post ou un réel — sans empiler de `/stories/new`.
 * L'onboarding garde sa propre destination.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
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

const stubNavigation = (canGoBack: boolean): void => {
  Object.defineProperty(window, 'navigation', { value: { canGoBack }, configurable: true });
};

const backSpy = () => {
  const calls: number[] = [];
  const original = window.history.back.bind(window.history);
  window.history.back = () => {
    calls.push(1);
  };
  return {
    calls,
    restore: () => {
      window.history.back = original;
    },
  };
};

async function tapCancel(kind: 'STORY' | 'POST' | 'REEL', origin: 'onboarding' | null): Promise<{ readonly pushed: number; readonly pathname: string }> {
  const happyDOM = (window as Window & { readonly happyDOM?: { readonly setURL: (url: string) => void } }).happyDOM;
  happyDOM?.setURL('http://localhost/stories/new');
  const host = await mounter.mount(
    <StudioShell kind={kind} origin={origin}>
      <div />
    </StudioShell>,
  );
  const before = window.history.length;
  await mounter.click(host.querySelector<HTMLElement>('header a, header button'));
  return { pushed: window.history.length - before, pathname: window.location.pathname };
}

describe('le ✕ du studio', () => {
  test('depuis l’app, il recule l’historique et ne pousse rien', async () => {
    stubNavigation(true);
    const spy = backSpy();
    const { pushed, pathname } = await tapCancel('STORY', null);
    spy.restore();
    expect(spy.calls).toHaveLength(1);
    expect(pushed).toBe(0);
    expect(pathname).toBe('/stories/new');
  });

  test('arrivée directe d’une story : il remplace l’adresse par la liste, sans reculer', async () => {
    stubNavigation(false);
    const spy = backSpy();
    const { pushed, pathname } = await tapCancel('STORY', null);
    spy.restore();
    expect(spy.calls).toHaveLength(0);
    expect(pushed).toBe(0);
    expect(pathname).toBe('/chats');
  });

  test('arrivée directe d’un post : il remplace l’adresse par le flux', async () => {
    stubNavigation(false);
    const spy = backSpy();
    const { pushed, pathname } = await tapCancel('POST', null);
    spy.restore();
    expect(spy.calls).toHaveLength(0);
    expect(pushed).toBe(0);
    expect(pathname).toBe('/feed');
  });

  test('arrivée directe d’un réel : il remplace l’adresse par le flux', async () => {
    stubNavigation(false);
    const spy = backSpy();
    const { pushed, pathname } = await tapCancel('REEL', null);
    spy.restore();
    expect(spy.calls).toHaveLength(0);
    expect(pushed).toBe(0);
    expect(pathname).toBe('/feed');
  });

  test('depuis l’onboarding, il remplace l’adresse par l’onboarding', async () => {
    stubNavigation(false);
    const spy = backSpy();
    const { pushed, pathname } = await tapCancel('STORY', 'onboarding');
    spy.restore();
    expect(spy.calls).toHaveLength(0);
    expect(pushed).toBe(0);
    expect(pathname).toBe('/onboarding');
  });
});
