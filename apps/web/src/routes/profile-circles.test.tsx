import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { profileCirclesSummary } from '@/lib/relations/profile-circles';
import type { RelationLink } from '@/lib/api/relations';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileCirclesSection } from './profile-circles';

/**
 * « MES CERCLES » SUR MA FICHE (#18593, iso `ProfileCirclesSection` #18590) —
 * cinq pastilles et leurs comptes servis, « N demandes à répondre », et
 * « Inviter quelqu'un » qui ferme la carte. Rien d'inventé tant que rien n'est
 * servi.
 */

beforeAll(async () => {
  ensureHappyDomRegistered();
  await Promise.all(
    (['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'] as const).flatMap((language) => [loadInterfaceCatalog(language), loadCirclesCatalog(language)]),
  );
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const link = (userId: string, effectiveLevel: RelationLink['effectiveLevel']): RelationLink => ({
  userId,
  effectiveLevel,
  grantedByMe: effectiveLevel,
  since: null,
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor: null,
});

const dom = (html: string): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host;
};

const render = (props: Partial<Parameters<typeof ProfileCirclesSection>[0]> = {}) =>
  dom(
    renderToStaticMarkup(
      <ProfileCirclesSection
        language="fr"
        summary={profileCirclesSummary({ links: [link('a', 'FRIEND'), link('b', 'BLOOD')], pending: { count: 2, more: false } })}
        phase="counts"
        onRetry={() => undefined}
        {...props}
      />,
    ),
  );

describe('mes cercles sur ma fiche', () => {
  test('cinq pastilles dans l’ordre de l’échelle, chacune avec son nom et son compte, qui ouvrent Mes cercles', () => {
    const host = render();
    const pills = [...host.querySelectorAll<HTMLAnchorElement>('[data-profile-circle]')];
    expect(pills.map((pill) => pill.getAttribute('data-profile-circle'))).toEqual(['COMMUNITY', 'ACQUAINTANCE', 'FRIEND', 'CLOSE', 'BLOOD']);
    expect(pills.map((pill) => pill.querySelector('[data-circle-count]')?.textContent)).toEqual(['0', '0', '1', '0', '1']);
    expect(pills[2]?.textContent).toContain('Ami');
    expect(pills.every((pill) => pill.getAttribute('href') === '/discover?onglet=circles')).toBe(true);
    expect(pills[2]?.getAttribute('aria-label')).toBe('Ami, 1 : ouvrir Mes cercles');
  });

  test('les demandes en attente se disent et mènent aux demandes ; aucune, rien', () => {
    const requests = render().querySelector<HTMLAnchorElement>('[data-profile-circle-requests]');
    expect(requests?.textContent).toBe('2');
    expect(requests?.getAttribute('aria-label')).toBe('2 demandes à répondre');
    expect(requests?.getAttribute('href')).toBe('/discover?onglet=requests');
    const none = render({ summary: profileCirclesSummary({ links: [], pending: null }) });
    expect(none.querySelector('[data-profile-circle-requests]')).toBeNull();
    const one = render({ summary: profileCirclesSummary({ links: [], pending: { count: 1, more: false } }) });
    expect(one.querySelector('[data-profile-circle-requests]')?.getAttribute('aria-label')).toBe('1 demande à répondre');
  });

  test('« Inviter quelqu’un » ferme la carte et mène au parrainage', () => {
    const invite = render().querySelector<HTMLAnchorElement>('[data-profile-circle-invite]');
    expect(invite?.textContent).toContain('Inviter quelqu');
    expect(invite?.getAttribute('href')).toBe('/links/affiliate');
  });

  test('sans aucun lien : cinq zéros et la phrase d’orientation', () => {
    const host = render({ summary: profileCirclesSummary({ links: [], pending: null }) });
    expect(host.querySelectorAll('[data-profile-circle]')).toHaveLength(5);
    expect(host.textContent).toContain('Tes cercles se remplissent à mesure que tu échanges');
  });

  test('rien de servi encore : les pastilles sans compte inventé', () => {
    const host = render({ phase: 'loading', summary: profileCirclesSummary({ links: [], pending: null }) });
    expect(host.querySelectorAll('[data-profile-circle]')).toHaveLength(5);
    expect(host.querySelector('[data-circle-count]')).toBeNull();
    expect(host.textContent).not.toContain('Tes cercles se remplissent');
  });

  test('rien de servi et la lecture a échoué : l’état indisponible et « Réessayer »', () => {
    const error = render({ phase: 'error', summary: profileCirclesSummary({ links: [], pending: null }) });
    expect(error.textContent).toContain('Mes cercles sont indisponibles');
    expect(error.querySelector('[data-profile-circles-retry]')).not.toBeNull();
    expect(error.querySelector('[data-profile-circle]')).toBeNull();
    const offline = render({ phase: 'offline', summary: profileCirclesSummary({ links: [], pending: null }) });
    expect(offline.textContent).toContain('Hors ligne — Mes cercles reviendront avec le réseau');
  });

  test('pendant la relecture des cercles, « Réessayer » attend et le dit', () => {
    const host = render({ phase: 'error', retrying: true, summary: profileCirclesSummary({ links: [], pending: null }) });
    expect(host.querySelector('[data-profile-circles-retry]')?.getAttribute('aria-busy')).toBe('true');
  });
});

/**
 * À 320 POINTS, LES CINQ PASTILLES PARTAGENT LA LARGEUR (#26874) — un plancher
 * de 48 px par pastille, et 44 px sur le lien, ne laisse pas cinq colonnes
 * partager 320 px : le dernier cercle (« Sang », « Blut ») sort de sa carte.
 * La structure rendue doit donc libérer ce plancher — chaque `li` prend sa
 * part (`flex: 1 1 0`, `min-w-0`) — sans tronquer les libellés ni descendre
 * sous 44 px de haut. Le rendu en allemand porte les libellés longs
 * (« Bekannter », « Vertrauter ») et un compte à deux chiffres.
 */
describe('à 320 points, dans les sept langues (#26874)', () => {
  const minWidthFloor = (element: Element): number => {
    const match = /min-width:\s*(\d+(?:\.\d+)?)px/.exec(element.getAttribute('style') ?? '');
    return match === null ? 0 : Number(match[1]);
  };
  const minHeightOf = (element: Element): number => {
    const match = /min-height:\s*(\d+(?:\.\d+)?)px/.exec(element.getAttribute('style') ?? '');
    return match === null ? 0 : Number(match[1]);
  };
  const sharesFlexSpace = (element: Element): boolean =>
    element.classList.contains('flex-1') ||
    /flex-\[1_1_0\]/.test(element.className) ||
    /flex:\s*1\s+1\s+0/.test(element.getAttribute('style') ?? '');

  test('chaque pastille partage la largeur, sans plancher de largeur ni troncature, hauteur ≥ 44', () => {
    for (const language of ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'] as const) {
      const host = render({ language });
      const pills = [...host.querySelectorAll<HTMLAnchorElement>('[data-profile-circle]')];
      expect(pills).toHaveLength(5);
      for (const pill of pills) {
        const li = pill.closest('li');
        expect(li).not.toBeNull();
        if (li === null) continue;
        expect(sharesFlexSpace(li)).toBe(true);
        expect(minWidthFloor(li)).toBe(0);
        expect(minWidthFloor(pill)).toBe(0);
        expect(minHeightOf(pill)).toBeGreaterThanOrEqual(44);
        expect(pill.querySelector('[data-circle-label]')?.className ?? '').not.toContain('truncate');
      }
    }
  });

  test('en allemand : les cinq libellés entiers, un compte à deux chiffres, et les demandes nommées par leur compte', () => {
    const links = [...Array.from({ length: 12 }, (_, index) => link(`f${index}`, 'FRIEND' as const)), link('blood', 'BLOOD')];
    const host = render({ language: 'de', summary: profileCirclesSummary({ links, pending: { count: 3, more: false } }) });
    const pills = [...host.querySelectorAll<HTMLAnchorElement>('[data-profile-circle]')];
    expect(pills.map((pill) => pill.querySelector('[data-circle-label]')?.textContent)).toEqual(['Community', 'Bekannter', 'Freund', 'Vertrauter', 'Blut']);
    expect(pills.map((pill) => pill.querySelector('[data-circle-count]')?.textContent)).toEqual(['0', '0', '12', '0', '1']);
    expect(pills[4]?.getAttribute('aria-label')).toBe('Blut, 1: Meine Kreise öffnen');
    const bloodColumn = pills[4]?.closest('li');
    expect(bloodColumn === null ? false : sharesFlexSpace(bloodColumn)).toBe(true);
    expect(bloodColumn === null ? -1 : minWidthFloor(bloodColumn)).toBe(0);
    const requests = host.querySelector<HTMLAnchorElement>('[data-profile-circle-requests]');
    expect(requests?.textContent).toBe('3');
    expect(requests?.getAttribute('aria-label')).toBe('3 Anfragen zu beantworten');
    expect(requests === null ? 0 : minHeightOf(requests)).toBeGreaterThanOrEqual(44);
  });
});
