import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import type { MapPublication } from '@/lib/map/publications';

import { MapPublicationsLayer } from './map-publications-layer';

/**
 * LA VILLE D'ORIGINE SUR LA CARTE (spec 2026-12-06 § 1) — une publication plantée à son LIEU garde son épingle
 * précise ; plantée à sa VILLE d'origine, elle devient une zone diffuse libellée du nom de la ville, jamais une épingle.
 */

beforeAll(async () => {
  await loadCirclesCatalog('fr');
});

const view = { center: { latitude: 48.88, longitude: 2.3 }, zoom: 12, width: 400, height: 600 };

const publication = (id: string, latitude: number, longitude: number, geo: Pick<MapPublication, 'geoSource' | 'originCity'>): MapPublication => ({
  id,
  kind: 'POST',
  point: { latitude, longitude },
  distanceMeters: null,
  post: { id, type: 'POST', createdAt: '2026-12-06T00:00:00.000Z', author: { id: 'u1', username: 'ada', displayName: 'Ada' } } as unknown as MapPublication['post'],
  ...geo,
});

const render = (publications: readonly MapPublication[]) =>
  renderToStaticMarkup(
    <MapPublicationsLayer language="fr" view={view} radiusKm={3} cellDegrees={0.05} mode="pins" cells={[]} publications={publications} onOpen={() => undefined} onZone={() => undefined} />,
  );

describe('le lieu et la ville d’origine sur la carte', () => {
  test('LIEU : une épingle précise ; ORIGINE : une zone libellée de sa ville, sans épingle', () => {
    const html = render([publication('p1', 48.87, 2.31, { geoSource: 'PLACE', originCity: null }), publication('o1', 48.9, 2.3, { geoSource: 'ORIGIN', originCity: 'Courbevoie' })]);
    expect(html).toContain('data-map-publication-pin="p1"');
    expect(html).not.toContain('data-map-publication-pin="o1"');
    expect(html).toContain('data-map-origin-zone="48.9,2.3"');
    expect(html).toMatch(/data-map-origin-city=""[^>]*>Courbevoie</);
    expect(html).toContain('aria-label="Publication, Courbevoie"');
    expect(html).not.toContain('Ada');
  });

  test('la zone couvre sa maille de ville, bien plus large qu’une épingle', () => {
    const html = render([publication('o1', 48.9, 2.3, { geoSource: 'ORIGIN', originCity: 'Courbevoie' })]);
    const width = Number(/data-map-origin-zone="[^"]+"[^>]*style="[^"]*width:(\d+(?:\.\d+)?)px/.exec(html)?.[1]);
    expect(width).toBeGreaterThan(44);
  });

  test('plusieurs publications de la même ville : UNE zone', () => {
    const html = render([publication('o1', 48.9, 2.3, { geoSource: 'ORIGIN', originCity: 'Courbevoie' }), publication('o2', 48.9, 2.3, { geoSource: 'ORIGIN', originCity: 'Courbevoie' })]);
    expect(html.match(/data-map-origin-zone=/g)).toHaveLength(1);
  });
});
