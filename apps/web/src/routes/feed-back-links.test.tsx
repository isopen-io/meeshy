import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { ComponentChild } from 'preact';

import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { BookmarksHeader } from './bookmarks';
import { HashtagHeader } from './hashtag';
import { PostDetailHeader } from './post';
import { StatusComposeHeader } from './status-compose';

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

type Case = {
  readonly name: string;
  readonly from: string;
  readonly fallback: string;
  readonly label: string;
  readonly render: () => ComponentChild;
};

const cases: readonly Case[] = [
  { name: 'Enregistrements', from: '/me/bookmarks', fallback: '/me', label: 'Retour au profil', render: () => <BookmarksHeader /> },
  { name: 'détail d’une publication', from: '/post/p1', fallback: '/feed', label: 'Retour', render: () => <PostDetailHeader /> },
  { name: 'hashtag', from: '/hashtag/voyage', fallback: '/feed', label: 'Retour', render: () => <HashtagHeader tag="voyage" /> },
  { name: 'humeur', from: '/status/new', fallback: '/chats', label: translate('fr', 'pending.back'), render: () => <StatusComposeHeader language="fr" /> },
];

async function tapBack(entry: Case) {
  view().happyDOM?.setURL(`http://localhost${entry.from}`);
  const host = await mounter.mount(entry.render());
  const back = host.querySelector<HTMLAnchorElement>('header a');
  const before = window.history.length;
  await mounter.click(back);
  return { back, pushed: window.history.length - before };
}

describe('le retour d’en-tête du fil revient à l’origine', () => {
  for (const entry of cases) {
    test(`${entry.name} : recule quand l’entrée précédente est dans Meeshy`, async () => {
      stubNavigation(true);
      const spy = backSpy();
      const { pushed } = await tapBack(entry);
      spy.restore();
      expect(spy.calls).toHaveLength(1);
      expect(pushed).toBe(0);
      expect(window.location.pathname).toBe(entry.from);
    });

    test(`${entry.name} : sur un lien profond, remplace l’adresse par le repli`, async () => {
      stubNavigation(false);
      const spy = backSpy();
      const { back, pushed } = await tapBack(entry);
      spy.restore();
      expect(spy.calls).toHaveLength(0);
      expect(pushed).toBe(0);
      expect(window.location.pathname).toBe(entry.fallback);
      expect(back?.getAttribute('aria-label')).toBe(entry.label);
    });
  }

  test('le retour de l’humeur est le chevron de marque, retourné en RTL', async () => {
    const host = await mounter.mount(<StatusComposeHeader language="fr" />);
    const back = host.querySelector<HTMLAnchorElement>('header a');
    expect(back?.querySelector('svg.rtl\\:-scale-x-100')).not.toBeNull();
    expect(back?.getAttribute('style') ?? '').toContain('var(--color-ios-brand)');
  });
});
