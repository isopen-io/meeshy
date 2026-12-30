import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { stubGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { leaveToOriginOnceClosed } from './header-back';
import { layerEntryState } from './layer-entry';

let restoreNavigation: () => void = () => undefined;
const canGoBack = (value: boolean): void => {
  restoreNavigation = stubGlobal(window, 'navigation', { canGoBack: value });
};
afterEach(() => restoreNavigation());

beforeAll(() => ensureHappyDomRegistered({ url: 'http://localhost/links/share/a' }));
afterAll(releaseHappyDomIfRegistered);

/** Un écran dont la suppression réussit pendant que sa confirmation tient encore l'entrée courante (#18332). */
describe('quitter un écran depuis sa confirmation', () => {
  let backs = 0;
  beforeEach(() => {
    backs = 0;
    window.history.replaceState(null, '', '/links/share/a');
    window.history.back = () => {
      backs += 1;
    };
  });

  test('la fenêtre déjà refermée, le retour part tout de suite', () => {
    canGoBack(true);
    leaveToOriginOnceClosed('/links/share');
    expect(backs).toBe(1);
  });

  test('la fenêtre encore ouverte, le retour attend qu’elle ait rendu son entrée, et ne part qu’une fois', () => {
    canGoBack(true);
    window.history.replaceState(layerEntryState('back-dismiss-1'), '');
    leaveToOriginOnceClosed('/links/share');
    expect(backs).toBe(0);
    window.history.replaceState(null, '');
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(backs).toBe(1);
  });

  test('ouvert par un lien profond, l’écran laisse sa place à la liste', () => {
    canGoBack(false);
    leaveToOriginOnceClosed('/links/share');
    expect(backs).toBe(0);
    expect(window.location.pathname).toBe('/links/share');
  });
});
