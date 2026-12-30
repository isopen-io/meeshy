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
import { createMapPreferences } from '@/lib/map/unified-map-preferences';
import type { SharedLocation } from '@/lib/api/shared-locations';
import type { SafeStorage } from '@/lib/storage';
import type { LocationEngine } from '@/lib/view/use-location-request';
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
const { mount, unmountAll, settle, type } = createActMounter();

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

function quietDeps(items: readonly unknown[] = []) {
  const transport = (async () => ({ ok: true, data: { items } })) as unknown as HttpTransport;
  transport.request = (async () => ({ ok: true, status: 200, data: { items } })) as HttpTransport['request'];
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

const memoryStorage = (): SafeStorage => {
  const entries = new Map<string, string>();
  return { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => void entries.set(key, value), removeItem: (key) => void entries.delete(key) };
};

const located = (userId: string): SharedLocation => ({
  userId,
  latitude: 48.851,
  longitude: 2.351,
  precision: 'exact',
  radiusMeters: 10,
  circle: 'CLOSE',
  updatedAt: new Date(Date.now() - 1000).toISOString(),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
});

const map = (props: {
  readonly view?: typeof near;
  readonly around?: ReturnType<typeof aroundDeps>['deps'];
  readonly sharing?: SharedLocationSharingCenter;
  readonly locate?: typeof here;
  readonly openSharing?: boolean;
  readonly opened?: string[];
  readonly storage?: SafeStorage;
  readonly people?: readonly SharedLocation[];
  readonly engine?: LocationEngine;
  readonly deps?: ReturnType<typeof quietDeps>;
}) => (
  <SharedLocationsMap
    language="fr"
    store={(() => {
      const store = createSharedLocationsStore();
      (props.people ?? []).forEach((location) => store.getState().receive(location));
      return store;
    })()}
    preferences={createMapPreferences(props.storage ?? memoryStorage())}
    {...(props.engine === undefined ? {} : { locationEngine: props.engine })}
    deps={props.deps ?? quietDeps(props.people ?? [])}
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
const modeButton = (node: Element) => node.querySelector('[data-unified-map-button="mode"]');
/** Le bouton d'affichage tourne : densité → épingles → liste. */
const cycleTo = async (node: Element, mode: 'pins' | 'list') => {
  await click(modeButton(node));
  if (mode === 'list') await click(modeButton(node));
  await settle();
};

describe('les publications sur la carte (#21566)', () => {
  test('la densité est le mode par défaut : une cellule sous le seuil se peint neutre, une cellule typée se peint', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.85, cellLng: 2.35, count: 1 }, { cellLat: 48.86, cellLng: 2.36, count: 6, byType: { POST: 4, REEL: 2 } }] });
    const node = await mount(map({ view: wide, around: deps }));
    await settle();
    expect(node.querySelector('[data-unified-map-mode="density"]')).not.toBeNull();
    expect([...node.querySelectorAll('[data-map-density-cell]')].map((cell) => cell.getAttribute('data-map-density-cell')).sort()).toEqual(['neutral', 'typed']);
  });

  test('vue large (> 5 km) : la densité seule, aucune page de publications demandée', async () => {
    const { deps, requests } = aroundDeps({ posts: [publication('p1', 'POST', 2.35, 10)] });
    const node = await mount(map({ view: wide, around: deps }));
    await settle();
    expect(requests.some((request) => request.path.includes('scope=nearby'))).toBe(false);
    expect(node.querySelector('[data-map-publication-pin]')).toBeNull();
  });

  test('vue serrée (≤ 5 km) : les épingles par-dessus la densité, nommées par leur type sans leur auteur (P4), et toucher l’une ouvre sa publication', async () => {
    const { deps } = aroundDeps({ posts: [publication('p1', 'REEL', 2.35, 10)] });
    const opened: string[] = [];
    const node = await mount(map({ around: deps, opened }));
    await settle();
    const pin = node.querySelector('[data-map-publication-pin="p1"]');
    expect(pin?.getAttribute('aria-label')).toBe('Réel');
    expect(pin?.getAttribute('aria-label')).not.toContain('Ada');
    await click(pin);
    expect(opened).toEqual(['/reel/p1']);
  });

  test('en mode liste, les publications du cadre de la plus proche à la plus lointaine, chacune ouvrable', async () => {
    const { deps } = aroundDeps({ posts: [publication('loin', 'POST', 2.36, 700), publication('pres', 'STORY', 2.3501, 8)] });
    const opened: string[] = [];
    const node = await mount(map({ around: deps, opened }));
    await settle();
    await cycleTo(node, 'list');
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
    await cycleTo(node, 'list');
    expect(requests.some((request) => request.path.includes('scope=nearby'))).toBe(true);
    expect([...node.querySelectorAll('[data-map-publication-row]')].map((row) => row.getAttribute('data-map-publication-row'))).toEqual(['pres', 'loin']);
  });
});

describe('les zones peintes en liste, pour un lecteur d’écran et le clavier (#21626)', () => {
  const zoneRows = (node: Element) => [...node.querySelectorAll<HTMLElement>('[data-map-zone-row]')];

  test('en Liste, les zones précèdent les publications : la plus fournie d’abord, celle sans compte en dernier, chacune un bouton de 44 px', async () => {
    const { deps } = aroundDeps({
      cells: [
        { cellLat: 48.87, cellLng: 2.37, count: 1 },
        { cellLat: 48.86, cellLng: 2.36, count: 4, byType: { POST: 2, REEL: 2, STORY: 0 } },
        { cellLat: 48.85, cellLng: 2.35, count: 8, byType: { POST: 1, REEL: 6, STORY: 1 } },
      ],
      posts: [publication('pres', 'POST', 2.3501, 8)],
    });
    const node = await mount(map({ around: deps }));
    await settle();
    await cycleTo(node, 'list');
    expect(zoneRows(node).map((row) => row.textContent)).toEqual([
      '8 publications dans cette zonesurtout des réels',
      '4 publications dans cette zonePosts et Réels',
      'Des publications dans cette zone',
    ]);
    expect(zoneRows(node).every((row) => row.tagName === 'BUTTON' && row.className.includes('min-h-[44px]') && row.className.includes('focus-visible:outline-2'))).toBe(true);
    const list = node.querySelector('[data-map-zone-list]');
    expect(document.getElementById(list?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Zones de publications');
    const next = node.querySelector('[data-map-publications-list]');
    expect(next !== null && Boolean((list?.compareDocumentPosition(next) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  test('une ligne ouvre la feuille que le halo ouvre au doigt', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.85, cellLng: 2.35, count: 4, byType: { POST: 4, REEL: 0, STORY: 0 } }] });
    const node = await mount(map({ around: deps }));
    await settle();
    await cycleTo(node, 'list');
    expect(node.querySelector('[data-map-publications-list]')).toBeNull();
    await click(zoneRows(node)[0] ?? null);
    await settle();
    expect(document.querySelector('[data-map-zone-sheet]')).not.toBeNull();
  });

  test('ma position connue : la zone dit à quelle distance de moi elle se trouve, comme sur iPhone', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.86, cellLng: 2.35, count: 4, byType: { POST: 4, REEL: 0, STORY: 0 } }] });
    const node = await mount(map({ around: deps, locate: here }));
    await settle();
    await click(node.querySelector('[data-unified-map-button="locate"]'));
    await settle();
    await cycleTo(node, 'list');
    expect(zoneRows(node)[0]?.textContent?.replace(/\s/gu, ' ')).toContain('surtout des posts · 1,1 km de moi');
  });

  test('un type éteint quitte la liste comme il quitte la carte', async () => {
    const { deps } = aroundDeps({
      cells: [
        { cellLat: 48.86, cellLng: 2.36, count: 9, byType: { POST: 1, REEL: 8, STORY: 0 } },
        { cellLat: 48.87, cellLng: 2.37, count: 3, byType: { POST: 0, REEL: 3, STORY: 0 } },
      ],
    });
    const node = await mount(map({ around: deps }));
    await settle();
    await cycleTo(node, 'list');
    await click(node.querySelector('[data-unified-map-chip="REEL"]'));
    await settle();
    expect(zoneRows(node).map((row) => row.textContent)).toEqual(['1 publication dans cette zonesurtout des posts']);
  });

  test('sans cellule peinte ou sous une recherche : aucune liste de zones', async () => {
    const bare = await mount(map({ around: aroundDeps({ posts: [publication('pres', 'POST', 2.3501, 8)] }).deps }));
    await settle();
    await cycleTo(bare, 'list');
    expect(bare.querySelector('[data-map-zone-list]')).toBeNull();
    expect(bare.querySelector('[data-map-publications-list]')).not.toBeNull();
    await unmountAll();
    appQueryClient.clear();

    const node = await mount(map({ around: aroundDeps({ cells: [{ cellLat: 48.85, cellLng: 2.35, count: 4, byType: { POST: 4, REEL: 0, STORY: 0 } }] }).deps }));
    await settle();
    await cycleTo(node, 'list');
    expect(node.querySelector('[data-map-zone-list]')).not.toBeNull();
    await click(node.querySelector('[data-unified-map-search-open]'));
    type(node, '[data-unified-map-search-input]', 'marché');
    await settle();
    expect(node.querySelector('[data-map-zone-list]')).toBeNull();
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

  test('une zone dont la page revient vide ne dit pas « rien ici » (#21420)', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.88, cellLng: 2.4, count: 1 }], posts: [] });
    const node = await mount(map({ view: { center: { latitude: 48.9, longitude: 2.4 }, zoom: 12 }, around: deps }));
    await settle();
    await tapAt(node, screenPoint({ latitude: 48.88, longitude: 2.4 }, { center: { latitude: 48.9, longitude: 2.4 }, zoom: 12, width: 360, height: 480 }));
    await settle();
    expect(document.querySelector('[data-map-zone-sheet]')?.textContent ?? '').not.toContain('Aucune publication');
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
    await cycleTo(node, 'pins');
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
    await cycleTo(node, 'pins');
    await click(node.querySelector('[data-map-zone-pin="48,2"]'));
    await settle();
    expect(document.querySelector('[data-map-zone-sheet]')).not.toBeNull();
  });

  test('vue serrée : les épingles une à une, et toujours aucune nappe', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.85, cellLng: 2.35, count: 1 }], posts: [publication('p1', 'POST', 2.35, 10)] });
    const node = await mount(map({ around: deps }));
    await settle();
    await cycleTo(node, 'pins');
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

  test('la feuille reçoit l’identifiant de chacun, et ses puces : Connaissances n’y paraît pas, la loi ne la sert pas (#22735)', async () => {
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
    expect(sheet?.querySelector(`[data-map-share-candidate="${ADA}"]`)?.textContent).toContain('@ada');
    expect([...(sheet?.querySelectorAll('[data-map-share-chip]') ?? [])].map((chip) => chip.getAttribute('data-map-share-chip'))).toEqual(['all', 'blood', 'close', 'friends']);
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

describe('la carte unifiée : focus, filtre, fond et ma position (#22651)', () => {
  const typed = [{ cellLat: 48.86, cellLng: 2.36, count: 6, byType: { POST: 0, REEL: 6, STORY: 0 } }, { cellLat: 48.84, cellLng: 2.34, count: 3, byType: { POST: 3, REEL: 0, STORY: 0 } }];

  test('éteindre « Réels » retire leur nappe et leurs épingles ; le dernier type allumé ne s’éteint pas', async () => {
    const { deps } = aroundDeps({ cells: typed, posts: [publication('r1', 'REEL', 2.35, 10), publication('p1', 'POST', 2.3501, 12)] });
    const node = await mount(map({ around: deps }));
    await settle();
    expect(node.querySelectorAll('[data-map-density-cell]').length).toBe(2);
    await click(node.querySelector('[data-unified-map-chip="REEL"]'));
    expect(node.querySelectorAll('[data-map-density-cell]').length).toBe(1);
    expect(node.querySelector('[data-map-publication-pin="r1"]')).toBeNull();
    expect(node.querySelector('[data-map-publication-pin="p1"]')).not.toBeNull();
    await click(node.querySelector('[data-unified-map-chip="POST"]'));
    await click(node.querySelector('[data-unified-map-chip="STATUS"]'));
    expect(node.querySelector('[data-unified-map-chip="STATUS"]')?.getAttribute('aria-pressed')).toBe('false');
    await click(node.querySelector('[data-unified-map-chip="STORY"]'));
    expect(node.querySelector('[data-unified-map-chip="STORY"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  test('côté amis, la densité s’atténue derrière des amis localisés ; le bouton d’affichage passe côté publications', async () => {
    const { deps } = aroundDeps({ cells: typed });
    const node = await mount(map({ around: deps, people: [located('u-awa')] }));
    await settle();
    expect(node.querySelector('[data-map-density-opacity]')?.getAttribute('data-map-density-opacity')).toBe('0.3');
    expect(node.querySelector('[data-shared-location-pin="u-awa"]')?.getAttribute('data-pin-opacity')).toBe('1');
    await click(modeButton(node));
    await click(modeButton(node));
    await click(modeButton(node));
    await settle();
    expect(node.querySelector('[data-map-density-opacity]')?.getAttribute('data-map-density-opacity')).toBe('1');
    expect(node.querySelector('[data-shared-location-pin="u-awa"]')?.getAttribute('data-pin-opacity')).toBe('0.55');
  });

  test('sans ami localisé, la densité reste pleine même côté amis', async () => {
    const { deps } = aroundDeps({ cells: typed });
    const node = await mount(map({ around: deps }));
    await settle();
    expect(node.querySelector('[data-map-density-opacity]')?.getAttribute('data-map-density-opacity')).toBe('1');
  });

  test('toucher une épingle d’ami repasse côté amis', async () => {
    const { deps } = aroundDeps({ cells: typed });
    const node = await mount(map({ around: deps, people: [located('u-awa')] }));
    await settle();
    await cycleTo(node, 'pins');
    expect(node.querySelector('[data-shared-location-pin="u-awa"]')?.getAttribute('data-pin-opacity')).toBe('0.55');
    await click(node.querySelector('[data-shared-location-pin="u-awa"] button'));
    expect(node.querySelector('[data-shared-location-pin="u-awa"]')?.getAttribute('data-pin-opacity')).toBe('1');
  });

  test('le fond tourne plan → satellite, et l’affichage comme le fond se retiennent d’une ouverture à l’autre', async () => {
    const storage = memoryStorage();
    const first = await mount(map({ storage }));
    await settle();
    expect(first.querySelector('[data-shared-locations]')?.getAttribute('data-map-style')).toBe('standard');
    await click(first.querySelector('[data-unified-map-button="style"]'));
    await cycleTo(first, 'pins');
    expect(first.querySelector('[data-shared-locations]')?.getAttribute('data-map-style')).toBe('satellite');
    unmountAll();
    const second = await mount(map({ storage }));
    await settle();
    expect(second.querySelector('[data-shared-locations]')?.getAttribute('data-map-style')).toBe('satellite');
    expect(second.querySelector('[data-unified-map-mode="pins"]')).not.toBeNull();
  });

  test('la liste du cadre sans publication ne se monte pas : aucun « rien ici » (#21420)', async () => {
    const node = await mount(map({}));
    await settle();
    await cycleTo(node, 'list');
    expect(node.querySelector('[data-map-publications-list]')).toBeNull();
    expect(node.textContent ?? '').not.toContain('Aucune publication');
  });

  test('le bouton « Ma position » demande l’accès et pose la carte sur moi', async () => {
    const engine: LocationEngine = { locate: async () => ({ ok: true, place: { latitude: 48.85, longitude: 2.35 } }) };
    const node = await mount(map({ view: wide, engine }));
    await settle();
    expect(node.querySelector('[data-map-self-pin]')).toBeNull();
    await click(node.querySelector('[data-unified-map-button="locate"]'));
    await settle();
    expect(node.querySelector('[data-map-self-pin]')).not.toBeNull();
  });

  test('un accès refusé se dit dans une bannière, et la carte marche sans lui', async () => {
    const engine: LocationEngine = { locate: async () => ({ ok: false, reason: 'denied' }) };
    const node = await mount(map({ engine }));
    await settle();
    await click(node.querySelector('[data-unified-map-button="locate"]'));
    await settle();
    expect(node.querySelector('[data-unified-map-notice="locationRefused"]')).not.toBeNull();
    expect(node.querySelector('[data-unified-map-button="locate"]')?.getAttribute('aria-label')).toBe('Ma position, accès non autorisé');
  });
});

describe('le rail des personnes (#22652)', () => {
  test('sans personne localisée, ni rail ni fiche : la carte, sa densité et ses publications (#21420)', async () => {
    const node = await mount(map({}));
    await settle();
    expect(node.querySelector('[data-unified-map-rail]')).toBeNull();
    expect(node.querySelector('[data-unified-map-cards]')).toBeNull();
  });

  test('une personne localisée : le rail la montre après moi ; la toucher ouvre sa fiche et passe côté amis', async () => {
    const node = await mount(map({ people: [located('u-awa')] }));
    await settle();
    expect([...node.querySelectorAll('[data-unified-map-rail-entry]')].map((entry) => entry.getAttribute('data-kind'))).toEqual(['me', 'person']);
    await click(node.querySelector('[data-unified-map-rail-entry="u-awa"]'));
    await settle();
    expect(node.querySelector('[data-unified-map-card="u-awa"]')).not.toBeNull();
  });

  test('un partage fini paraît estompé dans le rail, et le toucher redemande sa position', async () => {
    const requests: HttpRequest[] = [];
    const ENDED = 'e'.repeat(24);
    const answer = (request: HttpRequest) => {
      requests.push(request);
      if (request.path.includes('/location/request')) return { ok: true, status: 200, data: { requested: true } };
      return { ok: true, status: 200, data: { items: [located('u-awa')], ended: [{ userId: ENDED, endedAt: new Date().toISOString(), circle: 'FRIEND' }] } };
    };
    const transport = (async (request: HttpRequest) => answer(request)) as unknown as HttpTransport;
    transport.request = (async (request: HttpRequest) => answer(request)) as HttpTransport['request'];
    const node = await mount(map({ people: [located('u-awa')], deps: { source: 'gateway', transport } }));
    await settle();
    const ended = node.querySelector(`[data-unified-map-rail-entry="${ENDED}"]`);
    expect(ended?.getAttribute('data-kind')).toBe('ended');
    await click(ended);
    await settle();
    const asked = requests.find((request) => request.path.includes('/location/request'));
    expect(asked?.path).toBe(`/api/v1/relations/${ENDED}/location/request`);
    expect(asked?.body).toEqual({ kind: 'reask' });
  });
});


describe('la feuille d’une zone (#22653)', () => {
  const ZONE_VIEW = { center: { latitude: 48.9, longitude: 2.4 }, zoom: 12 };
  const zoneAt = screenPoint({ latitude: 48.88, longitude: 2.4 }, { ...ZONE_VIEW, width: 360, height: 480 });
  const nearZone = (userId: string, circle: 'FRIEND' | 'CLOSE' | 'BLOOD'): SharedLocation => ({ ...located(userId), latitude: 48.881, longitude: 2.401, circle });

  test('elle se nomme par son type dominant, et ne monte que les onglets qui ont quelqu’un autour d’elle', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.88, cellLng: 2.4, count: 8, byType: { POST: 1, REEL: 6, STORY: 1 } }], posts: [publication('dedans', 'REEL', 2.401, 900)] });
    const node = await mount(map({ view: ZONE_VIEW, around: deps, people: [nearZone('u-awa', 'CLOSE')] }));
    await settle();
    await tapAt(node, zoneAt);
    await settle();
    const sheet = document.querySelector('[data-map-zone-sheet]');
    expect(sheet?.textContent).toContain('surtout des réels');
    expect([...(sheet?.querySelectorAll('[data-map-zone-tab]') ?? [])].map((tab) => tab.getAttribute('data-map-zone-tab'))).toEqual(['publications', 'close']);
  });

  test('une rangée de la zone dit ma distance au glyphe, le chiffre seul ; « de moi » reste au lecteur d’écran (#24044)', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.88, cellLng: 2.4, count: 8, byType: { POST: 1, REEL: 6, STORY: 1 } }] });
    const node = await mount(map({ view: ZONE_VIEW, around: deps, locate: here, people: [nearZone('u-awa', 'CLOSE')] }));
    await settle();
    await tapAt(node, zoneAt);
    await settle();
    await click(document.querySelector('[data-map-zone-tab="close"]'));
    const row = document.querySelector('[data-map-zone-person="u-awa"]');
    const distance = row?.querySelector('[data-map-zone-person-distance]');
    expect(distance?.textContent).toMatch(/^(≈ )?[\d.,]+\s(km|m)$/);
    expect(distance?.getAttribute('aria-hidden')).toBe('true');
    expect(distance?.querySelector('svg')).not.toBeNull();
    expect(row?.textContent).not.toContain('de moi');
    expect(row?.querySelector('button')?.getAttribute('aria-label')).toMatch(/de moi$/);
  });

  test('l’onglet « Mes proches » range ses personnes de la plus proche de la zone, et en toucher une ouvre sa fiche', async () => {
    const { deps } = aroundDeps({ cells: [{ cellLat: 48.88, cellLng: 2.4, count: 8, byType: { POST: 1, REEL: 6, STORY: 1 } }] });
    const node = await mount(map({ view: ZONE_VIEW, around: deps, people: [{ ...nearZone('u-ines', 'CLOSE'), latitude: 48.89 }, nearZone('u-awa', 'CLOSE')] }));
    await settle();
    await tapAt(node, zoneAt);
    await settle();
    await click(document.querySelector('[data-map-zone-tab="close"]'));
    const rows = [...document.querySelectorAll('[data-map-zone-person]')].map((row) => row.getAttribute('data-map-zone-person'));
    expect(rows).toEqual(['u-awa', 'u-ines']);
    expect(document.querySelector('[data-map-zone-person="u-awa"]')?.textContent).toContain('de la zone');
    await click(document.querySelector('[data-map-zone-person="u-awa"] button'));
    await settle();
    expect(document.querySelector('[data-map-zone-sheet]')).toBeNull();
    expect(node.querySelector('[data-unified-map-card="u-awa"]')).not.toBeNull();
  });
});

describe('ma fiche suit #21420 (#22653)', () => {
  const roster: SharedLocationRoster = { ...EMPTY_ROSTER, entries: { [ADA]: { precision: 'neighborhood', until: Date.now() + 3_600_000 } } };

  test('personne ne me voit : aucune phrase « personne », seulement de quoi partager et régler', async () => {
    const node = await mount(map({ locate: here }));
    await settle();
    await click(node.querySelector('[data-map-self-pin] button'));
    const card = node.querySelector('[data-map-self-card]');
    expect(card?.textContent ?? '').not.toContain('ersonne');
    expect(card?.querySelector('[data-map-self-manage]')?.textContent).toContain('Partager ma position');
    expect(card?.querySelector('[data-map-self-stop-all]')).toBeNull();
    expect(card?.querySelector('[data-map-self-settings]')).not.toBeNull();
  });

  test('quelqu’un me voit : jusqu’à quand (la précision se dit, « Ce que je montre » l’écrit une fois), gérer et tout arrêter', async () => {
    nameInConversations([{ id: ADA, displayName: 'Ada Lovelace' }]);
    const stopped: string[] = [];
    const sharing = { ...sharingOf(roster), stopSharing: async (userId: string) => {
      stopped.push(userId);
      return null;
    } };
    const node = await mount(map({ sharing, locate: here }));
    await settle();
    await click(node.querySelector('[data-map-self-pin] button'));
    const card = node.querySelector('[data-map-self-card]');
    const status = card?.querySelector('[data-map-self-status]');
    expect(status?.querySelector('[data-map-self-status-shown]')?.textContent).toMatch(/^1 · jusqu’à/);
    expect(status?.querySelector('[data-map-self-status-shown] svg')).not.toBeNull();
    expect(status?.querySelector('[data-map-self-status-shown]')?.getAttribute('aria-hidden')).toBe('true');
    expect(status?.querySelector('.sr-only')?.textContent).toMatch(/^Visible par 1 personne · À un quartier près · jusqu’à/);
    expect(card?.querySelector('[data-map-self-shown]')?.textContent).toContain('À un quartier près');
    expect(card?.querySelector('[data-map-self-manage]')?.textContent).toContain('Gérer le partage');
    await click(card?.querySelector('[data-map-self-stop-all] button') ?? null);
    expect(stopped).toEqual([ADA]);
  });

  test('sans ma position, ma fiche propose de l’activer — et l’activer la demande', async () => {
    const engine: LocationEngine = { locate: async () => ({ ok: true, place: { latitude: 48.85, longitude: 2.35 } }) };
    const node = await mount(map({ engine, people: [located('u-awa')] }));
    await settle();
    await click(node.querySelector('[data-unified-map-rail-entry][data-kind="me"]'));
    const enable = node.querySelector('[data-map-self-card] [data-map-self-enable] button');
    expect(enable).not.toBeNull();
    await click(enable);
    await settle();
    expect(node.querySelector('[data-map-self-pin]')).not.toBeNull();
  });
});
