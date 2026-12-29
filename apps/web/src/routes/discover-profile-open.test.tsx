import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';
import { createRouter, navigate } from '@/lib/router';
import { closeProfilePeek } from '@/lib/view/profile-peek';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { ProfilePeekHost } from '@/components/profile-peek-host';

/**
 * **DEPUIS DÉCOUVRIR, LE PROFIL PUBLIC S’OUVRE** (#6396) — les témoins
 * statiques (`discover-gestures.test.tsx`) prouvent que les adresses sont
 * peintes ; ceux-ci traversent le câblage : l’écran monté, l’hôte de feuille
 * de la coquille, les charges de fixtures. La feuille doit montrer la
 * personne touchée, l’adresse de Découvrir ne doit pas bouger, et sa
 * fermeture doit retrouver la même vue.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadMyFriendsCatalog('fr')]);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  appQueryClient.clear();
  closeProfilePeek();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

async function attendre(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

async function ouvrirDiscover(address: string): Promise<void> {
  const { Router } = createRouter({ discover: { pattern: '/discover', screen: () => import('./discover') } }, () => <p>absent</p>);
  navigate(address, true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <Router wrap={(children) => (
          <>
            {children}
            <ProfilePeekHost />
          </>
        )} skeleton={null} />
      </QueryClientProvider>,
    );
  });
  await attendre(() => container.querySelector('[data-discover-panel]') !== null);
}

async function ouvrirAdresse(pattern: string, screen: () => Promise<{ default: React.ComponentType }>, address: string): Promise<void> {
  const { Router } = createRouter({ fiche: { pattern, screen } }, () => <p>absent</p>);
  navigate(address, true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <Router wrap={(children) => children} skeleton={null} />
      </QueryClientProvider>,
    );
  });
}

async function taper(element: Element | null): Promise<void> {
  await act(async () => {
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

async function feuillePour(username: string): Promise<void> {
  await attendre(() => container.querySelector('[data-profile-peek]')?.getAttribute('data-profile-peek') === username);
  expect(container.querySelector('[data-profile-peek]')?.getAttribute('data-profile-peek')).toBe(username);
}

async function fermerFeuille(): Promise<void> {
  await taper(container.querySelector('[data-sheet-close]'));
  await attendre(() => container.querySelector('[data-profile-peek]') === null);
  expect(container.querySelector('[data-profile-peek]')).toBeNull();
}

describe('le profil public depuis Découvrir (#6396)', () => {
  test('recherche : toute l’identité ouvre la feuille de la personne, adresse inchangée', async () => {
    await ouvrirDiscover('/discover');
    const input = container.querySelector<HTMLInputElement>('[data-discover-search]');
    expect(input).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'amina');
      input?.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    await attendre(() => container.querySelector('[data-person="u-amina"] [data-person-open]') !== null);
    await taper(container.querySelector('[data-person="u-amina"] [data-person-open]'));
    await feuillePour('amina_diallo');
    expect(window.location.pathname).toBe('/discover');
  });

  test('suggestions : toute l’identité ouvre la feuille de Selma, adresse inchangée', async () => {
    await ouvrirDiscover('/discover');
    await attendre(() => container.querySelector('[data-friends-chip="all"]') !== null);
    await taper(container.querySelector('[data-friends-chip="all"]'));
    await attendre(() => container.querySelector('[data-suggestion="u-selma"] [data-person-open]') !== null);
    await taper(container.querySelector('[data-suggestion="u-selma"] [data-person-open]'));
    await feuillePour('selma.okoye');
    expect(window.location.pathname).toBe('/discover');
  });

  test('suggestions : toute l’identité ouvre la feuille de Tiago, adresse inchangée', async () => {
    await ouvrirDiscover('/discover');
    await attendre(() => container.querySelector('[data-friends-chip="all"]') !== null);
    await taper(container.querySelector('[data-friends-chip="all"]'));
    await attendre(() => container.querySelector('[data-suggestion="u-tiago"] [data-person-open]') !== null);
    await taper(container.querySelector('[data-suggestion="u-tiago"] [data-person-open]'));
    await feuillePour('tiago.reis');
    expect(window.location.pathname).toBe('/discover');
  });

  test('demande reçue : l’avatar ouvre la feuille de l’émetteur, et la fermeture retrouve la demande', async () => {
    await ouvrirDiscover('/discover');
    await attendre(() => container.querySelector('[data-friends-chip="all"]') !== null);
    await taper(container.querySelector('[data-friends-chip="all"]'));
    await attendre(() => container.querySelector('[data-request="fx-fr-amina"] a.avatar-profile-link') !== null);
    await taper(container.querySelector('[data-request="fx-fr-amina"] a.avatar-profile-link'));
    await feuillePour('amina_diallo');
    expect(window.location.pathname).toBe('/discover');
    await fermerFeuille();
    expect(container.querySelector('[data-request="fx-fr-amina"]')).not.toBeNull();
  });

  test('demande envoyée : l’avatar ouvre la feuille du destinataire, adresse inchangée', async () => {
    await ouvrirDiscover('/discover');
    await attendre(() => container.querySelector('[data-friends-chip="all"]') !== null);
    await taper(container.querySelector('[data-friends-chip="all"]'));
    await attendre(() => container.querySelector('[data-request="fx-fr-chloe"] a.avatar-profile-link') !== null);
    await taper(container.querySelector('[data-request="fx-fr-chloe"] a.avatar-profile-link'));
    await feuillePour('chloe_dubois');
    expect(window.location.pathname).toBe('/discover');
  });

  test('bloqués : l’avatar ouvre la feuille, et la fermeture retrouve Bloqués', async () => {
    await ouvrirDiscover('/discover?onglet=blocked');
    await attendre(() => container.querySelector('[data-blocked="u-yann"] a.avatar-profile-link') !== null);
    await taper(container.querySelector('[data-blocked="u-yann"] a.avatar-profile-link'));
    await feuillePour('yann_legoff');
    expect(window.location.pathname).toBe('/discover');
    expect(window.location.search).toBe('?onglet=blocked');
    await fermerFeuille();
    expect(container.querySelector('[data-blocked="u-yann"]')).not.toBeNull();
  });

  test('l’adresse publique /u/$username rend la fiche', async () => {
    await ouvrirAdresse('/u/$username', () => import('./user-profile'), '/u/amina_diallo');
    await attendre(() => container.textContent?.includes('Amina Diallo') ?? false);
    expect(container.textContent).toContain('Amina Diallo');
    expect(window.location.pathname).toBe('/u/amina_diallo');
  });

  test('l’adresse courte /@$username rend la même fiche', async () => {
    await ouvrirAdresse('/@$username', () => import('./user-profile-shortcut'), '/@amina_diallo');
    await attendre(() => container.textContent?.includes('Amina Diallo') ?? false);
    expect(container.textContent).toContain('Amina Diallo');
    expect(window.location.pathname).toBe('/@amina_diallo');
  });
});
