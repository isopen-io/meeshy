import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { HttpRequest, HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { screenPoint } from '@/lib/map/slippy';
import { createMapPreferences } from '@/lib/map/unified-map-preferences';
import { createSharedLocationsStore } from '@/lib/shared-locations/shared-locations-live';
import type { SafeStorage } from '@/lib/storage';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { simulateLayout } from '@/test-support/simulated-layout';

import { SharedLocationsMap } from './shared-locations-map';

/**
 * **LA FEUILLE D'UNE ZONE NOMME LE LIEU, ET DEVIENT UN PANNEAU SUR GRAND ÉCRAN** (#22714, parité avec #22641 et #22663
 * d'iOS) — son titre est le lieu que la passerelle sert pour ses publications, sinon son type dominant ; quand la place
 * le permet, elle s'ouvre en panneau de 360 à droite de la carte, qui reste manipulable, et la règle se rejoue au
 * redimensionnement.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle } = createActMounter();
const restores: Array<() => void> = [];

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
  restores.splice(0).reverse().forEach((restore) => restore());
});

const CELL = { cellLat: 48.88, cellLng: 2.4, count: 8, byType: { POST: 1, REEL: 6, STORY: 1 } };
const CENTER = { latitude: 48.9, longitude: 2.4 };
const ZOOM = 12;

const publication = (id: string, originCity: string | null) => ({
  id,
  type: 'REEL',
  createdAt: '2026-12-01T00:00:00.000Z',
  content: `texte ${id}`,
  author: { id: 'a'.repeat(24), username: 'ada', displayName: 'Ada Lovelace' },
  geoPoint: { type: 'Point', coordinates: [2.401, 48.881] },
  distanceMeters: 900,
  ...(originCity === null ? {} : { originCity }),
});

const aroundDeps = (posts: readonly unknown[]) => {
  const transport = (async () => ({ ok: true, data: [] })) as unknown as HttpTransport;
  transport.request = (async (request: HttpRequest) => {
    if (request.path.includes('/posts/nearby/density')) return { ok: true, status: 200, data: [CELL] };
    if (request.path.includes('scope=nearby')) return { ok: true, status: 200, data: posts };
    return { ok: true, status: 200, data: [] };
  }) as HttpTransport['request'];
  return { source: 'gateway' as const, transport };
};

const quietDeps = () => {
  const transport = (async () => ({ ok: true, data: { items: [] } })) as unknown as HttpTransport;
  transport.request = (async () => ({ ok: true, status: 200, data: { items: [] } })) as HttpTransport['request'];
  return { source: 'gateway' as const, transport };
};

const memoryStorage = (): SafeStorage => {
  const entries = new Map<string, string>();
  return { getItem: (k) => entries.get(k) ?? null, setItem: (k, v) => void entries.set(k, v), removeItem: (k) => void entries.delete(k) };
};

const map = (posts: readonly unknown[]) => (
  <SharedLocationsMap
    language="fr"
    store={createSharedLocationsStore()}
    preferences={createMapPreferences(memoryStorage())}
    deps={quietDeps()}
    aroundDeps={aroundDeps(posts)}
    watch={() => () => undefined}
    initialView={{ center: CENTER, zoom: ZOOM }}
    viewerId={null}
    sharing={null}
    locate={async () => null}
  />
);

const tapZone = (node: Element, size: { readonly width: number; readonly height: number }) =>
  act(async () => {
    const at = screenPoint({ latitude: CELL.cellLat, longitude: CELL.cellLng }, { center: CENTER, zoom: ZOOM, ...size });
    const surface = node.querySelector('[role="application"]');
    surface?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: at.x, clientY: at.y, pointerId: 1 }));
    surface?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: at.x, clientY: at.y, pointerId: 1 }));
  });

const zone = () => document.querySelector<HTMLElement>('[data-map-zone-sheet]');
const title = () => zone()?.querySelector('[data-sheet-title]')?.textContent ?? null;

describe('le titre de la feuille d’une zone (#22714)', () => {
  test('il nomme le lieu que la passerelle sert pour ses publications, et dit son type dominant dessous', async () => {
    const node = await mount(map([publication('dedans', 'Montmartre')]));
    await settle();
    await tapZone(node, { width: 360, height: 480 });
    await settle();
    expect(title()).toBe('Montmartre');
    expect(zone()?.querySelector('[data-map-zone-headline]')?.textContent).toBe('surtout des réels');
  });

  test('sans lieu servi, le type dominant devient le titre et n’est pas redit', async () => {
    const node = await mount(map([publication('dedans', null)]));
    await settle();
    await tapZone(node, { width: 360, height: 480 });
    await settle();
    expect(title()).toBe('surtout des réels');
    expect(zone()?.querySelector('[data-map-zone-headline]')).toBeNull();
  });
});

/** Une scène qu'on peut redimensionner : la taille mesurée, et l'observateur que l'hôte pose pour la suivre. */
const resizableStage = (initial: { readonly width: number; readonly height: number }) => {
  const layout = { ...initial };
  const observers: Array<() => void> = [];
  restores.push(simulateLayout(layout));
  restores.push(
    stubGlobal(
      globalThis,
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe(): void {}
        disconnect(): void {}
      },
    ),
  );
  return {
    resize: (next: { readonly width: number; readonly height: number }) =>
      act(async () => {
        Object.assign(layout, next);
        observers.forEach((notify) => notify());
      }),
  };
};

describe('sur grand écran, un panneau à droite de la carte (#22714)', () => {
  test('assez large, la zone s’ouvre en panneau, sans voile : la carte reste manipulable à côté', async () => {
    resizableStage({ width: 1_280, height: 800 });
    const node = await mount(map([publication('dedans', 'Montmartre')]));
    await settle();
    await tapZone(node, { width: 1_280, height: 800 });
    await settle();
    expect(zone()?.getAttribute('data-map-zone-placement')).toBe('panel');
    expect(zone()?.tagName).toBe('ASIDE');
    expect(document.querySelector('dialog[open]')).toBeNull();
    expect(title()).toBe('Montmartre');
    const surface = node.querySelector('[role="application"]');
    const before = node.querySelector('[data-shared-locations]')?.getAttribute('data-map-center');
    await act(async () => {
      surface?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    });
    expect(node.querySelector('[data-shared-locations]')?.getAttribute('data-map-center')).not.toBe(before);
    expect(zone()).not.toBeNull();
  });

  test('Échap et son bouton de fermeture referment le panneau', async () => {
    resizableStage({ width: 1_280, height: 800 });
    const node = await mount(map([]));
    await settle();
    await tapZone(node, { width: 1_280, height: 800 });
    await settle();
    await act(async () => {
      zone()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(zone()).toBeNull();
    await tapZone(node, { width: 1_280, height: 800 });
    await settle();
    await act(async () => zone()?.querySelector<HTMLButtonElement>('button[aria-label="Fermer la zone"]')?.click());
    expect(zone()).toBeNull();
  });

  test('la règle se rejoue au redimensionnement : rétrécie, la zone ouverte redevient une feuille', async () => {
    const stage = resizableStage({ width: 1_280, height: 800 });
    const node = await mount(map([publication('dedans', 'Montmartre')]));
    await settle();
    await tapZone(node, { width: 1_280, height: 800 });
    await settle();
    expect(zone()?.getAttribute('data-map-zone-placement')).toBe('panel');
    await stage.resize({ width: 800, height: 800 });
    await settle();
    expect(zone()?.getAttribute('data-map-zone-placement')).toBe('sheet');
    expect(title()).toBe('Montmartre');
  });

  test('un panneau ne paraît que si la carte garde 360 à côté de la colonne et de lui : à 1 000, une feuille', async () => {
    resizableStage({ width: 1_000, height: 800 });
    const node = await mount(map([]));
    await settle();
    await tapZone(node, { width: 1_000, height: 800 });
    await settle();
    expect(zone()?.getAttribute('data-map-zone-placement')).toBe('sheet');
  });
});
