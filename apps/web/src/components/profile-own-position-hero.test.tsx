import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { createStore } from 'zustand/vanilla';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { EMPTY_ROSTER, type SharedLocationRoster } from '@/lib/shared-locations/shared-location-roster';
import type { SharedLocationSharingState } from '@/lib/shared-locations/shared-location-sharing';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileOwnPositionHero, type OwnLastPosition } from './profile-own-position-hero';

/**
 * MA FICHE MONTRE MA DERNIÈRE POSITION CONNUE (#20242, iso `ProfileOwnPositionPreview`) — seulement quand ma position
 * PART (au moins une personne la voit) et que le navigateur en connaît une sans rien demander : le bloc héros, avec
 * son heure, quel que soit son âge. Sinon rien, jamais une carte vide.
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

const SHARING: SharedLocationRoster = {
  ...EMPTY_ROSTER,
  entries: { ['b'.repeat(24)]: { precision: 'exact', until: Date.now() + 3_600_000 } },
};

const storeOf = (roster: SharedLocationRoster) => createStore<SharedLocationSharingState>(() => ({ roster, busy: false }));

const known = (ageMs: number): OwnLastPosition => ({ fix: { latitude: 48.85, longitude: 2.35, accuracy: 30 }, at: Date.now() - ageMs });

describe('le bloc héros de ma dernière position', () => {
  test('ma position part et le navigateur en connaît une : la carte et son heure, même ancienne', async () => {
    const node = await mount(<ProfileOwnPositionHero language="fr" name="Moi" sharing={storeOf(SHARING)} locate={async () => known(3 * 3_600_000)} />);
    await settle();
    await act(async () => undefined);
    const hero = node.querySelector('[data-profile-where-hero]');
    expect(hero).not.toBeNull();
    expect(hero?.textContent).toMatch(/à .*\d{2}:\d{2}/);
    expect(hero?.textContent).not.toContain('Dernière position');
    expect(hero?.getAttribute('aria-label')).toContain('Dernière position · à ');
  });

  test('une position toute récente : « à l’instant »', async () => {
    const node = await mount(<ProfileOwnPositionHero language="fr" name="Moi" sharing={storeOf(SHARING)} locate={async () => known(10_000)} />);
    await settle();
    expect(node.querySelector('[data-profile-where-hero]')?.textContent).toContain('à l’instant');
    expect(node.querySelector('[data-profile-where-hero]')?.textContent).not.toContain('Dernière position');
  });

  test('ma position ne part pas : rien, et on ne demande même pas où je suis', async () => {
    let asked = 0;
    const node = await mount(
      <ProfileOwnPositionHero
        language="fr"
        name="Moi"
        sharing={storeOf(EMPTY_ROSTER)}
        locate={async () => {
          asked += 1;
          return known(0);
        }}
      />,
    );
    await settle();
    expect(node.querySelector('[data-profile-where-hero]')).toBeNull();
    expect(asked).toBe(0);
  });

  test('le navigateur ne connaît aucune position : rien, jamais une carte vide', async () => {
    const node = await mount(<ProfileOwnPositionHero language="fr" name="Moi" sharing={storeOf(SHARING)} locate={async () => null} />);
    await settle();
    expect(node.querySelector('[data-profile-where-hero]')).toBeNull();
  });
});

describe('l’entrée « Ma position » de mon profil (#21567)', () => {
  test('je ne partage pas encore : l’entrée se lit « Ma position · Partager », « Partagée avec personne » reste dit (#24048)', async () => {
    const node = await mount(<ProfileOwnPositionHero language="fr" name="Moi" sharing={storeOf(EMPTY_ROSTER)} locate={async () => known(0)} />);
    await settle();
    const entry = node.querySelector<HTMLButtonElement>('[data-own-position-entry]');
    expect(entry).not.toBeNull();
    expect(entry?.textContent).toContain('Ma position');
    expect(entry?.textContent).toContain('Partager');
    expect(entry?.textContent).not.toContain('Partagée avec personne');
    expect(entry?.querySelector('[data-own-position-viewers]')).toBeNull();
    expect(entry?.getAttribute('aria-label')).toBe('Ma position, Partagée avec personne');
  });

  test('toucher l’entrée ouvre la carte centrée sur moi ET la feuille de partage', async () => {
    const opened: string[] = [];
    const node = await mount(<ProfileOwnPositionHero language="fr" name="Moi" sharing={storeOf(EMPTY_ROSTER)} locate={async () => null} open={(url) => opened.push(url)} />);
    await settle();
    await act(async () => node.querySelector<HTMLButtonElement>('[data-own-position-entry]')?.click());
    expect(opened).toEqual(['/positions?share=1']);
  });

  test('ma position part et se connaît : le bloc héros ouvre la même adresse, et l’œil compte ceux qui la voient', async () => {
    const opened: string[] = [];
    const node = await mount(<ProfileOwnPositionHero language="fr" name="Moi" sharing={storeOf(SHARING)} locate={async () => known(0)} open={(url) => opened.push(url)} />);
    await settle();
    await act(async () => undefined);
    const entry = node.querySelector('[data-own-position-entry]');
    const viewers = entry?.querySelector('[data-own-position-viewers]');
    expect(viewers?.querySelector('svg')).not.toBeNull();
    expect(viewers?.textContent).toBe('1');
    expect(entry?.textContent).not.toContain('Visible par');
    expect(entry?.getAttribute('aria-label')).toBe('Ma position, Visible par 1 personne');
    await act(async () => node.querySelector<HTMLButtonElement>('[data-profile-where-hero]')?.click());
    expect(opened).toEqual(['/positions?share=1']);
  });
});
