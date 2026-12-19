import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { HttpRequest, HttpTransport } from '@/lib/api/http';
import type { SharedLocation } from '@/lib/api/shared-locations';
import { appQueryClient } from '@/lib/api/query-client';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { OwnLastPosition } from '@/lib/shared-locations/own-last-position';
import { createSharedLocationsStore } from '@/lib/shared-locations/shared-locations-live';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SharedLocationsMap } from './shared-locations-map';

/**
 * **LE TRAIT VERS L'AMI CHOISI, ET BRING ÉPUISÉ** (#22711, parité avec #22643 d'iOS) — choisir un ami relie mon
 * épingle à la sienne par un trait qui dit la distance dans la langue de l'APPLICATION ; sans ma position, ou pour un
 * partage flou, aucun trait. Et Bring ne se montre sur sa fiche que si la passerelle le dit disponible et non épuisé.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all((['fr', 'en'] as const).flatMap((language) => [loadCirclesCatalog(language), loadInterfaceCatalog(language)]));
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  appQueryClient.clear();
});

const LEO = 'u-leo';
const VIEWER = 'c'.repeat(24);

const served = (overrides: Partial<SharedLocation> = {}): SharedLocation => ({
  userId: LEO,
  latitude: 48.86,
  longitude: 2.36,
  precision: 'exact',
  radiusMeters: 10,
  circle: 'CLOSE',
  updatedAt: new Date(Date.now() - 20_000).toISOString(),
  expiresAt: new Date(Date.now() + 42 * 60_000).toISOString(),
  ...overrides,
});

type BringServed = { readonly remainingToday: number | null } | 'closed';

/** Le rattrapage sert les positions ; `GET /bring/:userId`, la disponibilité que la passerelle décide. */
const depsServing = (items: readonly SharedLocation[], bring: BringServed = 'closed') => {
  const answer = (request: HttpRequest) => {
    if (request.path === `/api/v1/bring/${LEO}`) {
      return { ok: true, status: 200, data: bring === 'closed' ? { available: false } : { available: true, userId: LEO, perDay: 3, remainingToday: bring.remainingToday, resetsAt: null } };
    }
    return { ok: true, status: 200, data: { items } };
  };
  const transport = (async (request: HttpRequest) => answer(request)) as unknown as HttpTransport;
  transport.request = (async (request: HttpRequest) => answer(request)) as HttpTransport['request'];
  return { source: 'gateway' as const, transport };
};

type Locate = () => Promise<OwnLastPosition | null>;
const here: Locate = async () => ({ fix: { latitude: 48.85, longitude: 2.35, accuracy: 20 }, at: Date.now() });
const nowhere: Locate = async () => null;

const open = (props: { readonly location: SharedLocation; readonly locate?: Locate;readonly language?: InterfaceLanguage; readonly bring?: BringServed; readonly focus?: boolean }) => {
  appQueryClient.setQueryData(['conversations'], { pages: [{ conversations: [{ participants: [{ user: { id: LEO, username: 'leo', displayName: 'Léo Marchetti' } }] }] }] });
  const store = createSharedLocationsStore();
  store.getState().receive(props.location);
  return mount(
    <SharedLocationsMap
      language={props.language ?? 'fr'}
      store={store}
      deps={depsServing([props.location], props.bring)}
      watch={() => () => undefined}
      viewerId={VIEWER}
      sharing={null}
      locate={props.locate ?? here}
      {...(props.focus === false ? {} : { focusUserId: LEO })}
    />,
  );
};

const trace = (node: Element) => node.querySelector('[data-unified-map-trace]');

describe('le trait de moi à l’ami choisi (#22711)', () => {
  test('choisi, l’ami est relié à mon épingle ; le trait ne redit pas la distance, que la fiche porte en lien d’itinéraire (#24074)', async () => {
    const node = await open({ location: served() });
    await settle();
    expect(trace(node)).not.toBeNull();
    expect(trace(node)?.textContent).toBe('');
    expect(node.querySelector('[data-unified-map-trace-label]')).toBeNull();
    expect(node.querySelector('[data-unified-map-card-distance]')?.textContent).toMatch(/^1,3\skm$/);
  });

  test('la distance suit la langue de l’APPLICATION : la même fiche en anglais dit « 1.3 km »', async () => {
    const node = await open({ location: served(), language: 'en' });
    await settle();
    expect(trace(node)?.textContent).toBe('');
    expect(node.querySelector('[data-unified-map-card-distance]')?.textContent).toMatch(/^1\.3\skm$/);
  });

  test('le trait est muet au lecteur d’écran : la fiche dit déjà la distance', async () => {
    const node = await open({ location: served() });
    await settle();
    expect(trace(node)?.getAttribute('aria-hidden')).toBe('true');
  });

  test('sans ma position, aucun trait : la fiche invite à l’autoriser', async () => {
    const node = await open({ location: served(), locate: nowhere });
    await settle();
    expect(node.querySelector(`[data-unified-map-card="${LEO}"]`)).not.toBeNull();
    expect(trace(node)).toBeNull();
  });

  test('un partage flou n’a pas de trait', async () => {
    const node = await open({ location: served({ precision: 'neighborhood', radiusMeters: 800 }) });
    await settle();
    expect(node.querySelector(`[data-unified-map-card="${LEO}"]`)).not.toBeNull();
    expect(trace(node)).toBeNull();
  });

  test('personne de choisi, aucun trait', async () => {
    const node = await open({ location: served(), focus: false });
    await settle();
    expect(trace(node)).toBeNull();
  });
});

const bringAction = (node: Element) => node.querySelector(`[data-unified-map-card="${LEO}"] [data-unified-map-card-action="bring"]`);

describe('Bring sur la fiche de la carte (#22711)', () => {
  test('disponible et non épuisé : Bring est offert', async () => {
    const node = await open({ location: served(), bring: { remainingToday: 2 } });
    await settle();
    expect(bringAction(node)).not.toBeNull();
  });

  test('épuisé pour aujourd’hui : Bring disparaît de la fiche, sans cadenas', async () => {
    const node = await open({ location: served(), bring: { remainingToday: 0 } });
    await settle();
    expect(node.querySelector(`[data-unified-map-card="${LEO}"]`)).not.toBeNull();
    expect(bringAction(node)).toBeNull();
  });

  test('fermé par la passerelle : Bring est absent', async () => {
    const node = await open({ location: served(), bring: 'closed' });
    await settle();
    expect(bringAction(node)).toBeNull();
  });
});
