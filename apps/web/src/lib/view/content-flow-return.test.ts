import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { contentFlowReturnArmed, disarmContentFlowReturn, leaveThreadForContentFlow, threadReturnHref } from './content-flow-return';

/**
 * **UN FLUX OUVERT DEPUIS UNE CONVERSATION Y REVIENT, À SA PLACE** (#21339) —
 * l'entrée du fil quittée nomme le message qui portait la carte (`?message=`) :
 * le retour de l'historique, le retour système de la coque Android et le glissé
 * du bord rouvrent le fil SUR ce message, jamais en bas. Le flux ouvert ainsi
 * est armé pour le glissé du bord tant qu'on y reste.
 */
beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  disarmContentFlowReturn();
});

describe('l’adresse de retour du fil', () => {
  test('le fil quitté nomme le message qui portait la carte', () => {
    expect(threadReturnHref({ pathname: '/c/conv-1', search: '' }, 'm-1')).toBe('/c/conv-1?message=m-1');
  });

  test('les autres paramètres du fil restent, un ancien message nommé est remplacé', () => {
    expect(threadReturnHref({ pathname: '/c/conv-1', search: '?media=a&message=old' }, 'm-2')).toBe('/c/conv-1?media=a&message=m-2');
  });

  test('hors d’un fil, rien ne se réécrit', () => {
    expect(threadReturnHref({ pathname: '/feed', search: '' }, 'm-1')).toBeNull();
    expect(threadReturnHref({ pathname: '/c/conv-1/details', search: '' }, 'm-1')).toBeNull();
  });
});

describe('quitter le fil pour le flux d’un contenu', () => {
  test('l’entrée courante prend l’adresse de retour, sans en empiler une', () => {
    window.history.replaceState(null, '', '/c/conv-1');
    const length = window.history.length;
    leaveThreadForContentFlow({ messageId: 'm-1', flowRoutes: ['reel', 'reels'] });
    expect(`${window.location.pathname}${window.location.search}`).toBe('/c/conv-1?message=m-1');
    expect(window.history.length).toBe(length);
  });

  test('le flux ouvert ainsi est armé tant qu’on y reste, et se désarme dès qu’on le quitte', () => {
    window.history.replaceState(null, '', '/c/conv-1');
    leaveThreadForContentFlow({ messageId: 'm-1', flowRoutes: ['reel', 'reels'] });
    expect(contentFlowReturnArmed('reel')).toBe(true);
    expect(contentFlowReturnArmed('reels')).toBe(true);
    expect(contentFlowReturnArmed('thread')).toBe(false);
    expect(contentFlowReturnArmed('reel')).toBe(false);
  });

  test('hors d’un fil, rien n’est armé et l’adresse ne change pas', () => {
    window.history.replaceState(null, '', '/u/amani');
    leaveThreadForContentFlow({ messageId: 'm-1', flowRoutes: ['feed'] });
    expect(`${window.location.pathname}${window.location.search}`).toBe('/u/amani');
    expect(contentFlowReturnArmed('feed')).toBe(false);
  });
});
