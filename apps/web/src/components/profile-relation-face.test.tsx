import { beforeAll, describe, expect, test } from 'bun:test';

import type { RelationLevel } from '@meeshy/shared/types/relation';
import { resolveProfileCircleView } from '@meeshy/shared/utils/profile-circle-view';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadProfileNextCatalog } from '@/lib/i18n-profile-next-catalog';
import { circleLadderOf, nextCirclesOf, relationActionsOf } from '@/lib/profile/relation-face';
import { rowOffered } from '@/routes/user-profile-relation-rows';
import { kitMount } from '@/test-support/kit-mount';

import { CircleLadderCard, ProfileNextCircles } from './profile-relation-face';

const { mount, act } = kitMount();

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
  await loadProfileNextCatalog('fr');
});

const viewOf = (viewer: RelationLevel, target: RelationLevel = viewer) =>
  resolveProfileCircleView({
    viewerId: 'me',
    targetId: 'leo',
    grantedByViewer: viewer,
    grantedByTarget: target,
    sharesCommunity: false,
    viewerMinor: 'adult',
    targetMinor: 'adult',
  });

const text = (node: Element | null | undefined) => (node?.textContent ?? '').replace(/\s+/gu, ' ').trim();

describe('« Pour aller plus loin » : les cercles à gagner, jamais un outil fermé un par un', () => {
  test('un Ami voit Proche puis Sang, ce qu’il faut pour chacun, et ce que Proche ouvre — sans aucune valeur protégée', () => {
    const root = mount(<ProfileNextCircles language="fr" steps={nextCirclesOf(viewOf('FRIEND')) ?? []} name="Léo" />);
    expect([...root.querySelectorAll('[data-next-circle]')].map((step) => step.getAttribute('data-next-circle'))).toEqual(['CLOSE', 'BLOOD']);
    expect(text(root.querySelector('[data-next-circle="CLOSE"]'))).toContain('Devenir Proches');
    expect(text(root.querySelector('[data-next-circle="CLOSE"]'))).toContain('Ouvre :');
    expect(text(root.querySelector('[data-next-circle="BLOOD"]'))).toContain('la position en direct');
    expect(root.textContent).not.toMatch(/\d+ ?%/u);
  });

  test('son titre est l’en-tête de section du kit, comme « Notre cercle » et « Sa fiche » (#21806)', () => {
    const root = mount(<ProfileNextCircles language="fr" steps={nextCirclesOf(viewOf('FRIEND')) ?? []} name="Léo" />);
    const section = root.querySelector('[data-profile-next-circles]');
    const title = text(section?.querySelector('[data-kit-section-title]'));
    expect(title).toBe('Pour aller plus loin');
    expect(section?.getAttribute('aria-label')).toBe(title);
  });

  test('depuis Public, devenir Amis passe par une demande à la personne nommée', () => {
    const root = mount(<ProfileNextCircles language="fr" steps={nextCirclesOf(viewOf('PUBLIC')) ?? []} name="Léo" />);
    expect(text(root.querySelector('[data-next-circle="FRIEND"]'))).toContain('Envoie une demande d’ami à Léo');
  });
});

describe('« Pour aller plus loin » dit le prochain pas, et range le suivant derrière un (i) (#24048)', () => {
  const steps = () => nextCirclesOf(viewOf('FRIEND')) ?? [];

  test('le cercle à portée garde sa phrase au repos ; celui d’après la garde lue, repliée, derrière sa question', () => {
    const root = mount(<ProfileNextCircles language="fr" steps={steps()} name="Léo" />);
    const close = root.querySelector('[data-next-circle="CLOSE"]');
    const blood = root.querySelector('[data-next-circle="BLOOD"]');
    expect(close?.querySelector('button')).toBeNull();
    expect(close?.querySelector('.sr-only')).toBeNull();
    expect(text(close)).toContain('Échangez chaque semaine, des semaines d’affilée');
    const hint = blood?.querySelector('button');
    expect(hint?.getAttribute('aria-label')).toBe('Lien de Sang : comment ?');
    expect(hint?.getAttribute('aria-expanded')).toBe('false');
    expect(hint?.style.minHeight).toBe('44px');
    expect(blood?.querySelector('.sr-only')?.textContent).toBe('Échangez chaque semaine des mois durant : l’un propose le Sang, l’autre accepte.');
    expect(text(blood)).toContain('Ouvre : la position en direct');
  });

  test('toucher le (i) déplie la phrase', () => {
    const root = mount(<ProfileNextCircles language="fr" steps={steps()} name="Léo" />);
    const blood = root.querySelector('[data-next-circle="BLOOD"]');
    act(() => blood?.querySelector('button')?.click());
    expect(blood?.querySelector('button')?.getAttribute('aria-expanded')).toBe('true');
    expect(blood?.querySelector('.sr-only')).toBeNull();
  });
});

describe('Notre cercle', () => {
  test('posée sous la ligne de cercle d’un ami, la carte ne redit ni son titre ni le niveau commun', () => {
    const ladder = circleLadderOf(viewOf('FRIEND', 'CLOSE'));
    if (ladder === null) throw new Error('ladder absent');
    const root = mount(<CircleLadderCard language="fr" ladder={ladder} name="Léo" compact />);
    expect(root.querySelector('h2')).toBeNull();
    expect(text(root)).not.toContain('Cercle commun');
    expect(text(root.querySelector('[data-relation-granted="target"]'))).toContain('Proche');
    expect(root.querySelector('[data-relation-circle]')?.getAttribute('aria-label')).toBe('Notre cercle');
  });

  test('dit le niveau commun, ce que chacun accorde, et qui doit accorder pour monter', () => {
    const ladder = circleLadderOf(viewOf('FRIEND', 'ACQUAINTANCE'));
    if (ladder === null) throw new Error('ladder absent');
    const root = mount(<CircleLadderCard language="fr" ladder={ladder} name="Léo" />);
    expect(text(root.querySelector('[data-relation-granted="viewer"]'))).toContain('Ami');
    expect(text(root.querySelector('[data-relation-granted="target"]'))).toContain('Connaissance');
    expect(text(root.querySelector('[data-relation-missing]'))).toContain('Léo doit t’accorder');
  });
});

describe('les rangées existantes suivent le verdict servi, fail-closed', () => {
  test('avec un verdict, seule une action OUVERTE offre sa rangée, quelle que soit l’amitié', () => {
    const items = relationActionsOf(viewOf('FRIEND')) ?? [];
    expect(rowOffered(items, 'talkie', true)).toBe(false);
    expect(rowOffered(items, 'bring', false)).toBe(true);
  });

  test('sans verdict (ancienne passerelle), l’ancien critère reste seul juge', () => {
    expect(rowOffered(null, 'talkie', true)).toBe(true);
    expect(rowOffered(null, 'talkie', false)).toBe(false);
  });
});
