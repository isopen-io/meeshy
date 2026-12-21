import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { clearDepartureNotice, DEPARTURE_NOTICE_MS, leaveDepartureNotice } from '@/lib/view/departure-notice';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import DepartureNoticeHost from './departure-notice-host';

/**
 * #21855 — L'ISSUE D'UN GESTE QUI FERME SON ÉCRAN SE LIT SUR L'ÉCRAN D'ARRIVÉE.
 * Supprimer sa story ou en retirer une ferme le lecteur, et sa région vivante avec lui :
 * la confirmation est confiée à la coquille, qui la tient le temps d'une annonce du lecteur.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  clearDepartureNotice();
});

const mount = (): void => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<DepartureNoticeHost />));
};
const region = (): HTMLElement | null => container.querySelector<HTMLElement>('[data-departure-announce]');
const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

describe('DepartureNoticeHost', () => {
  test('la région existe AVANT le texte, puis le dit en clair : un lecteur d’écran l’entend, un voyant le lit', async () => {
    mount();
    expect(region()?.getAttribute('role')).toBe('status');
    expect(region()?.textContent).toBe('');
    act(() => leaveDepartureNotice('Story supprimée'));
    await wait(20);
    expect(region()?.textContent).toBe('Story supprimée');
    expect(region()?.classList.contains('sr-only')).toBe(false);
  });

  test('l’annonce se retire seule, le temps d’une annonce du lecteur écoulé', async () => {
    mount();
    act(() => leaveDepartureNotice('Contenu retiré'));
    await wait(DEPARTURE_NOTICE_MS + 50);
    await wait(50);
    await wait(400);
    expect(region()?.textContent).toBe('');
  });

  test('une annonce confiée AVANT le montage de l’hôte se dit quand même', async () => {
    leaveDepartureNotice('Story supprimée');
    mount();
    await wait(20);
    expect(region()?.textContent).toBe('Story supprimée');
  });
});
