import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { HttpTransport } from '@/lib/api/http';
import type { SharedLocation } from '@/lib/api/shared-locations';
import { appQueryClient } from '@/lib/api/query-client';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { railEntries } from '@/lib/map/unified-map-people';
import { createMapPreferences } from '@/lib/map/unified-map-preferences';
import { createSharedLocationsStore } from '@/lib/shared-locations/shared-locations-live';
import type { SafeStorage } from '@/lib/storage';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubReducedMotion } from '@/test-support/match-media';

import { MapSelfCard } from './map-self-card';
import { SharedLocationsMap } from './shared-locations-map';
import { UnifiedMapCardRow } from './unified-map-card-row';
import { UnifiedMapPersonCard, type PersonCardModel } from './unified-map-person-card';
import { UnifiedMapRail, type RailFace } from './unified-map-rail';

/**
 * **LA CARTE UNIFIÉE AU CLAVIER, AU LECTEUR D'ÉCRAN ET AU DOIGT** (#22715, parité avec #22642 d'iOS et la directive des
 * gestes progressifs) — le rail se parcourt aux flèches (un seul arrêt de Tab), la fiche aussi, 1/2/3 changent
 * l'affichage, chaque action est atteignable et nommée ; les glissements suivent le doigt, s'annulent avant les trois
 * quarts de leur course et respectent « Réduire les animations ».
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle, click } = createActMounter();
let restoreMotion: (() => void) | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadCirclesCatalog('fr'), loadInterfaceCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  appQueryClient.clear();
  restoreMotion?.();
  restoreMotion = null;
});

const key = (target: Element | null, name: string) =>
  act(async () => {
    target?.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  });

const faces: Readonly<Record<string, RailFace>> = {
  awa: { name: 'Awa', avatar: undefined, presence: undefined },
  leo: { name: 'Léo', avatar: undefined, presence: undefined },
};

const rail = () => (
  <UnifiedMapRail
    language="fr"
    expanded
    entries={railEntries({ rail: ['awa', 'leo'], ended: [], selected: 'awa' })}
    faceOf={(id) => faces[id] ?? { name: 'Quelqu’un', avatar: undefined, presence: undefined }}
    me={{ name: 'Moi', avatar: undefined, presence: undefined }}
    onMe={() => undefined}
    onPerson={() => undefined}
    onEnded={() => undefined}
    onExpand={() => undefined}
  />
);

const entries = (node: Element) => [...node.querySelectorAll<HTMLElement>('[data-unified-map-rail-entry]')];

describe('le rail au clavier (#22715)', () => {
  test('un seul arrêt de Tab : la personne choisie', async () => {
    const node = await mount(rail());
    expect(entries(node).map((entry) => entry.tabIndex)).toEqual([-1, 0, -1]);
  });

  test('↓ et ↑ passent à l’entrée voisine, Début et Fin aux bouts ; l’arrêt de Tab suit', async () => {
    const node = await mount(rail());
    act(() => entries(node)[1]?.focus());
    await key(document.activeElement, 'ArrowDown');
    expect(document.activeElement?.getAttribute('data-unified-map-rail-entry')).toBe('leo');
    await key(document.activeElement, 'Home');
    expect(document.activeElement?.getAttribute('data-kind')).toBe('me');
    await key(document.activeElement, 'End');
    expect(document.activeElement?.getAttribute('data-unified-map-rail-entry')).toBe('leo');
    expect(entries(node).map((entry) => entry.tabIndex)).toEqual([-1, -1, 0]);
  });
});

const model = (overrides: Partial<PersonCardModel> = {}): PersonCardModel => ({
  id: 'leo',
  name: 'Léo',
  avatar: undefined,
  presence: undefined,
  circle: 'CLOSE',
  precision: 'exact',
  updatedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  motion: undefined,
  distance: { kind: 'exact', meters: 1_100, walkingMinutes: 14 },
  actions: ['call', 'write', 'talkie', 'bring'],
  directions: 'https://www.google.com/maps/dir/?api=1&destination=48.86%2C2.33',
  overflow: ['shareMine', 'askExtend'],
  battery: undefined,
  listening: undefined,
  ...overrides,
});

const card = (calls: string[]) => (
  <UnifiedMapPersonCard
    language="fr"
    model={model()}
    now={Date.now()}
    handlers={{
      onCall: () => calls.push('call'),
      onWrite: () => calls.push('write'),
      talkie: { press: () => calls.push('talkie'), release: () => undefined },
      onBring: () => calls.push('bring'),
      onOverflow: (item) => calls.push(item),
      onAuthorizeLocation: () => calls.push('authorize'),
      onStep: (direction) => calls.push(direction),
      onDismiss: () => calls.push('dismiss'),
    }}
  />
);

const accessibleName = (element: Element): string => (element.getAttribute('aria-label') ?? element.textContent ?? '').trim();

describe('la fiche au clavier et au lecteur d’écran (#22715)', () => {
  test('elle annonce ses touches : ↑ ↓ pour la personne voisine, Échap pour refermer', async () => {
    const node = await mount(card([]));
    const section = node.querySelector('[data-unified-map-card="leo"]');
    expect(section?.getAttribute('aria-keyshortcuts')).toBe('ArrowUp ArrowDown Escape');
    expect(section?.getAttribute('aria-description')).toBe('↑ ↓ : personne voisine · Échap : refermer');
  });

  test('chaque action, ⋯ ouvert et lien d’itinéraire compris, est nommée ; hors de la grille d’actions, Tab les atteint toutes', async () => {
    const node = await mount(card([]));
    await click(node.querySelector<HTMLElement>('[data-unified-map-card="leo"] button[aria-label="Plus d’actions"]'));
    const buttons = [...node.querySelectorAll<HTMLElement>('[data-unified-map-card="leo"] button, [data-unified-map-card="leo"] a')];
    expect(buttons.length).toBeGreaterThanOrEqual(8);
    expect(buttons.filter((button) => accessibleName(button) === '').map((button) => button.outerHTML.slice(0, 120))).toEqual([]);
    expect(buttons.filter((button) => !button.hasAttribute('data-kit-action-hit') && button.tabIndex < 0).map(accessibleName)).toEqual([]);
  });

  test('la grille d’actions est un seul arrêt de Tab, que les flèches parcourent action par action', async () => {
    const node = await mount(card([]));
    const hits = [...node.querySelectorAll<HTMLElement>('[data-unified-map-card="leo"] [data-kit-action-hit]')];
    expect(hits.filter((hit) => hit.tabIndex === 0)).toHaveLength(1);
    act(() => hits[0]?.focus());
    const visited = [accessibleName(document.activeElement as Element)];
    for (const _ of hits.slice(1)) {
      await key(document.activeElement, 'ArrowRight');
      visited.push(accessibleName(document.activeElement as Element));
    }
    expect(visited).toEqual(hits.map(accessibleName));
  });

  test('↑ et ↓ dans la grille d’actions lui appartiennent : ils ne changent pas de personne', async () => {
    const calls: string[] = [];
    const node = await mount(card(calls));
    const first = node.querySelector<HTMLElement>('[data-unified-map-card="leo"] [data-kit-action-hit]');
    act(() => first?.focus());
    await key(document.activeElement, 'ArrowDown');
    await key(document.activeElement, 'ArrowUp');
    expect(calls).toEqual([]);
    await key(node.querySelector('[data-unified-map-card="leo"]'), 'ArrowDown');
    expect(calls).toEqual(['next']);
  });

  test('Échap referme d’abord ⋯, puis la fiche', async () => {
    const calls: string[] = [];
    const node = await mount(card(calls));
    await click(node.querySelector<HTMLElement>('[data-unified-map-card="leo"] button[aria-label="Plus d’actions"]'));
    const section = node.querySelector('[data-unified-map-card="leo"]');
    await key(section?.querySelector('[data-unified-map-card-more="shareMine"]') ?? null, 'Escape');
    expect(node.querySelector('[data-unified-map-card-more]')).toBeNull();
    expect(calls).toEqual([]);
    await key(section, 'Escape');
    expect(calls).toEqual(['dismiss']);
  });
});

const pointer = (target: Element | null, type: string, at: { readonly x: number; readonly y: number }) =>
  act(async () => {
    target?.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, pointerId: 7, pointerType: 'touch' }));
  });

const pull = async (target: Element | null, to: { readonly x: number; readonly y: number }, release = true) => {
  await pointer(target, 'pointerdown', { x: 100, y: 100 });
  await pointer(target, 'pointermove', to);
  if (release) await pointer(target, 'pointerup', to);
};

const row = (calls: string[]) => (
  <UnifiedMapCardRow rail={['leo']} selectedId="leo" width={390} onSettle={() => undefined} onDismiss={() => calls.push('dismiss')} renderCard={() => <div data-card="leo">Léo</div>} />
);

const cards = (node: Element) => node.querySelector<HTMLElement>('[data-unified-map-cards]');

describe('renvoyer les fiches au doigt (#22715)', () => {
  test('tirée vers le bas, la rangée suit le doigt et pâlit avec lui, sans rien décider', async () => {
    const calls: string[] = [];
    const node = await mount(row(calls));
    await pull(cards(node), { x: 102, y: 140 }, false);
    expect(cards(node)?.style.transform).toBe('translateY(40px)');
    expect(cards(node)?.style.opacity).toBe('0.8');
    expect(cards(node)?.style.transition).toBe('none');
    expect(calls).toEqual([]);
  });

  test('relâchée avant les trois quarts de sa course, elle revient sans effet', async () => {
    const calls: string[] = [];
    const node = await mount(row(calls));
    await pull(cards(node), { x: 100, y: 155 });
    expect(calls).toEqual([]);
    expect(cards(node)?.style.transform).toBe('');
  });

  test('au-delà, relâchée, elle rend la carte', async () => {
    const calls: string[] = [];
    const node = await mount(row(calls));
    await pull(cards(node), { x: 100, y: 165 });
    expect(calls).toEqual(['dismiss']);
  });

  test('un balayage surtout horizontal ne tire rien : il appartient au défilement des fiches', async () => {
    const calls: string[] = [];
    const node = await mount(row(calls));
    await pull(cards(node), { x: 200, y: 170 });
    expect(calls).toEqual([]);
  });

  test('« Réduire les animations » : le retour prend la recette réduite du kit, brève et sans ressort', async () => {
    restoreMotion = stubReducedMotion(true);
    const node = await mount(row([]));
    await pull(cards(node), { x: 100, y: 130 });
    expect(cards(node)?.style.transition).toContain('160ms');
    unmountAll();
    restoreMotion();
    restoreMotion = stubReducedMotion(false);
    const lively = await mount(row([]));
    await pull(cards(lively), { x: 100, y: 130 });
    expect(cards(lively)?.style.transition).toContain('360ms');
  });
});

const selfCard = (calls: string[]) => (
  <MapSelfCard
    language="fr"
    viewers={[]}
    faceOf={() => ({ avatar: undefined, presence: undefined, mood: undefined, ring: null })}
    located
    sharesBattery={false}
    fixedPoint={false}
    onViewer={() => undefined}
    onManage={() => undefined}
    onStopAll={() => undefined}
    onEnableLocation={() => undefined}
    onSettings={() => undefined}
    onClose={() => calls.push('close')}
  />
);

describe('replier ma fiche au doigt (#22715)', () => {
  test('tirer son en-tête vers le bas la fait suivre ; au-delà des trois quarts, elle se replie', async () => {
    const calls: string[] = [];
    const node = await mount(selfCard(calls));
    const header = node.querySelector('[data-map-self-header]');
    await pull(header, { x: 100, y: 130 }, false);
    expect(node.querySelector<HTMLElement>('[data-map-self-card]')?.style.transform).toBe('translateY(30px)');
    await pointer(header, 'pointerup', { x: 100, y: 130 });
    expect(calls).toEqual([]);
    await pull(header, { x: 100, y: 170 });
    expect(calls).toEqual(['close']);
  });
});

const memoryStorage = (): SafeStorage => {
  const entries = new Map<string, string>();
  return { getItem: (k) => entries.get(k) ?? null, setItem: (k, v) => void entries.set(k, v), removeItem: (k) => void entries.delete(k) };
};

const located = (userId: string, longitude: number): SharedLocation => ({
  userId,
  latitude: 48.85,
  longitude,
  precision: 'exact',
  radiusMeters: 10,
  circle: 'CLOSE',
  updatedAt: new Date(Date.now() - 20_000).toISOString(),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
});

const quietDeps = (items: readonly SharedLocation[]) => {
  const transport = (async () => ({ ok: true, data: { items } })) as unknown as HttpTransport;
  transport.request = (async () => ({ ok: true, status: 200, data: { items } })) as HttpTransport['request'];
  return { source: 'gateway' as const, transport };
};

const host = async (props: { readonly focusUserId?: string } = {}) => {
  const people = [located('u-awa', 2.351), located('u-leo', 2.352)];
  const store = createSharedLocationsStore();
  people.forEach((person) => store.getState().receive(person));
  const node = await mount(
    <SharedLocationsMap
      language="fr"
      store={store}
      deps={quietDeps(people)}
      watch={() => () => undefined}
      viewerId={null}
      sharing={null}
      locate={async () => null}
      preferences={createMapPreferences(memoryStorage())}
      initialView={{ center: { latitude: 48.85, longitude: 2.35 }, zoom: 15 }}
      {...(props.focusUserId === undefined ? {} : { focusUserId: props.focusUserId })}
    />,
  );
  await settle();
  return node;
};

describe('la carte au clavier (#22715)', () => {
  test('1, 2 et 3 choisissent l’affichage des publications, et la carte annonce ces touches', async () => {
    const node = await host();
    const surface = node.querySelector('[role="application"]');
    expect(surface?.getAttribute('aria-keyshortcuts')).toBe('1 2 3');
    await key(surface, '3');
    expect(node.querySelector('[data-unified-map-button="mode"]')?.getAttribute('data-unified-map-mode')).toBe('list');
    await key(surface, '2');
    expect(node.querySelector('[data-unified-map-button="mode"]')?.getAttribute('data-unified-map-mode')).toBe('pins');
  });

  test('une touche chiffrée avec un modificateur (⌘, Ctrl, Alt) reste au navigateur', async () => {
    const node = await host();
    const surface = node.querySelector('[role="application"]');
    await act(async () => {
      surface?.dispatchEvent(new KeyboardEvent('keydown', { key: '3', ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(node.querySelector('[data-unified-map-button="mode"]')?.getAttribute('data-unified-map-mode')).toBe('density');
  });

  test('↓ sur une fiche passe à la personne suivante, et le focus suit sa fiche', async () => {
    const node = await host({ focusUserId: 'u-awa' });
    act(() => node.querySelector<HTMLElement>('[data-unified-map-card="u-awa"]')?.focus());
    await key(document.activeElement, 'ArrowDown');
    await settle();
    expect(document.activeElement?.getAttribute('data-unified-map-card')).toBe('u-leo');
  });

  test('tirer les fiches vers le bas les renvoie : la personne n’est plus choisie, la carte reste', async () => {
    const node = await host({ focusUserId: 'u-awa' });
    await pull(node.querySelector('[data-unified-map-cards]'), { x: 100, y: 170 });
    await settle();
    expect(node.querySelector('[data-unified-map-cards]')).toBeNull();
    expect(node.querySelector('[data-shared-location-pin="u-awa"]')).not.toBeNull();
  });
});
