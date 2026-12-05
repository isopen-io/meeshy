import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { scrollFeedToTop } from './feed';

beforeAll(() => {
  ensureHappyDomRegistered();
});
afterAll(async () => releaseHappyDomIfRegistered());
afterEach(() => {
  Reflect.deleteProperty(window, 'matchMedia');
});

const reduceMotion = (reduce: boolean) =>
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: reduce && query.includes('reduce'), media: query }),
  });

const frameSpy = () => {
  const calls: ScrollToOptions[] = [];
  const frame = document.createElement('div');
  frame.scrollTo = ((options: ScrollToOptions) => calls.push(options)) as typeof frame.scrollTo;
  return { frame, calls };
};

describe('« N nouvelles publications » remonte le fil', () => {
  test('en glissant, quand le mouvement est permis', () => {
    reduceMotion(false);
    const { frame, calls } = frameSpy();
    scrollFeedToTop(frame);
    expect(calls).toEqual([{ top: 0, behavior: 'smooth' }]);
  });

  test('d’un saut, sous « Réduire les animations »', () => {
    reduceMotion(true);
    const { frame, calls } = frameSpy();
    scrollFeedToTop(frame);
    expect(calls).toEqual([{ top: 0, behavior: 'auto' }]);
  });
});
