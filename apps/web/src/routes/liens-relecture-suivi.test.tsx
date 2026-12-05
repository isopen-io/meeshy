import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { MyTrackingLink, TrackingClick } from '@/lib/api/my-tracking-links';
import { loadTrackingLinkClicks } from '@/lib/api/my-tracking-links';
import type { HttpTransport } from '@/lib/api/http';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { LinksLoadError } from './links-parts';
import { RecentClicks, TrackingMeasures, type MeasureQuery } from './tracking-link-measures';
import { TrackingClicksChart, TrackingFigures } from './tracking-link-insights';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, rerender, unmountAll, click: press } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(unmountAll);

const NOW = new Date('2026-10-10T12:00:00.000Z');

const click = (index: number, clickedAt: string): TrackingClick => ({
  id: `c${index}`,
  country: 'France',
  city: 'Lyon',
  device: 'mobile',
  browser: 'Safari',
  socialSource: null,
  redirectStatus: 'confirmed',
  clickedAt,
});

const trackingLink = (overrides: Partial<MyTrackingLink> = {}): MyTrackingLink => ({
  token: 'rentree',
  name: 'Rentrée',
  campaign: null,
  source: null,
  medium: null,
  originalUrl: 'https://meeshy.me/decouvrir',
  totalClicks: 1,
  uniqueClicks: 1,
  isActive: true,
  expiresAt: null,
  createdAt: '2026-09-01T08:00:00.000Z',
  lastClickedAt: null,
  ...overrides,
});

describe('la courbe et les derniers clics lisent la même page de cinquante clics', () => {
  test('la lecture demande cinquante clics, comme iOS', async () => {
    const paths: string[] = [];
    const transport = {
      request: async (request: { readonly path: string }) => {
        paths.push(request.path);
        return { ok: true, data: { clicks: [] } };
      },
    } as unknown as HttpTransport;
    await loadTrackingLinkClicks({ source: 'gateway', transport, token: 'rentree' });
    expect(paths[0]).toContain('limit=50');
  });

  test('trente clics lus : la courbe « Tout » les compte tous, la liste en montre vingt', async () => {
    const recent = Array.from({ length: 5 }, (_, index) => click(index, '2026-10-09T12:00:00.000Z'));
    const older = Array.from({ length: 25 }, (_, index) => click(index + 5, '2026-09-01T12:00:00.000Z'));
    const clicks = [...recent, ...older];
    const host = await mount(<TrackingClicksChart language="fr" clicks={clicks} lastClickedAt="2026-10-09T12:00:00.000Z" isLoading={false} now={NOW} />);
    await press(host.querySelector<HTMLButtonElement>('[data-tracking-period="all"]'));
    expect(host.innerHTML).toContain('30 clics sur la période');
    const list = renderToStaticMarkup(<RecentClicks language="fr" clicks={clicks} />);
    expect(list.match(/data-recent-click=/gu)?.length).toBe(20);
  });
});

describe('la courbe se lit au singulier quand il le faut', () => {
  test('un jour à un clic se dit « 1 clic », une période à un clic aussi', () => {
    const html = renderToStaticMarkup(<TrackingClicksChart language="fr" clicks={[click(0, '2026-10-10T08:00:00.000Z')]} lastClickedAt="2026-10-10T08:00:00.000Z" isLoading={false} now={NOW} />);
    expect(html).toContain('1 clic sur la période');
    expect(html).not.toContain('1 clics');
    expect(html).toContain('10 oct., 1 clic<');
  });
});

describe('un lien jamais cliqué ne le dit qu’une fois', () => {
  test('sans dernier clic, la courbe n’ajoute pas de légende', () => {
    const html = renderToStaticMarkup(<TrackingClicksChart language="fr" clicks={[]} lastClickedAt={null} isLoading={false} now={NOW} />);
    expect(html).not.toContain('data-tracking-last-click');
  });
});

describe('les chiffres de la fiche roulent quand ils arrivent', () => {
  test('les compteurs du cache puis ceux des mesures : le chiffre roule', async () => {
    const host = await mount(<TrackingFigures language="fr" link={trackingLink({ totalClicks: 3 })} stats={null} isLoading={false} />);
    await rerender(host, <TrackingFigures language="fr" link={trackingLink({ totalClicks: 3 })} stats={{ totalClicks: 12, uniqueClicks: 9, countries: [], devices: [], browsers: [], socialSources: [] }} isLoading={false} />);
    expect(host.querySelector('[data-tracking-figure="clicks"] [data-rolling]')).not.toBeNull();
  });
});

const query = <T,>(over: Partial<MeasureQuery<T>> = {}): MeasureQuery<T> => ({ data: undefined, isPending: false, isError: false, isFetching: false, refetch: () => undefined, ...over });

describe('une fiche de suivi qui n’a pas pu lire ses mesures le dit une fois', () => {
  test('stats et clics en échec : une seule rangée d’erreur, ni courbe, ni ventilations, ni derniers clics', async () => {
    const retried: string[] = [];
    const host = await mount(
      <TrackingMeasures
        language="fr"
        link={trackingLink({ lastClickedAt: null })}
        stats={query({ isError: true, refetch: () => retried.push('stats') })}
        clicks={query({ isError: true, refetch: () => retried.push('clicks') })}
        now={NOW}
      />,
    );
    expect(host.querySelectorAll('[data-links-section-error]').length).toBe(1);
    expect(host.textContent).toContain('Impossible de charger les mesures');
    expect(host.textContent).not.toContain('vos liens');
    expect(host.textContent).not.toContain('Aucun clic');
    expect(host.querySelector('[data-tracking-chart]')).toBeNull();
    expect(host.querySelector('[data-recent-clicks]')).toBeNull();
    await press(host.querySelector<HTMLButtonElement>('[data-links-section-retry]'));
    expect(retried.sort()).toEqual(['clicks', 'stats']);
  });

  test('pendant la relecture, « Réessayer » est occupé', async () => {
    const host = await mount(<TrackingMeasures language="fr" link={trackingLink()} stats={query({ isError: true, isFetching: true })} clicks={query({ isError: true })} now={NOW} />);
    expect(host.querySelector('[data-links-section-retry]')?.getAttribute('aria-busy')).toBe('true');
  });

  test('servies, la courbe et les derniers clics sont là', async () => {
    const host = await mount(
      <TrackingMeasures
        language="fr"
        link={trackingLink()}
        stats={query({ data: { totalClicks: 1, uniqueClicks: 1, countries: [], devices: [], browsers: [], socialSources: [] } })}
        clicks={query({ data: [click(0, '2026-10-10T08:00:00.000Z')] })}
        now={NOW}
      />,
    );
    expect(host.querySelector('[data-tracking-chart]')).not.toBeNull();
    expect(host.querySelector('[data-recent-clicks]')).not.toBeNull();
    expect(host.querySelector('[data-links-section-error]')).toBeNull();
  });
});

describe('« Réessayer » après une panne montre qu’il relit', () => {
  test('pendant la relecture, le bouton de la panne est occupé ; au repos, il ne l’est pas', () => {
    expect(renderToStaticMarkup(<LinksLoadError language="fr" retrying onRetry={() => undefined} />)).toMatch(/data-links-retry[^>]*aria-busy="true"|aria-busy="true"[^>]*data-links-retry/u);
    expect(renderToStaticMarkup(<LinksLoadError language="fr" retrying={false} onRetry={() => undefined} />)).not.toContain('aria-busy="true"');
  });
});
