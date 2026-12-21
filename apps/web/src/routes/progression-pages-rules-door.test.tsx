import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, Suspense, type ComponentType } from 'react';

import { loadGameCatalog, translateGame, unloadGameCatalog } from '@/lib/i18n-game-catalog';
import { DEFAULT_INTERFACE_LANGUAGE } from '@/lib/inline-interface-language-bootstrap.js';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import AtlasScreen from './progression-atlas';
import BadgesScreen from './progression-badges';
import DefisScreen from './progression-defis';
import LigueScreen from './progression-ligue';
import PrestigeScreen from './progression-prestige';
import ReglagesScreen from './progression-reglages';
import SaisonScreen from './progression-saison';
import SuccesScreen from './progression-succes';
import VitrineScreen from './progression-vitrine';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadGameCatalog('fr');
  await loadGameCatalog('ar');
});
afterAll(async () => {
  document.documentElement.lang = 'fr';
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  unloadGameCatalog();
  await loadGameCatalog(DEFAULT_INTERFACE_LANGUAGE);
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  unmountAll();
  document.documentElement.lang = 'fr';
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
};

async function open(Screen: ComponentType) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const host = await mount(
    <QueryClientProvider client={client}>
      <Suspense fallback={null}>
        <Screen />
      </Suspense>
    </QueryClientProvider>,
  );
  await settle();
  return host;
}

const doors = (host: ParentNode) => [...host.querySelectorAll<HTMLAnchorElement>('a[data-rules-door]')];

/**
 * UNE PAGE DU JEU MONTRE L'INSTANT, SON EXPLICATION SE LIT DANS LE CARNET (#18426,
 * #22003). La fiche d'un concept menait déjà au carnet ouvert à son entrée ; les
 * pages dédiées — Ligue, Saison, Vitrine, Atlas, Prestige, Défis, Succès,
 * Réglages — n'y menaient pas. Chacune porte désormais le même « Comment ça
 * marche », APRÈS son contenu, vers SA place dans le carnet.
 */
const PAGES: ReadonlyArray<readonly [string, ComponentType, string]> = [
  ['la Ligue', LigueScreen, 'concept-league'],
  ['la Saison', SaisonScreen, 'concept-season'],
  ['la Vitrine', VitrineScreen, 'concept-showcase'],
  ['l’Atlas', AtlasScreen, 'concept-atlas'],
  ['le Prestige', PrestigeScreen, 'concept-prestige'],
  ['les Défis', DefisScreen, 'concept-defis'],
  ['les Succès', SuccesScreen, 'concept-succes'],
  ['les Réglages du jeu', ReglagesScreen, 'regles'],
];

describe('chaque page dédiée du Jeu mène à sa place dans le carnet des règles', () => {
  for (const [name, Screen, section] of PAGES) {
    test(`${name} : « Comment ça marche » ouvre le carnet à « ${section} »`, async () => {
      const host = await open(Screen);
      const found = doors(host);
      expect(found).toHaveLength(1);
      expect(found[0]?.textContent).toBe('Comment ça marche');
      expect(found[0]?.getAttribute('href')).toBe(`/me/progression/regles?section=${section}`);
      expect(found[0]?.style.minHeight).toBe('44px');
    });
  }

  test('le lien vient APRÈS le contenu de la page : l’instant d’abord', async () => {
    const host = await open(LigueScreen);
    const door = doors(host)[0];
    const standings = host.querySelector('[data-game-standings]');
    expect(door).toBeDefined();
    expect(standings).not.toBeNull();
    if (door === undefined || standings === null) return;
    expect(standings.compareDocumentPosition(door) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('il parle la langue du lecteur', async () => {
    document.documentElement.lang = 'ar';
    const host = await open(SaisonScreen);
    expect(doors(host)[0]?.textContent).toBe(translateGame('ar', 'game.door.rules'));
  });

  test('la page des Badges garde son seul lien vers la section des médailles, sans doublon', async () => {
    const host = await open(BadgesScreen);
    expect(doors(host)).toHaveLength(0);
    expect(host.querySelectorAll('a[href="/me/progression/regles?section=badges"]')).toHaveLength(1);
  });
});

describe('le compte d’une page dédiée se lit comme un élément du chrome, comme iOS (#25400)', () => {
  for (const [name, Screen] of [['les Succès', SuccesScreen], ['les Badges', BadgesScreen], ['les Défis', DefisScreen]] as const) {
    test(`${name} : le compte est une capsule de verre du kit, teintée, non interactive`, async () => {
      const host = await open(Screen);
      const count = host.querySelector<HTMLElement>('[data-progression-count]');
      expect(count).not.toBeNull();
      const capsule = count?.closest<HTMLElement>('[data-glass-tone="theme"][data-glass-tint="accent"]');
      expect(capsule).not.toBeNull();
      expect(capsule?.className ?? '').toContain('rounded-full');
      expect(capsule?.className ?? '').not.toContain('glass-touch');
      expect(capsule?.getAttribute('style') ?? '').toContain('--accent');
    });
  }
});

describe('un seul en-tête : l’Atlas et la Vitrine disent leur compte dans la carte, pas en haut de page (comme iOS)', () => {
  for (const [name, Screen] of [['l’Atlas', AtlasScreen], ['la Vitrine', VitrineScreen]] as const) {
    test(`${name} : aucun compte en en-tête`, async () => {
      const host = await open(Screen);
      expect(host.querySelector('[data-progression-count]')).toBeNull();
    });
  }
});
