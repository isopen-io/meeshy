import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { AuthHeader } from '@/components/auth-header';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { WelcomeDoors } from './welcome';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/welcome' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function mount(node: ReactNode): Promise<HTMLDivElement> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  host = el;
  root = createRoot(el);
  await act(async () => root?.render(node));
  return el;
}

const visibleMeeshy = (el: HTMLElement): number =>
  [...el.querySelectorAll<HTMLElement>('*')].filter(
    (node) => node.children.length === 0 && node.textContent?.trim() === 'Meeshy' && node.closest('.sr-only') === null,
  ).length;

describe('/welcome — la marque se dit une fois, comme sur WelcomeView', () => {
  test('aucune petite marque dans la rangée : le corps porte le logo et « Meeshy »', async () => {
    const el = await mount(<WelcomeDoors language="fr" />);
    expect(el.querySelectorAll('[data-auth-home]').length).toBeLessThanOrEqual(1);
    expect(el.querySelector('[data-auth-header] [data-auth-home]')).toBeNull();
    expect(visibleMeeshy(el)).toBe(1);
  });

  test('sur le web, le retour vers la page d’accueil reste', () => {
    expect(renderToStaticMarkup(<WelcomeDoors language="fr" />)).toContain('data-auth-back');
  });
});

describe('AuthHeader sans retour — l’accueil de la coque ne renvoie pas vers la connexion', () => {
  test('sans `back`, aucun lien de retour, et la langue garde sa place derrière un espaceur de 44 px', async () => {
    const el = await mount(<AuthHeader blazon="bare" />);
    expect(el.querySelector('[data-auth-back]')).toBeNull();
    const spacer = el.querySelector<HTMLElement>('[data-auth-header] > [aria-hidden="true"]');
    expect(spacer?.style.minWidth).toBe('44px');
    expect(spacer?.style.minHeight).toBe('44px');
  });
});
