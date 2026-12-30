import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';

import { resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import type { SharedLocation } from '@/lib/api/shared-locations';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { preloadRingDesigns } from '@/lib/profile-decor/author-ring';
import { BUILTIN_RING_PACKS } from '@/lib/profile-decor/catalog';
import type { CallMember } from '@/lib/calls/call-store';
import type { ActiveCall } from '@/lib/calls/call-store';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { kitMount } from '@/test-support/kit-mount';

import { Avatar } from './avatar';
import { ringBoxSize } from './avatar-ring';
import { CallPeerImage } from './call-reduced-face';
import { GroupSharedScreen } from './call-grid-screen';
import { MeeshyAvatarMorph } from './kit/meeshy-avatar-morph';
import { MeeshyMapPin } from './kit/meeshy-map-pin';
import { SharedLocationsMapView, type SharedLocationPerson } from './shared-locations-map-view';

/**
 * **LES BADGES D'AVATAR NE SONT PLUS ROGNÉS (#26835)** — la batterie, la présence, le cercle
 * et l'orbite débordent l'empreinte PAR CONSTRUCTION (loi partagée, offsets négatifs) : ce qui
 * les rogné, c'étaient les wrappers `overflow: hidden` de l'épingle, du morph et des visages
 * d'appel. Le correctif décoiffe les wrappers — il ne déplace aucun badge. Le cadre équipé
 * voyage jusqu'à l'épingle web, comme sur iPhone ; les visages d'appel, sans décor servi,
 * ne gagnent que le décoffrage.
 */

beforeAll(async () => {
  ensureHappyDomRegistered();
  await Promise.all([loadInterfaceCatalog('fr'), loadCirclesCatalog('fr'), loadCallControlsCatalog('fr')]);
  await preloadRingDesigns();
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const { mount } = kitMount();

const filetDesign = BUILTIN_RING_PACKS[0]!.items[0]!;
const filetRef: ServedProfileDecorItem = { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null };

const BATTERY = { tone: 'low', level: 64, charging: false, spoken: 'Batterie faible, 64 %' } as const;
const LISTENING = { glyph: '🎵', text: 'Clair de lune', spoken: 'écoute Clair de lune' } as const;

const PIN_CSS = readFileSync(new URL('../styles/kit-map-pin.css', import.meta.url).pathname, 'utf8');
const MORPH_CSS = readFileSync(new URL('../styles/kit-avatar-morph.css', import.meta.url).pathname, 'utf8');

/** La règle d'un sélecteur, telle que la feuille la déclare. */
const ruleOf = (css: string, selector: string): string => {
  const start = css.indexOf(`\n  ${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
};

const clips = (css: string, selector: string): boolean => /overflow:\s*hidden/.test(ruleOf(css, selector));

const rectOf = (left: number, top: number, width: number, height: number): DOMRect =>
  ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) }) as DOMRect;

/** Le rect peint d'un badge, lu sur ses styles en ligne (happy-dom ne met pas en page) : offset de la loi, glyphe + coussin. */
const badgeRect = (badge: HTMLElement): DOMRect => {
  const glyph = badge.querySelector('svg');
  const width = Number(glyph?.getAttribute('width') ?? 0) + 6;
  const height = Number(glyph?.getAttribute('height') ?? 0) + 4;
  return rectOf(Number.parseFloat(badge.style.getPropertyValue('inset-inline-start')), Number.parseFloat(badge.style.getPropertyValue('top')), width, height);
};

const stubRect = (element: Element, rect: DOMRect): void => {
  element.getBoundingClientRect = () => rect;
};

describe('épingle de carte 48 px — la batterie déborde, sans être rognée (#26835)', () => {
  test('sans cadre : le badge dépasse l’empreinte et le contenu ne le rogne pas', () => {
    const container = mount(
      <MeeshyMapPin label="Ada" precision="exact">
        <Avatar initials="AL" color="#6366F1" size={48} presence="online" battery={BATTERY} redundant />
      </MeeshyMapPin>,
    );
    const content = container.querySelector('.kit-pin__content') as HTMLElement;
    const badge = container.querySelector('[data-avatar-battery]') as HTMLElement;
    expect(badge).not.toBeNull();
    stubRect(content, rectOf(0, 0, 48, 48));
    const painted = badgeRect(badge);
    stubRect(badge, painted);
    /* Le débordement est la loi : le badge sort de l’empreinte par le haut et le début. */
    expect(painted.left).toBeLessThan(0);
    expect(painted.top).toBeLessThan(0);
    expect(clips(PIN_CSS, '.kit-pin__content')).toBe(false);
  });

  test('avec le cadre équipé : le cadre se peint et la batterie passe au-dessus, sans rognage', () => {
    const container = mount(
      <MeeshyMapPin label="Ada" precision="exact">
        <Avatar initials="AL" color="#6366F1" size={48} presence="online" battery={BATTERY} ring={filetDesign} redundant />
      </MeeshyMapPin>,
    );
    expect(container.querySelector('[data-avatar-ring="filet"]')).not.toBeNull();
    const layer = container.querySelector('[data-avatar-adornments]') as HTMLElement;
    expect(layer.querySelector('[data-avatar-battery]')).not.toBeNull();
    expect(clips(PIN_CSS, '.kit-pin__content')).toBe(false);
  });
});

describe('morph « Voir sur la carte » 40 px — aucun badge ne dépasse le wrapper clippé (#26835)', () => {
  test('la batterie de 40 px n’est plus rognée par le contenu du morph', () => {
    const container = mount(
      <MeeshyAvatarMorph id="u-ada" size={40}>
        <Avatar initials="AL" color="#6366F1" size={40} presence="online" battery={BATTERY} redundant />
      </MeeshyAvatarMorph>,
    );
    const content = container.querySelector('.kit-morph__content') as HTMLElement;
    const badge = container.querySelector('[data-avatar-battery]') as HTMLElement;
    expect(badge).not.toBeNull();
    stubRect(content, rectOf(0, 0, 40, 40));
    const painted = badgeRect(badge);
    stubRect(badge, painted);
    expect(painted.left).toBeLessThan(0);
    expect(painted.top).toBeLessThan(0);
    expect(clips(MORPH_CSS, '.kit-morph__content')).toBe(false);
  });
});

const member = (overrides: Partial<CallMember> = {}): CallMember => ({
  userId: 'u-ada',
  name: 'Ada',
  avatar: null,
  micMuted: false,
  cameraOn: false,
  screenSharing: true,
  weakNetwork: false,
  capturing: false,
  link: 'connected',
  ...overrides,
});

const tagWith = (html: string, marker: string): string => html.match(new RegExp(`<[^>]*${marker}[^>]*>`))?.[0] ?? '';

describe('visages d’appel — décoffrés, sans cadre inventé (#26835)', () => {
  test('le médaillon de l’écran partagé (44 px) ne rogne plus son avatar', () => {
    const html = renderToStaticMarkup(
      <GroupSharedScreen member={member()} stream={undefined} language="fr" chip={() => null} color="#6366F1" />,
    );
    const medallion = tagWith(html, 'data-call-screen-medallion');
    expect(medallion).not.toBe('');
    expect(medallion).not.toContain('overflow-hidden');
    expect(html).toContain('width:44px;height:44px');
  });

  test('le visage d’appel réduit ne rogne plus son avatar', () => {
    const call = {
      members: {},
      remoteStreams: {},
      localStream: null,
      cameraOn: false,
      phase: 'connected',
      facing: 'user',
      screenSharing: false,
      title: 'Ada',
      avatar: null,
      peerKey: 'u-ada',
    } as unknown as ActiveCall;
    const html = renderToStaticMarkup(<CallPeerImage call={call} size={44} label="Ada" />);
    const image = tagWith(html, 'data-call-peer-image');
    expect(image).not.toBe('');
    expect(image).not.toContain('overflow-hidden');
  });
});

describe('l’orbite s’écarte du cadre peint (#26835)', () => {
  const orbitSideOf = (html: string): number => {
    const tag = html.match(/<svg[^>]*data-listening-orbit[^>]*>/)?.[0] ?? '';
    return Number(tag.match(/\bwidth="(\d+)"/)?.[1] ?? Number.NaN);
  };

  test('à 88 px, un cadre en saillie pousse l’orbite au-delà du rayon peint + écart ; sans cadre, inchangée', () => {
    const bare = orbitSideOf(renderToStaticMarkup(<Avatar initials="AL" color="#6366F1" size={88} listening={LISTENING} redundant />));
    const framed = orbitSideOf(renderToStaticMarkup(<Avatar initials="AL" color="#6366F1" size={88} listening={LISTENING} ring={filetDesign} ringOutset redundant />));
    const expected = resolveAvatarAdornments({ nominal: 88, outerRadius: ringBoxSize(88) / 2 }).orbit.side;
    expect(bare).toBe(resolveAvatarAdornments({ nominal: 88 }).orbit.side);
    expect(framed).toBe(expected);
    expect(framed).toBeGreaterThan(bare);
  });
});

const SIZE = { width: 400, height: 600 };
const VIEW = { center: { latitude: 48.85, longitude: 2.35 }, zoom: 12, ...SIZE };
const LIVE_NOW = Date.parse('2026-11-08T10:00:30.000Z');

const location = (overrides: Partial<SharedLocation> = {}): SharedLocation => ({
  userId: 'u-ada',
  latitude: 48.85,
  longitude: 2.35,
  precision: 'neighborhood',
  radiusMeters: 800,
  updatedAt: '2026-11-08T10:00:00.000Z',
  expiresAt: '2026-11-08T11:30:00.000Z',
  ...overrides,
});

type PersonWithRing = SharedLocationPerson & { readonly ring?: ServedProfileDecorItem | null };

const peopleWithRing = (ring: ServedProfileDecorItem | null): ((id: string) => PersonWithRing) => (id) => ({
  name: id === 'u-ada' ? 'Ada Lovelace' : null,
  initials: id === 'u-ada' ? 'AL' : '?',
  avatar: undefined,
  presence: id === 'u-ada' ? 'online' : undefined,
  ring,
});

const renderMap = (personOf: (id: string) => PersonWithRing): string =>
  renderToStaticMarkup(
    <SharedLocationsMapView
      language="fr"
      locations={[location()]}
      view={VIEW}
      personOf={personOf}
      formatTime={(iso) => (iso.endsWith('11:30:00.000Z') ? '11:30' : '12:00')}
      status="ready"
      onZoom={() => undefined}
      onPan={() => undefined}
      now={LIVE_NOW}
    />,
  );

describe('épingle de la carte — le cadre servi descend jusqu’au pin (#26835)', () => {
  test('un ring servi ⇒ le cadre est peint, les badges au-dessus de ses films', () => {
    const html = renderMap(peopleWithRing(filetRef));
    expect(html).toContain('data-avatar-ring="filet"');
    expect(html.indexOf('data-avatar-adornments')).toBeGreaterThan(html.indexOf('data-avatar-ring="filet"'));
    expect(html.indexOf('data-presence=')).toBeGreaterThan(html.indexOf('data-avatar-adornments'));
  });

  test('ring absent ⇒ visage nu, aucune décoration inventée, l’épingle reste posée', () => {
    const html = renderMap(peopleWithRing(null));
    expect(html).toContain('data-shared-location-pin="u-ada"');
    expect(html).not.toContain('data-avatar-ring');
  });
});
