import { act } from 'react';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SECTION_FOCUS_PARAM, useSectionFocusFromAddress } from './use-section-focus';

/**
 * #21807 — « Langues de traduction » des réglages mène au profil SUR la section
 * des langues : l'écran lit `?section=` une fois, l'oublie, défile jusqu'à la
 * section et lui donne le focus.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, rerender, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: `http://localhost/me?tab=details&${SECTION_FOCUS_PARAM}=langues` });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

function Screen({ loaded }: { readonly loaded: boolean }) {
  useSectionFocusFromAddress({ langues: 'profile-languages' });
  return (
    <div>
      <section aria-labelledby="profile-identity">
        <h2 id="profile-identity">IDENTITÉ</h2>
      </section>
      {loaded ? (
        <section aria-labelledby="profile-languages">
          <h2 id="profile-languages">LANGUES</h2>
        </section>
      ) : null}
    </div>
  );
}

describe('useSectionFocusFromAddress (#21807)', () => {
  test('la section demandée, même rendue après la lecture, défile et reçoit le focus ; l’adresse oublie la demande et garde l’onglet', async () => {
    const scrolled: string[] = [];
    const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: HTMLElement) {
        scrolled.push(this.getAttribute('aria-labelledby') ?? this.id);
      },
    });
    try {
      const host = await mount(<Screen loaded={false} />);
      expect(new URLSearchParams(window.location.search).get(SECTION_FOCUS_PARAM)).toBeNull();
      expect(new URLSearchParams(window.location.search).get('tab')).toBe('details');
      await rerender(host, <Screen loaded />);
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
      expect(scrolled).toEqual(['profile-languages']);
      expect(document.activeElement?.id).toBe('profile-languages');
      expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
      unmountAll();
    } finally {
      if (own === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
      else Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', own);
    }
  });
});
