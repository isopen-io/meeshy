import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { ALL_PUBLICATION_KINDS } from '@/lib/map/publications';
import type { MapSituation } from '@/lib/map/unified-map-chrome-law';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SharedLocationsMapView } from './shared-locations-map-view';
import { UnifiedMapFloatingButtons, UnifiedMapTopChrome } from './unified-map-chrome';
import type { UnifiedMapSearchModel } from './unified-map-search';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const search = (open: boolean): UnifiedMapSearchModel => ({ open, text: '', searching: false, pending: false, rows: [], onOpen: () => undefined, onClose: () => undefined, onText: () => undefined, onPick: () => undefined });

const top = (situation: MapSituation, title: { readonly level: 'city'; readonly text: string } | null = { level: 'city', text: 'Paris' }) => (
  <UnifiedMapTopChrome
    language="fr"
    back={<a href="/discover" data-test-back="">Retour</a>}
    viewers={3}
    onViewers={() => undefined}
    enabledKinds={ALL_PUBLICATION_KINDS}
    onToggleKind={() => undefined}
    notices={[{ kind: 'offline' }]}
    onRetry={() => undefined}
    search={search(situation === 'search')}
    situation={situation}
    title={title}
  />
);

const side = (situation: MapSituation) => (
  <UnifiedMapFloatingButtons language="fr" mode="density" style="standard" locationRefused={false} onCycleMode={() => undefined} onCycleStyle={() => undefined} onLocate={() => undefined} situation={situation} />
);

describe('le haut de la carte ne montre que ce qui sert à l’instant (#24074)', () => {
  test('au repos : le titre de lieu entre la sortie et la capsule, les puces, la bannière', async () => {
    const node = await mount(top('rest'));
    expect(node.querySelector('[data-unified-map-place-title]')?.textContent).toBe('Paris');
    expect(node.querySelector('[data-test-back]')).not.toBeNull();
    expect(node.querySelector('[data-unified-map-viewers]')).not.toBeNull();
    expect(node.querySelector('[data-unified-map-kinds]')).not.toBeNull();
    expect(node.querySelector('[data-unified-map-notice]')).not.toBeNull();
  });

  test('ma fiche ouverte : la capsule « qui me voit » se retire, ma fiche le dit déjà', async () => {
    const node = await mount(top('selfCard'));
    expect(node.querySelector('[data-unified-map-viewers]')).toBeNull();
    expect(node.querySelector('[data-unified-map-kinds]')).not.toBeNull();
  });

  test('la fiche d’une personne : les puces de type se retirent, la capsule reste', async () => {
    const node = await mount(top('personCard'));
    expect(node.querySelector('[data-unified-map-kinds]')).toBeNull();
    expect(node.querySelector('[data-unified-map-viewers]')).not.toBeNull();
  });

  test('en recherche : ni capsule ni puces ; le titre, la sortie et la bannière restent', async () => {
    const node = await mount(top('search'));
    expect(node.querySelector('[data-unified-map-viewers]')).toBeNull();
    expect(node.querySelector('[data-unified-map-kinds]')).toBeNull();
    expect(node.querySelector('[data-unified-map-search-input]')).not.toBeNull();
    expect(node.querySelector('[data-unified-map-place-title]')?.textContent).toBe('Paris');
    expect(node.querySelector('[data-test-back]')).not.toBeNull();
    expect(node.querySelector('[data-unified-map-notice]')).not.toBeNull();
  });

  test('ce qui s’estompe pendant le geste est marqué ; le titre, la sortie et les bannières ne le sont pas', async () => {
    const node = await mount(top('rest'));
    const fading = [...node.querySelectorAll('[data-map-fades]')];
    expect(fading.some((part) => part.querySelector('[data-unified-map-viewers]') !== null || part.matches('[data-unified-map-viewers]'))).toBe(true);
    expect(fading.some((part) => part.querySelector('[data-unified-map-kinds]') !== null)).toBe(true);
    expect(node.querySelector('[data-unified-map-place-title]')?.closest('[data-map-fades]')).toBeNull();
    expect(node.querySelector('[data-test-back]')?.closest('[data-map-fades]')).toBeNull();
    expect(node.querySelector('[data-unified-map-notice]')?.closest('[data-map-fades]')).toBeNull();
  });

  test('sans nom de lieu connu, aucun titre, et rien ne saute : la place reste', async () => {
    const node = await mount(top('rest', null));
    expect(node.querySelector('[data-unified-map-place-title]')).toBeNull();
    expect(node.querySelector('[data-unified-map-title-slot]')).not.toBeNull();
  });
});

describe('les boutons flottants', () => {
  test('dessinés à 36 px, sur le verre du thème (lisibles sur un plan clair)', async () => {
    const node = await mount(side('rest'));
    const buttons = [...node.querySelectorAll<HTMLElement>('[data-unified-map-button]')];
    expect(buttons.map((button) => button.getAttribute('data-unified-map-button'))).toEqual(['mode', 'style', 'locate']);
    buttons.forEach((button) => {
      expect(button.style.getPropertyValue('--kit-btn-d')).toBe('36px');
      expect(button.style.getPropertyValue('--kit-btn-slack')).toBe('4px');
      expect(button.getAttribute('data-glass-tone')).toBe('theme');
    });
  });

  test('devant la fiche d’une personne ou une zone, le mode d’affichage des publications se retire', async () => {
    const person = await mount(side('personCard'));
    expect([...person.querySelectorAll('[data-unified-map-button]')].map((button) => button.getAttribute('data-unified-map-button'))).toEqual(['style', 'locate']);
    unmountAll();
    const zone = await mount(side('zone'));
    expect(zone.querySelector('[data-unified-map-button="mode"]')).toBeNull();
  });

  test('en recherche, aucun des trois', async () => {
    const node = await mount(side('search'));
    expect(node.querySelector('[data-unified-map-button]')).toBeNull();
  });
});

const VIEW = { center: { latitude: 48.8566, longitude: 2.3522 }, zoom: 12, width: 390, height: 844 };

const stage = (pans: number[]) => (
  <SharedLocationsMapView
    language="fr"
    locations={[]}
    view={VIEW}
    personOf={() => ({ name: null, initials: '?', avatar: undefined, presence: undefined })}
    formatTime={() => '12:00'}
    status="ready"
    onZoom={() => undefined}
    onPan={(dx) => pans.push(dx)}
    top={<div data-map-fades="" data-test-top="" />}
    side={<div data-test-side="" />}
  />
);

const pointer = (target: Element, type: string, x: number): void => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { clientX: x, clientY: 100, pointerId: 1, button: 0 });
  act(() => {
    target.dispatchEvent(event);
  });
};

describe('pendant que le doigt déplace la carte', () => {
  test('un glisser estompe le chrome à sa place (marque + inerte) sans rien démonter ; relâcher le rend', async () => {
    const pans: number[] = [];
    const node = await mount(stage(pans));
    const section = node.querySelector<HTMLElement>('[data-shared-locations]');
    const map = node.querySelector<HTMLElement>('[role="application"]');
    if (section === null || map === null) throw new Error('carte absente');
    const faded = (): Element[] => [...section.querySelectorAll('[data-map-fades]')];
    expect(faded().length).toBeGreaterThanOrEqual(2);
    expect(section.hasAttribute('data-map-moving')).toBe(false);
    pointer(map, 'pointerdown', 100);
    pointer(map, 'pointermove', 104);
    expect(section.hasAttribute('data-map-moving')).toBe(false);
    pointer(map, 'pointermove', 140);
    expect(section.hasAttribute('data-map-moving')).toBe(true);
    expect(faded().every((part) => part.hasAttribute('inert'))).toBe(true);
    expect(node.querySelector('[data-test-top]')).not.toBeNull();
    pointer(map, 'pointerup', 140);
    expect(section.hasAttribute('data-map-moving')).toBe(false);
    expect(faded().some((part) => part.hasAttribute('inert'))).toBe(false);
  });

  test('un geste annulé rend le chrome aussi', async () => {
    const node = await mount(stage([]));
    const section = node.querySelector<HTMLElement>('[data-shared-locations]');
    const map = node.querySelector<HTMLElement>('[role="application"]');
    if (section === null || map === null) throw new Error('carte absente');
    pointer(map, 'pointerdown', 100);
    pointer(map, 'pointermove', 160);
    expect(section.hasAttribute('data-map-moving')).toBe(true);
    pointer(map, 'pointercancel', 160);
    expect(section.hasAttribute('data-map-moving')).toBe(false);
  });

  test('les durées du fondu viennent de la loi : 120 ms à l’aller, 220 ms au retour', async () => {
    const node = await mount(stage([]));
    const section = node.querySelector<HTMLElement>('[data-shared-locations]');
    expect(section?.style.getPropertyValue('--map-fade-out')).toBe('120ms');
    expect(section?.style.getPropertyValue('--map-fade-in')).toBe('220ms');
  });

  test('le zoom et les boutons flottants s’estompent ensemble, dessinés à 36 px', async () => {
    const node = await mount(stage([]));
    const zoom = [...node.querySelectorAll<HTMLElement>('button')].filter((button) => ['Agrandir la carte', 'Éloigner la carte'].includes(button.getAttribute('aria-label') ?? ''));
    expect(zoom).toHaveLength(2);
    zoom.forEach((button) => {
      expect(button.style.getPropertyValue('--kit-btn-d')).toBe('36px');
      expect(button.closest('[data-map-fades]')).not.toBeNull();
    });
    expect(node.querySelector('[data-test-side]')?.closest('[data-map-fades]')).not.toBeNull();
  });
});
