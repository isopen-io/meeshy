import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SharedLocationsHeader } from './shared-locations';
import { StarredMessagesHeader } from './starred-messages';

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

const CASES = [
  { name: 'les messages favoris', start: '/me/starred-messages', parent: '/me', render: () => <StarredMessagesHeader /> },
  { name: 'les positions partagées', start: '/positions?person=u1', parent: '/discover', render: () => <SharedLocationsHeader /> },
] as const;

for (const screen of CASES) {
  describe(`le chevron de ${screen.name}`, () => {
    const backLink = (host: HTMLElement) => host.querySelector<HTMLAnchorElement>('header a');

    test('porte le nom « Retour » et l’adresse de son parent', async () => {
      const host = await mounter.mount(screen.render());
      expect(backLink(host)?.getAttribute('aria-label')).toBe('Retour');
      expect(backLink(host)?.getAttribute('href')).toBe(screen.parent);
    });

    test('recule l’historique quand on vient d’un écran de Meeshy', async () => {
      view().happyDOM?.setURL(`http://localhost${screen.start}`);
      stubNavigation(true);
      const spy = backSpy();
      const host = await mounter.mount(screen.render());
      await mounter.click(backLink(host));
      spy.restore();
      expect(spy.calls).toHaveLength(1);
    });

    test('sans origine dans Meeshy, remplace l’adresse par le parent sans rien empiler', async () => {
      view().happyDOM?.setURL(`http://localhost${screen.start}`);
      stubNavigation(false);
      const spy = backSpy();
      const host = await mounter.mount(screen.render());
      const before = window.history.length;
      await mounter.click(backLink(host));
      spy.restore();
      expect(spy.calls).toHaveLength(0);
      expect(window.history.length - before).toBe(0);
      expect(window.location.pathname).toBe(screen.parent);
    });
  });
}

describe('la carte plein écran porte son retour PAR-DESSUS elle (#22651)', () => {
  test('un disque de verre de 44 px au chevron de 20 px, le titre gardé pour le lecteur d’écran seul', async () => {
    const host = await mounter.mount(<SharedLocationsHeader title="Positions" />);
    const link = host.querySelector<HTMLAnchorElement>('header a');
    expect(link?.querySelector('.kit-btn')?.getAttribute('style') ?? '').toMatch(/--kit-btn-d:\s*44px/);
    expect(link?.querySelector('svg')?.getAttribute('width')).toBe('20');
    const title = host.querySelector<HTMLHeadingElement>('header h1');
    expect(title?.textContent).toBe('Positions');
    expect(title?.className).toContain('sr-only');
  });
});
