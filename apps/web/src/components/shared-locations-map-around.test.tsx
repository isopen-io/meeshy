import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { createStore } from 'zustand/vanilla';

import type { HttpRequest, HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { RELATION_LINKS_QUERY_KEY, type RelationLink } from '@/lib/api/relations';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { EMPTY_ROSTER, type SharedLocationRoster } from '@/lib/shared-locations/shared-location-roster';
import type { SharedLocationSharingCenter, SharedLocationSharingState } from '@/lib/shared-locations/shared-location-sharing';
import { createSharedLocationsStore } from '@/lib/shared-locations/shared-locations-live';
import { screenPoint } from '@/lib/map/slippy';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SharedLocationsMap } from './shared-locations-map';

/**
 * **LA CARTE, AU-DELÀ DES PERSONNES** (#21566 à #21569, iso iOS 8af4d076cb) — les publications proches (densité par
 * défaut, épingles sur une vue serrée, liste de la plus proche à la plus lointaine), ma position qui ouvre ma fiche
 * (« Qui me voit », nommé, décoré, son cercle), la roue qui ouvre mes réglages par-dessus la carte, et l'ouverture
 * depuis mon profil qui centre sur moi et ouvre la feuille de partage — mes cercles d'Ami au Sang sans destinataire.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  appQueryClient.clear();
});

const ADA = 'a'.repeat(24);
const BOB = 'b'.repeat(24);
const CYD = 'c'.repeat(24);
const DAN = 'd'.repeat(24);

const publication = (id: string, type: 'POST' | 'REEL' | 'STORY', longitude: number, distanceMeters: number) => ({
  id,
  type,
  createdAt: '2026-12-01T00:00:00.000Z',
  content: `texte ${id}`,
  author: { id: ADA, username: 'ada', displayName: 'Ada Lovelace' },
  geoPoint: { type: 'Point', coordinates: [longitude, 48.85] },
  distanceMeters,
});

function aroundDeps({ cells = [], posts = [] }: { readonly cells?: readonly unknown[]; readonly posts?: readonly unknown[] } = {}) {
  const requests: HttpRequest[] = [];
  const transport = (async () => ({ ok: true, data: [] })) as unknown as HttpTransport;
  transport.request = (async (request: HttpRequest) => {
    requests.push(request);
    if (request.path.includes('/posts/nearby/density')) return { ok: true, status: 200, data: cells };
    if (request.path.includes('scope=nearby')) return { ok: true, status: 200, data: posts };
    return { ok: true, status: 200, data: [] };
  }) as HttpTransport['request'];
  return { deps: { source: 'gateway' as const, transport }, requests };
}

function quietDeps() {
  const transport = (async () => ({ ok: true, data: { items: [] } })) as unknown as HttpTransport;
  transport.request = (async () => ({ ok: true, status: 200, data: { items: [] } })) as HttpTransport['request'];
  return { source: 'gateway' as const, transport };
}

function sharingOf(roster: SharedLocationRoster): SharedLocationSharingCenter {
  const store = createStore<SharedLocationSharingState>(() => ({ roster, busy: false }));
  return {
    store,
    entry: (userId) => store.getState().roster.entries[userId] ?? null,
    showsRow: () => true,
    share: async () => null,
    stopSharing: async () => null,
    reconcile: async () => undefined,
    refresh: () => undefined,
    sync: async () => undefined,
    abandon: () => undefined,
  };
}

const link = (userId: string, effectiveLevel: RelationLevel): RelationLink => ({
  userId,
  effectiveLevel,
  grantedByMe: effectiveLevel,
  since: null,
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor: null,
});

const nameInConversations = (people: readonly { readonly id: string; readonly displayName: string }[]) =>
  appQueryClient.setQueryData(['conversations'], {
    pages: [{ conversations: [{ participants: people.map((user) => ({ user: { ...user, username: user.displayName.toLowerCase() } })) }] }],
  });

const near = { center: { latitude: 48.85, longitude: 2.35 }, zoom: 15 };
const wide = { center: { latitude: 48.85, longitude: 2.35 }, zoom: 9 };
const here = async () => ({ fix: { latitude: 48.85, longitude: 2.35, accuracy: 20 }, at: Date.now() });
const nowhere = async () => null;

const map = (props: {
  readonly view?: typeof near;
  readonly around?: ReturnType<typeof aroundDeps>['deps'];
  readonly sharing?: SharedLocationSharingCenter;
  readonly locate?: typeof here;
  readonly openSharing?: boolean;
  readonly opened?: string[];
}) => (
  <SharedLocationsMap
    language="fr"
    store={createSharedLocationsStore()}
    deps={quietDeps()}
    aroundDeps={props.around ?? aroundDeps().deps}
    watch={() => () => undefined}
    initialView={props.view ?? near}
    viewerId={null}
    sharing={props.sharing ?? sharingOf(EMPTY_ROSTER)}
    locate={props.locate ?? nowhere}
    openSharing={props.openSharing ?? false}
    open={(url) => props.opened?.push(url)}
  />
);

const click = (node: Element | null) => act(async () => (node as HTMLElement | null)?.click());

describe('les publications sur la carte (#21566)', () => {
  test('la densité est le mode par défaut : une cellule sous le seuil se peint neutre, une cellule typée se peint', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.85, cellLng: 2.35, count: 1 }, { cellLat: 48.86, cellLng: 2.36, count: 6, byType: { POST: 4, REEL: 2 } }] });
    const node = await mount(map({ view: wide, around: deps }));
    await settle();
    expect(node.querySelector('[data-map-publication-mode="density"]')).not.toBeNull();
    expect([...node.querySelectorAll('[data-map-density-cell]')].map((cell) => cell.getAttribute('data-map-density-cell')).sort()).toEqual(['neutral', 'typed']);
  });

  test('vue large (> 5 km) : la densité seule, aucune page de publications demandée', async () => {
    const { deps, requests } = aroundDeps({ posts: [publication('p1', 'POST', 2.35, 10)] });
    const node = await mount(map({ view: wide, around: deps }));
    await settle();
    expect(requests.some((request) => request.path.includes('scope=nearby'))).toBe(false);
    expect(node.querySelector('[data-map-publication-pin]')).toBeNull();
  });

  test('vue serrée (≤ 5 km) : les épingles par-dessus la densité, et toucher l’une ouvre sa publication', async () => {
    const { deps } = aroundDeps({ posts: [publication('p1', 'REEL', 2.35, 10)] });
    const opened: string[] = [];
    const node = await mount(map({ around: deps, opened }));
    await settle();
    const pin = node.querySelector('[data-map-publication-pin="p1"]');
    expect(pin?.getAttribute('aria-label')).toBe('Réel de Ada Lovelace');
    await click(pin);
    expect(opened).toEqual(['/reel/p1']);
  });

  test('en mode liste, les publications du cadre de la plus proche à la plus lointaine, chacune ouvrable', async () => {
    const { deps } = aroundDeps({ posts: [publication('loin', 'POST', 2.36, 700), publication('pres', 'STORY', 2.3501, 8)] });
    const opened: string[] = [];
    const node = await mount(map({ around: deps, opened }));
    await settle();
    await click(node.querySelector('[data-map-publication-mode-option="list"]'));
    const rows = [...node.querySelectorAll('[data-map-publication-row]')].map((row) => row.getAttribute('data-map-publication-row'));
    expect(rows).toEqual(['pres', 'loin']);
    expect(node.querySelector('[data-map-publication-pin]')).toBeNull();
    await click(node.querySelector('[data-map-publication-row="loin"]'));
    expect(opened).toEqual(['/post/loin']);
  });

  test('en mode liste sur une vue large (#21600), les publications du cadre se chargent quand même, la plus proche d’abord', async () => {
    const { deps, requests } = aroundDeps({ posts: [publication('loin', 'POST', 2.9, 40_000), publication('pres', 'REEL', 2.36, 700)] });
    const node = await mount(map({ view: wide, around: deps }));
    await settle();
    await click(node.querySelector('[data-map-publication-mode-option="list"]'));
    await settle();
    expect(requests.some((request) => request.path.includes('scope=nearby'))).toBe(true);
    expect([...node.querySelectorAll('[data-map-publication-row]')].map((row) => row.getAttribute('data-map-publication-row'))).toEqual(['pres', 'loin']);
  });
});

const tapAt = (node: Element, at: { readonly x: number; readonly y: number }) =>
  act(async () => {
    const surface = node.querySelector('[role="application"]');
    surface?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: at.x, clientY: at.y, pointerId: 1 }));
    surface?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: at.x, clientY: at.y, pointerId: 1 }));
  });

const sheetRows = () => [...document.querySelectorAll('[data-map-zone-sheet] [data-map-publication-row]')].map((row) => row.getAttribute('data-map-publication-row'));

describe('une zone de densité se touche (#21598)', () => {
  test('toucher une zone servie SANS compte ouvre quand même la liste de ses publications, celles de sa cellule seulement', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.88, cellLng: 2.4, count: 1 }], posts: [publication('dedans', 'POST', 2.41, 900), publication('dehors', 'POST', 2.7, 9_000)] });
    const node = await mount(map({ view: { center: { latitude: 48.9, longitude: 2.4 }, zoom: 12 }, around: deps }));
    await settle();
    const at = screenPoint({ latitude: 48.88, longitude: 2.4 }, { center: { latitude: 48.9, longitude: 2.4 }, zoom: 12, width: 360, height: 480 });
    await tapAt(node, at);
    await settle();
    expect(document.querySelector('[data-map-zone-sheet]')).not.toBeNull();
    expect(sheetRows()).toEqual(['dedans']);
  });

  test('toucher la carte hors de toute zone n’ouvre rien', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.88, cellLng: 2.4, count: 1 }] });
    const node = await mount(map({ view: { center: { latitude: 48.9, longitude: 2.4 }, zoom: 12 }, around: deps }));
    await settle();
    await tapAt(node, { x: 2, y: 2 });
    expect(document.querySelector('[data-map-zone-sheet]')).toBeNull();
  });
});

describe('le mode épingles (#21599)', () => {
  const cells = [
    { cellLat: 49, cellLng: 2, count: 1 },
    { cellLat: 48, cellLng: 2, count: 7, byType: { POST: 2, REEL: 4, STORY: 1 } },
    { cellLat: 48, cellLng: 3, count: 2, byType: { POST: 2, REEL: 0, STORY: 0 } },
  ];

  test('vue large : jamais de nappe, une épingle par zone avec son nombre, la plus fournie d’abord', async () => {
    const { deps } = aroundDeps({ cells });
    const node = await mount(map({ view: { center: { latitude: 48.5, longitude: 2.5 }, zoom: 7 }, around: deps }));
    await settle();
    await click(node.querySelector('[data-map-publication-mode-option="pins"]'));
    await settle();
    expect(node.querySelector('[data-map-density-cell]')).toBeNull();
    const pins = [...node.querySelectorAll('[data-map-zone-pin]')];
    expect(pins.map((pin) => pin.textContent)).toEqual(['7', '2', '']);
    expect(pins[0]?.getAttribute('aria-label')).toBe('7 publications dans cette zone');
    expect(pins[2]?.getAttribute('aria-label')).toBe('Des publications dans cette zone');
  });

  test('toucher une épingle de zone ouvre la liste de la zone', async () => {
    const { deps } = aroundDeps({ cells, posts: [publication('ici', 'REEL', 2.1, 500)] });
    const node = await mount(map({ view: { center: { latitude: 48.5, longitude: 2.5 }, zoom: 7 }, around: deps }));
    await settle();
    await click(node.querySelector('[data-map-publication-mode-option="pins"]'));
    await settle();
    await click(node.querySelector('[data-map-zone-pin="48,2"]'));
    await settle();
    expect(document.querySelector('[data-map-zone-sheet]')).not.toBeNull();
  });

  test('vue serrée : les épingles une à une, et toujours aucune nappe', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.85, cellLng: 2.35, count: 1 }], posts: [publication('p1', 'POST', 2.35, 10)] });
    const node = await mount(map({ around: deps }));
    await settle();
    await click(node.querySelector('[data-map-publication-mode-option="pins"]'));
    await settle();
    expect(node.querySelector('[data-map-density-cell]')).toBeNull();
    expect(node.querySelector('[data-map-publication-pin="p1"]')).not.toBeNull();
    expect(node.querySelector('[data-map-zone-pin]')).toBeNull();
  });
});

describe('le libellé de partage (#21624)', () => {
  test('la carte ne prétend plus que le web ne partage pas la position : il l’émet, la feuille le fait', async () => {
    const node = await mount(map({}));
    await settle();
    expect(node.textContent).not.toContain('ne partage pas votre position');
  });
});

describe('ma position sur la carte (#21568, #21569)', () => {
  const roster: SharedLocationRoster = { ...EMPTY_ROSTER, entries: { [ADA]: { precision: 'neighborhood', until: Date.now() + 3_600_000 } } };

  test('sans position connue du navigateur, aucun point « moi » n’est fabriqué', async () => {
    const node = await mount(map({}));
    await settle();
    expect(node.querySelector('[data-map-self-pin]')).toBeNull();
  });

  test('toucher ma position ouvre ma fiche : « Qui me voit » nomme chaque destinataire, sa précision et son cercle', async () => {
    nameInConversations([{ id: ADA, displayName: 'Ada Lovelace' }]);
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link(ADA, 'CLOSE')]);
    const node = await mount(map({ sharing: sharingOf(roster), locate: here }));
    await settle();
    await click(node.querySelector('[data-map-self-pin] button'));
    const card = node.querySelector('[data-map-self-card]');
    expect(card?.textContent).toContain('Qui me voit');
    const row = card?.querySelector(`[data-map-self-viewer="${ADA}"]`);
    expect(row?.textContent).toContain('Ada Lovelace');
    expect(row?.textContent).not.toContain('Quelqu’un');
    expect(row?.textContent).toContain('un quartier près');
    expect(row?.getAttribute('data-map-self-viewer-circle')).toBe('CLOSE');
  });

  test('toucher une personne de « Qui me voit » ouvre le réglage du partage avec elle seule', async () => {
    nameInConversations([{ id: ADA, displayName: 'Ada Lovelace' }]);
    const node = await mount(map({ sharing: sharingOf(roster), locate: here }));
    await settle();
    await click(node.querySelector('[data-map-self-pin] button'));
    await click(node.querySelector(`[data-map-self-viewer="${ADA}"] button`));
    const sheet = document.querySelector('[data-map-share-sheet]');
    expect([...(sheet?.querySelectorAll('[data-map-share-candidate]') ?? [])].map((row) => row.getAttribute('data-map-share-candidate'))).toEqual([ADA]);
  });

  test('la roue ouvre mes réglages par-dessus la carte, sans la quitter', async () => {
    const node = await mount(map({ locate: here }));
    await settle();
    await click(node.querySelector('[data-map-self-pin] button'));
    await click(node.querySelector('[data-map-self-settings]'));
    expect(document.querySelector('[data-map-self-settings-sheet]')).not.toBeNull();
    expect(node.querySelector('[data-map-self-card]')).not.toBeNull();
  });
});

describe('ouverte depuis « Ma position » de mon profil (#21567)', () => {
  test('personne ne me voit : la feuille de partage s’ouvre sur mes cercles d’Ami au Sang, du plus proche au moins proche', async () => {
    nameInConversations([
      { id: ADA, displayName: 'Ada' },
      { id: BOB, displayName: 'Bob' },
      { id: CYD, displayName: 'Cyd' },
      { id: DAN, displayName: 'Dan' },
    ]);
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link(ADA, 'FRIEND'), link(BOB, 'BLOOD'), link(CYD, 'ACQUAINTANCE'), link(DAN, 'CLOSE')]);
    await mount(map({ openSharing: true, locate: here }));
    await settle();
    const sheet = document.querySelector('[data-map-share-sheet]');
    expect([...(sheet?.querySelectorAll('[data-map-share-candidate]') ?? [])].map((row) => row.getAttribute('data-map-share-candidate'))).toEqual([BOB, DAN, ADA]);
  });

  test('ma position connue : la carte vient sur moi et ma fiche est ouverte sous la feuille', async () => {
    const node = await mount(map({ view: wide, openSharing: true, locate: here }));
    await settle();
    expect(node.querySelector('[data-map-self-pin]')).not.toBeNull();
    expect(node.querySelector('[data-map-self-card]')).not.toBeNull();
  });

  test('ma position inconnue : la feuille s’ouvre quand même, sans point « moi » fabriqué', async () => {
    const node = await mount(map({ openSharing: true }));
    await settle();
    expect(document.querySelector('[data-map-share-sheet]')).not.toBeNull();
    expect(node.querySelector('[data-map-self-pin]')).toBeNull();
  });
});
