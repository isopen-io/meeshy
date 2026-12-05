import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { BackLink } from './communities-parts';

/**
 * LE CHEVRON D'UN ÉCRAN DE COMMUNAUTÉ REVIENT À L'ÉCRAN D'ORIGINE (#18318,
 * constat N3) — miroir du retour de la pile iOS. Arrivé par « Ouvrir la
 * communauté » depuis un lien, la bande de recherche ou une notification, le
 * chevron recule l'historique quand l'entrée précédente est dans Meeshy ; sans
 * elle (lien profond, rechargement), il REMPLACE l'adresse par le parent au lieu
 * d'empiler une entrée que le retour système rouvrirait.
 */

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

async function tapBack() {
  view().happyDOM?.setURL('http://localhost/communities/m-polyglottes');
  const host = await mounter.mount(<BackLink to="communities" label="Retour" />);
  const before = window.history.length;
  await mounter.click(host.querySelector<HTMLElement>('[data-community-back]'));
  return { pushed: window.history.length - before };
}

describe('le chevron d’une communauté', () => {
  test('recule l’historique quand l’entrée précédente est dans Meeshy', async () => {
    stubNavigation(true);
    const spy = backSpy();
    const { pushed } = await tapBack();
    spy.restore();
    expect(spy.calls).toHaveLength(1);
    expect(pushed).toBe(0);
    expect(window.location.pathname).toBe('/communities/m-polyglottes');
  });

  test('sans entrée de Meeshy derrière lui, remplace l’adresse par le parent sans rien empiler', async () => {
    stubNavigation(false);
    const spy = backSpy();
    const { pushed } = await tapBack();
    spy.restore();
    expect(spy.calls).toHaveLength(0);
    expect(pushed).toBe(0);
    expect(window.location.pathname).toBe('/communities');
  });

  test('garde son adresse : il reste un lien qu’on ouvre dans un onglet', async () => {
    const host = await mounter.mount(<BackLink to="communities" label="Retour" />);
    expect(host.querySelector('[data-community-back]')?.getAttribute('href')).toBe('/communities');
  });
});

describe('le chevron posé sur la bannière', () => {
  test('porte le verre du kit, pas un disque teinté à la main', async () => {
    const host = await mounter.mount(<BackLink to="communities" label="Retour" overMedia />);
    const back = host.querySelector<HTMLElement>('[data-community-back]');
    expect(back?.querySelector('.kit-btn')).not.toBeNull();
    expect(back?.innerHTML).not.toContain('--color-scrim');
  });

  test('hors bannière, garde le disque de l’en-tête', async () => {
    const host = await mounter.mount(<BackLink to="communities" label="Retour" />);
    expect(host.querySelector('[data-community-back] .kit-btn')).toBeNull();
  });
});

const APP = fileURLToPath(new URL('../..', import.meta.url));

describe('les chevrons des écrans Membres et Réglages', () => {
  const SITES = [
    ['src/routes/community-members.tsx', 'data-community-members-back'],
    ['src/routes/community-settings.tsx', 'data-community-settings-back'],
  ] as const;
  for (const [path, marker] of SITES) test(`${path} revient à l’origine et remplace sinon`, () => {
    const text = readFileSync(`${APP}${path}`, 'utf8');
    const start = text.lastIndexOf('<Link', text.indexOf(marker));
    const tag = text.slice(start, text.indexOf('>', text.indexOf(marker)));
    expect(tag).toContain('onClick={returnToOrigin}');
    expect(tag).toMatch(/\sreplace\s/);
  });
});
