import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { BookmarksHeader } from './bookmarks';
import { HashtagHeader } from './hashtag';
import { PushedScreenHeader } from './pushed-screen-header';

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/me' });
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const backOf = (markup: string): HTMLAnchorElement => {
  const host = document.createElement('div');
  host.innerHTML = markup;
  const back = host.querySelector<HTMLAnchorElement>('a[aria-label="Retour"]');
  if (back === null) throw new Error('aucun retour nommé « Retour »');
  return back;
};

const HEADERS = [
  ['« Messages favoris »', () => renderToStaticMarkup(<PushedScreenHeader to="profile" title="Messages favoris" />)],
  ['« Favoris »', () => renderToStaticMarkup(<BookmarksHeader />)],
  ['un hashtag', () => renderToStaticMarkup(<HashtagHeader tag="voyage" />)],
] as const;

describe('le retour d’un écran poussé est le disque du chrome, comme iOS CollapsibleHeader (#25760)', () => {
  for (const [name, render] of HEADERS) {
    test(`${name} : cible 44 du chrome, avec l’appui des autres en-têtes`, () => {
      const back = backOf(render());
      expect(back.classList.contains('chrome-action')).toBe(true);
      expect(back.classList.contains('size-11')).toBe(true);
    });

    test(`${name} : le chevron vit DANS le disque, jamais nu`, () => {
      const back = backOf(render());
      const disc = back.querySelector('[data-chrome-disc]');
      expect(disc).not.toBeNull();
      expect(disc?.querySelector('svg')).not.toBeNull();
      expect(back.querySelectorAll(':scope > svg').length).toBe(0);
    });

    test(`${name} : la teinte reste la marque, comme iOS`, () => {
      expect(backOf(render()).getAttribute('style')).toContain('var(--color-ios-brand)');
    });
  }
});
