import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { HttpRequest, HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import type { SharedLocation } from '@/lib/api/shared-locations';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { MAP_SEARCH_CALM_MS } from '@/lib/map/map-search';
import { createMapPreferences } from '@/lib/map/unified-map-preferences';
import { createSharedLocationsStore } from '@/lib/shared-locations/shared-locations-live';
import type { SafeStorage } from '@/lib/storage';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SharedLocationsMap } from './shared-locations-map';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle, settleUntil, type } = createActMounter();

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

const post = (id: string, type: 'POST' | 'STATUS', content: string, longitude = 2.35) => ({
  id,
  type,
  createdAt: '2026-12-01T00:00:00.000Z',
  content,
  author: { id: 'u9', username: 'omar', displayName: 'Omar Haddad' },
  geoPoint: { type: 'Point', coordinates: [longitude, 48.85] },
  distanceMeters: 10,
});

function gateway({ posts, honorsQuery }: { readonly posts: readonly ReturnType<typeof post>[]; readonly honorsQuery: boolean }) {
  const requests: HttpRequest[] = [];
  const transport = (async () => ({ ok: true, data: [] })) as unknown as HttpTransport;
  transport.request = (async (request: HttpRequest) => {
    requests.push(request);
    if (request.path.includes('/posts/nearby/density')) return { ok: true, status: 200, data: [{ cellLat: 48.85, cellLng: 2.35, count: 2, byType: { POST: 2, REEL: 0, STORY: 0 } }] };
    if (!request.path.includes('scope=nearby')) return { ok: true, status: 200, data: [] };
    const q = new URLSearchParams(request.path.split('?')[1]).get('q');
    return { ok: true, status: 200, data: honorsQuery && q !== null ? posts.filter((item) => item.content.toLowerCase().includes(q.toLowerCase())) : posts };
  }) as HttpTransport['request'];
  return { deps: { source: 'gateway' as const, transport }, requests };
}

const quiet = (items: readonly SharedLocation[]) => {
  const transport = (async () => ({ ok: true, data: { items } })) as unknown as HttpTransport;
  transport.request = (async () => ({ ok: true, status: 200, data: { items } })) as HttpTransport['request'];
  return { source: 'gateway' as const, transport };
};

const memoryStorage = (): SafeStorage => {
  const entries = new Map<string, string>();
  return { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => void entries.set(key, value), removeItem: (key) => void entries.delete(key) };
};

const located = (userId: string, longitude: number): SharedLocation => ({
  userId,
  latitude: 48.851,
  longitude,
  precision: 'exact',
  radiusMeters: 10,
  circle: 'CLOSE',
  updatedAt: new Date(Date.now() - 1000).toISOString(),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
});

const nameInConversations = (people: readonly { readonly id: string; readonly displayName: string }[]) =>
  appQueryClient.setQueryData(['conversations'], {
    pages: [{ conversations: [{ participants: people.map((user) => ({ user: { ...user, username: user.displayName.toLowerCase() } })) }] }],
  });

const near = { center: { latitude: 48.85, longitude: 2.35 }, zoom: 15 };
const wide = { center: { latitude: 48.85, longitude: 2.35 }, zoom: 9 };

const map = (props: { readonly around: ReturnType<typeof gateway>['deps']; readonly view?: typeof near; readonly initialSearch?: string }) => {
  const store = createSharedLocationsStore();
  const people = [located(ADA, 2.351), located(BOB, 2.349)];
  people.forEach((location) => store.getState().receive(location));
  return (
    <SharedLocationsMap
      language="fr"
      store={store}
      preferences={createMapPreferences(memoryStorage())}
      deps={quiet(people)}
      aroundDeps={props.around}
      watch={() => () => undefined}
      initialView={props.view ?? near}
      viewerId={null}
      sharing={null}
      locate={async () => null}
      open={() => undefined}
      {...(props.initialSearch === undefined ? {} : { initialSearch: props.initialSearch })}
    />
  );
};

const click = (node: Element | null) => act(async () => (node as HTMLElement | null)?.click());
const calm = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, MAP_SEARCH_CALM_MS + 60)));
const personPins = (node: Element) => [...node.querySelectorAll('[data-shared-location-pin]')].map((pin) => pin.getAttribute('data-shared-location-pin')).sort();
const publicationPins = (node: Element) => [...node.querySelectorAll('[data-map-publication-pin]')].map((pin) => pin.getAttribute('data-map-publication-pin')).sort();
const rows = (node: Element) => [...node.querySelectorAll('[data-unified-map-search-row]')].map((row) => row.getAttribute('data-unified-map-search-row'));
const search = async (node: Element, text: string) => {
  if (node.querySelector('[data-unified-map-search-input]') === null) await click(node.querySelector('[data-unified-map-search-open]'));
  type(node, '[data-unified-map-search-input]', text);
  await settle();
};
const withQuery = (requests: readonly HttpRequest[]) => requests.filter((request) => request.path.includes('scope=nearby') && request.path.includes('q='));

const POSTS = [post('p1', 'POST', 'Le marché de Noël ouvre'), post('s1', 'STATUS', 'Café au marché', 2.3505), post('p2', 'POST', 'Rien à voir', 2.3495)];

describe('trouver sur la carte (#24047)', () => {
  test('une fiche ouverte dont la recherche masque le repère se referme, et ne revient pas quand la recherche se ferme (#24074)', async () => {
    nameInConversations([{ id: ADA, displayName: 'Ada' }, { id: BOB, displayName: 'Bob' }]);
    const { deps } = gateway({ posts: POSTS, honorsQuery: true });
    const node = await mount(map({ around: deps }));
    await settle();
    await click(node.querySelector(`[data-shared-location-pin="${BOB}"] button`));
    expect(node.querySelector(`[data-unified-map-card="${BOB}"]`)).not.toBeNull();
    await search(node, 'ada');
    expect(personPins(node)).toEqual([ADA]);
    expect(node.querySelector(`[data-unified-map-card="${BOB}"]`)).toBeNull();
    await click(node.querySelector('[data-unified-map-search-close]'));
    await settle();
    expect(personPins(node)).toEqual([ADA, BOB]);
    expect(node.querySelector('[data-unified-map-card]')).toBeNull();
  });

  test('en recherche, la carte ne garde que le titre, la sortie et le zoom : ni puces, ni rail, ni boutons de fond ou de position (#24074)', async () => {
    nameInConversations([{ id: ADA, displayName: 'Ada' }, { id: BOB, displayName: 'Bob' }]);
    const { deps } = gateway({ posts: POSTS, honorsQuery: true });
    const node = await mount(map({ around: deps }));
    await settle();
    expect(node.querySelector('[data-unified-map-kinds]')).not.toBeNull();
    expect(node.querySelector('[data-unified-map-button="locate"]')).not.toBeNull();
    await search(node, 'ada');
    expect(node.querySelector('[data-unified-map-kinds]')).toBeNull();
    expect(node.querySelector('[data-unified-map-button]')).toBeNull();
    expect(node.querySelector('[data-unified-map-rail], [data-unified-map-rail-handle]')).toBeNull();
    expect(node.querySelector('button[aria-label="Agrandir la carte"]')).not.toBeNull();
  });

  test('une personne se trouve par son nom, sur place et sans requête : la carte ne garde que son repère', async () => {
    nameInConversations([{ id: ADA, displayName: 'Ada' }, { id: BOB, displayName: 'Bob' }]);
    const { deps, requests } = gateway({ posts: POSTS, honorsQuery: true });
    const node = await mount(map({ around: deps }));
    await settle();
    expect(personPins(node)).toEqual([ADA, BOB]);
    await search(node, 'ada');
    expect(personPins(node)).toEqual([ADA]);
    expect(rows(node)).toEqual([`person:${ADA}`]);
    expect(withQuery(requests)).toHaveLength(0);
  });

  test('les publications se cherchent à la passerelle, après un calme, en UNE requête pour une frappe continue', async () => {
    const { deps, requests } = gateway({ posts: POSTS, honorsQuery: true });
    const node = await mount(map({ around: deps }));
    await settle();
    await search(node, 'ma');
    await search(node, 'marc');
    await search(node, 'marché');
    expect(withQuery(requests)).toHaveLength(0);
    await calm();
    await settleUntil(() => rows(node).length === 2, 'les deux publications trouvées sont listées');
    expect(withQuery(requests).map((request) => new URLSearchParams(request.path.split('?')[1]).get('q'))).toEqual(['marché']);
    expect(rows(node)).toEqual(['publication:p1', 'publication:s1']);
    expect(publicationPins(node)).toEqual(['p1', 's1']);
    expect(node.querySelector('[data-map-publication-pin="s1"]')?.getAttribute('aria-label')).toBe('Humeur');
    expect(personPins(node)).toEqual([]);
  });

  test('une passerelle d’avant ignore `q` et rend tout : rien de ce qui s’affiche n’échappe à la recherche', async () => {
    const { deps } = gateway({ posts: POSTS, honorsQuery: false });
    const node = await mount(map({ around: deps }));
    await settle();
    await search(node, 'marché');
    await calm();
    await settle();
    expect(rows(node)).toEqual(['publication:p1', 'publication:s1']);
    expect(publicationPins(node)).toEqual(['p1', 's1']);
  });

  test('sur une vue large, la recherche pose ses résultats en épingles et retire la nappe', async () => {
    const { deps } = gateway({ posts: POSTS, honorsQuery: true });
    const node = await mount(map({ around: deps, view: wide }));
    await settle();
    expect(node.querySelector('[data-map-density-cell]')).not.toBeNull();
    expect(publicationPins(node)).toEqual([]);
    await search(node, 'marché');
    await calm();
    await settleUntil(() => publicationPins(node).length === 2, 'les résultats sont posés');
    expect(node.querySelector('[data-map-density-cell]')).toBeNull();
  });

  test('rien ne correspond : une ligne le dit', async () => {
    const { deps } = gateway({ posts: POSTS, honorsQuery: true });
    const node = await mount(map({ around: deps }));
    await settle();
    await search(node, 'zzzz');
    await calm();
    await settleUntil(() => node.querySelector('[data-unified-map-search-empty]') !== null, 'l’état vide est dit');
    expect(node.querySelector('[data-unified-map-search-empty]')?.textContent).toBe('Rien ne correspond');
    expect(personPins(node)).toEqual([]);
  });

  test('Échap referme et rend la carte entière ; le focus revient à la loupe', async () => {
    nameInConversations([{ id: ADA, displayName: 'Ada' }, { id: BOB, displayName: 'Bob' }]);
    const { deps } = gateway({ posts: POSTS, honorsQuery: true });
    const node = await mount(map({ around: deps }));
    await settle();
    await search(node, 'ada');
    await act(async () => {
      node.querySelector('[data-unified-map-search-input]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await settle();
    expect(node.querySelector('[data-unified-map-search-input]')).toBeNull();
    expect(personPins(node)).toEqual([ADA, BOB]);
    expect(publicationPins(node)).toEqual(['p1', 'p2', 's1']);
    expect(document.activeElement).toBe(node.querySelector('[data-unified-map-search-open]'));
  });

  test('toucher une personne trouvée ouvre sa fiche ; toucher une publication trouvée amène la carte sur elle', async () => {
    nameInConversations([{ id: ADA, displayName: 'Ada' }, { id: BOB, displayName: 'Bob' }]);
    const far = post('loin', 'POST', 'Ada expose à Lyon', 4.83);
    const { deps } = gateway({ posts: [far], honorsQuery: true });
    const node = await mount(map({ around: deps, view: wide }));
    await settle();
    await search(node, 'ada');
    await calm();
    await settleUntil(() => rows(node).length === 2, 'la personne et la publication sont listées');
    await click(node.querySelector('[data-unified-map-search-row="publication:loin"]'));
    await settle();
    const pin = node.querySelector<HTMLElement>('[data-map-publication-pin="loin"]');
    expect(Math.abs(Number.parseFloat(pin?.style.left ?? '') - 180)).toBeLessThan(2);
    expect(Math.abs(Number.parseFloat(pin?.style.top ?? '') - 240)).toBeLessThan(2);
    await click(node.querySelector(`[data-unified-map-search-row="person:${ADA}"]`));
    await settle();
    expect(node.querySelector(`[data-unified-map-card="${ADA}"]`)).not.toBeNull();
  });

  test('ouverte par son adresse (`?q=`), la carte arrive en recherche', async () => {
    const { deps } = gateway({ posts: POSTS, honorsQuery: true });
    const node = await mount(map({ around: deps, initialSearch: 'marché' }));
    await settleUntil(() => rows(node).length === 2, 'les résultats de l’adresse sont listés');
    expect(node.querySelector<HTMLInputElement>('[data-unified-map-search-input]')?.value).toBe('marché');
  });
});
