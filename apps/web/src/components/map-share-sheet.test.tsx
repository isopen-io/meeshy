import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { createStore } from 'zustand/vanilla';

import type { RelationLevel } from '@meeshy/shared/types/relation';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import type { ShareCandidate } from '@/lib/shared-locations/share-candidates';
import type { ShareRecentsMemory } from '@/lib/shared-locations/share-recents';
import { EMPTY_ROSTER, type SharedLocationRoster } from '@/lib/shared-locations/shared-location-roster';
import type { SharedLocationSharingCenter, SharedLocationSharingState } from '@/lib/shared-locations/shared-location-sharing';
import { authorInk } from '@/lib/view/author-ink';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MapShareSheet } from './map-share-sheet';

/**
 * LA FEUILLE « PARTAGER MA POSITION » (#22735) — une recherche, un rail de puces à choix unique, une liste à
 * sélection multiple aux couleurs de chacun ; la durée et l'envoi restent ceux de la fiche.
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

afterEach(() => unmountAll());

const person = (userId: string, name: string, circle?: RelationLevel, handle?: string): ShareCandidate => ({
  userId,
  name,
  avatar: undefined,
  ...(circle === undefined ? {} : { circle }),
  ...(handle === undefined ? {} : { handle }),
});

const BOB = person('u-bob', 'Bob', 'BLOOD', 'bobby');
const CYD = person('u-cyd', 'Cyd', 'CLOSE', 'cyd');
const ADA = person('u-ada', 'Ada', 'FRIEND', 'ada_l');
const everyone = [BOB, CYD, ADA];

type ShareRequest = Parameters<SharedLocationSharingCenter['share']>[0];

function sharingOf(roster: SharedLocationRoster = EMPTY_ROSTER) {
  const store = createStore<SharedLocationSharingState>(() => ({ roster, busy: false }));
  const shared: ShareRequest[] = [];
  const center: SharedLocationSharingCenter = {
    store,
    entry: (userId) => store.getState().roster.entries[userId] ?? null,
    showsRow: () => true,
    share: async (request) => {
      shared.push(request);
      return null;
    },
    stopSharing: async () => null,
    reconcile: async () => undefined,
    refresh: () => undefined,
    sync: async () => undefined,
    abandon: () => undefined,
  };
  return { center, shared };
}

function memoryOf(initial: readonly string[] = []) {
  const noted: (readonly string[])[] = [];
  const memory: ShareRecentsMemory = { read: () => initial, note: (sharedWith) => void noted.push(sharedWith) };
  return { memory, noted };
}

const face = () => ({ avatar: undefined, presence: undefined, mood: undefined, ring: null });

const sheet = (props: { readonly candidates?: readonly ShareCandidate[]; readonly center?: SharedLocationSharingCenter; readonly memory?: ShareRecentsMemory }) => (
  <MapShareSheet
    language="fr"
    candidates={props.candidates ?? everyone}
    faceOf={face}
    sharing={props.center ?? sharingOf().center}
    recents={props.memory ?? memoryOf().memory}
    onClose={() => undefined}
  />
);

const rows = (): readonly string[] => [...document.querySelectorAll('[data-map-share-candidate]')].map((row) => row.getAttribute('data-map-share-candidate') ?? '');
const chips = (): readonly string[] => [...document.querySelectorAll('[data-map-share-chip]')].map((chip) => chip.getAttribute('data-map-share-chip') ?? '');
const click = (node: Element | null) => act(async () => (node as HTMLElement | null)?.click());
const hit = (userId: string) => document.querySelector(`[data-map-share-candidate="${userId}"] [data-kit-person-hit]`);
const search = async (text: string) => {
  const field = document.querySelector<HTMLInputElement>('[data-map-share-sheet] input[type="search"]');
  await act(async () => {
    if (field === null) return;
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('la feuille « Partager ma position »', () => {
  test('Tout par défaut : chacun a sa ligne, et une puce par cercle servi', async () => {
    await mount(sheet({}));
    expect(rows()).toEqual(['u-bob', 'u-cyd', 'u-ada']);
    expect(chips()).toEqual(['all', 'blood', 'close', 'friends']);
    expect(document.querySelector('[data-map-share-rail]')?.getAttribute('data-map-share-rail')).toBe('all');
  });

  test('une puce est un choix unique : elle ne garde que son cercle', async () => {
    await mount(sheet({}));
    await click(document.querySelector('[data-map-share-chip="close"]'));
    expect(rows()).toEqual(['u-cyd']);
    expect(document.querySelector('[data-map-share-chip="close"]')?.getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('[data-map-share-chip="all"]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('Récents paraît dès que la mémoire nomme quelqu’un de servi, le plus récent d’abord', async () => {
    await mount(sheet({ memory: memoryOf(['u-ada', 'u-bob']).memory }));
    expect(chips()).toEqual(['all', 'recents', 'blood', 'close', 'friends']);
    await click(document.querySelector('[data-map-share-chip="recents"]'));
    expect(rows()).toEqual(['u-ada', 'u-bob']);
  });

  test('la recherche porte sur le nom et l’identifiant ; le rail sort pendant qu’on cherche', async () => {
    await mount(sheet({}));
    await search('bobb');
    expect(rows()).toEqual(['u-bob']);
    expect(chips()).toEqual([]);
    await search('zzz');
    expect(rows()).toEqual([]);
    expect(document.querySelector('[data-map-share-no-match]')?.textContent).toContain('zzz');
    await search('');
    expect(chips()).toEqual(['all', 'blood', 'close', 'friends']);
  });

  test('une ligne dit l’identifiant et le cercle avec son icône, aux couleurs de la personne', async () => {
    await mount(sheet({}));
    const row = document.querySelector<HTMLElement>('[data-map-share-candidate="u-ada"]');
    expect(row?.textContent).toContain('Ada');
    expect(row?.textContent).toContain('@ada_l');
    expect(row?.querySelector('[data-map-share-circle]')?.getAttribute('data-map-share-circle')).toBe('FRIEND');
    const ink = authorInk({ authorId: 'u-ada', name: 'Ada' });
    expect(row?.style.getPropertyValue('--author-ink-dark')).toBe(ink.dark);
    expect(row?.style.getPropertyValue('--author-ink-light')).toBe(ink.light);
  });

  test('la sélection est multiple, et rien ne part sans elle', async () => {
    await mount(sheet({}));
    const send = () => document.querySelector('[data-map-share-send]');
    expect(send()?.getAttribute('aria-disabled')).toBe('true');
    await click(hit('u-bob'));
    await click(hit('u-ada'));
    expect(hit('u-bob')?.getAttribute('role')).toBe('checkbox');
    expect(hit('u-bob')?.getAttribute('aria-checked')).toBe('true');
    expect(hit('u-ada')?.getAttribute('aria-checked')).toBe('true');
    expect(hit('u-cyd')?.getAttribute('aria-checked')).toBe('false');
    expect(send()?.getAttribute('aria-disabled')).toBeNull();
    await click(hit('u-ada'));
    expect(hit('u-ada')?.getAttribute('aria-checked')).toBe('false');
  });

  test('la sélection survit au changement de puce et à la recherche', async () => {
    await mount(sheet({}));
    await click(hit('u-bob'));
    await click(document.querySelector('[data-map-share-chip="close"]'));
    await click(document.querySelector('[data-map-share-chip="all"]'));
    expect(hit('u-bob')?.getAttribute('aria-checked')).toBe('true');
  });

  test('partager : la durée se choisit dans la même feuille qu’avant, puis chacun reçoit l’envoi et entre dans les récents', async () => {
    const { center, shared } = sharingOf();
    const { memory, noted } = memoryOf();
    await mount(sheet({ center, memory }));
    await click(hit('u-bob'));
    await click(hit('u-ada'));
    await click(document.querySelector('[data-map-share-send]'));
    expect(document.querySelector('[data-share-location-sheet]')).not.toBeNull();
    await click(document.querySelector('[data-share-location-confirm]'));
    await settle();
    expect(shared.map((request) => request.userId)).toEqual(['u-bob', 'u-ada']);
    expect(shared.every((request) => request.durationMinutes === 60 && request.precision === 'city')).toBe(true);
    expect(noted).toEqual([['u-bob', 'u-ada']]);
  });

  test('qui voit déjà ma position garde « Arrêter », et ne se coche pas', async () => {
    const roster: SharedLocationRoster = { ...EMPTY_ROSTER, entries: { 'u-cyd': { precision: 'city', until: Date.now() + 3_600_000 } } } as SharedLocationRoster;
    await mount(sheet({ center: sharingOf(roster).center }));
    const row = document.querySelector('[data-map-share-candidate="u-cyd"]');
    expect(row?.querySelector('[data-share-location-stop]')).not.toBeNull();
    expect(hit('u-cyd')).toBeNull();
    expect(hit('u-bob')).not.toBeNull();
    expect(document.querySelector('[data-map-share-send]')).not.toBeNull();
  });

  test('tous voient déjà ma position : aucun bouton de partage sans effet', async () => {
    const roster: SharedLocationRoster = { ...EMPTY_ROSTER, entries: { 'u-cyd': { precision: 'city', until: Date.now() + 3_600_000 } } } as SharedLocationRoster;
    await mount(sheet({ candidates: [CYD], center: sharingOf(roster).center }));
    expect(document.querySelector('[data-share-location-stop]')).not.toBeNull();
    expect(document.querySelector('[data-map-share-send]')).toBeNull();
  });

  test('une seule personne proposée : ni recherche ni rail, et elle est déjà cochée', async () => {
    await mount(sheet({ candidates: [ADA] }));
    expect(document.querySelector('[data-map-share-sheet] input[type="search"]')).toBeNull();
    expect(chips()).toEqual([]);
    expect(hit('u-ada')?.getAttribute('aria-checked')).toBe('true');
  });

  test('personne à proposer : la feuille le dit', async () => {
    await mount(sheet({ candidates: [] }));
    expect(document.querySelector('[data-map-share-sheet]')?.textContent).toContain('Aucun proche');
  });
});
