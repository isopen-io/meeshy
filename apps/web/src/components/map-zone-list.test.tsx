import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { ALL_PUBLICATION_KINDS, type PublicationKind } from '@/lib/map/publications';

import { MapZoneList } from './map-zone-list';

/**
 * LES ZONES PEINTES, EN LISTE NOMMÉE (#21626) — ce qu'un lecteur d'écran parcourt à la place des halos muets :
 * une section nommée, des lignes-boutons au moins 44 px, chacune nommée par son nombre et ses types, dans l'ordre
 * servi par `paintedZones`. Sans zone peinte, la section ne se monte pas (#21420).
 */

beforeAll(async () => {
  await loadCirclesCatalog('fr');
});

type KindCountsFixture = Readonly<Record<PublicationKind, number>>;

type PaintedZoneFixture = {
  readonly cell: {
    readonly cellLat: number;
    readonly cellLng: number;
    readonly count: number;
    readonly byType?: { readonly POST: number; readonly REEL: number; readonly STORY: number; readonly STATUS?: number };
  };
  readonly count: number | null;
  readonly counts: KindCountsFixture | null;
};

const render = (zones: readonly PaintedZoneFixture[], enabled: ReadonlySet<PublicationKind> = ALL_PUBLICATION_KINDS) =>
  renderToStaticMarkup(<MapZoneList language="fr" zones={zones} enabled={enabled} onOpen={() => undefined} />);

const rowsOf = (html: string): readonly { readonly row: string; readonly label: string; readonly tag: string }[] =>
  [...html.matchAll(/<button[^>]*>/g)].map((match) => {
    const tag = match[0] ?? '';
    return { row: /data-map-zone-row="([^"]*)"/.exec(tag)?.[1] ?? '', label: /aria-label="([^"]*)"/.exec(tag)?.[1] ?? '', tag };
  });

const labelledSection = (html: string): { readonly labelledBy: string; readonly headingTag: string; readonly heading: string } => {
  const section = /<section[^>]*data-map-zone-list[^>]*>/.exec(html)?.[0] ?? '';
  const labelledBy = /aria-labelledby="([^"]*)"/.exec(section)?.[1] ?? '';
  const headingTag = /<h2[^>]*>[^<]*<\/h2>/.exec(html)?.[0] ?? '';
  return { labelledBy, headingTag, heading: /<h2[^>]*>([^<]*)<\/h2>/.exec(headingTag)?.[1] ?? '' };
};

describe('la liste des zones peintes (#21626)', () => {
  test('une section nommée, des lignes dans l’ordre servi, chacune un bouton de 44 px au focus visible', () => {
    const html = render([
      { cell: { cellLat: 48.85, cellLng: 2.35, count: 8, byType: { POST: 1, REEL: 6, STORY: 1 } }, count: 8, counts: { POST: 1, REEL: 6, STORY: 1, STATUS: 0 } },
      { cell: { cellLat: 48.86, cellLng: 2.36, count: 3, byType: { POST: 3, REEL: 0, STORY: 0 } }, count: 3, counts: { POST: 3, REEL: 0, STORY: 0, STATUS: 0 } },
    ]);
    const { labelledBy, headingTag, heading } = labelledSection(html);
    expect(heading).toBe('Zones de publications');
    expect(labelledBy).not.toBe('');
    expect(headingTag).toContain(`id="${labelledBy}"`);
    expect(html).toContain('<ul');
    const rows = rowsOf(html);
    expect(rows.map((row) => row.row)).toEqual(['48.85,2.35', '48.86,2.36']);
    for (const row of rows) {
      expect(row.tag).toContain('type="button"');
      expect(row.tag).toContain('min-h-[44px]');
      expect(row.tag).toContain('focus-visible:outline-2');
    }
  });

  test('chaque ligne porte nombre + type dans son nom, avec le décompte de chaque type allumé', () => {
    const html = render([{ cell: { cellLat: 48.85, cellLng: 2.35, count: 7, byType: { POST: 5, REEL: 2, STORY: 0 } }, count: 7, counts: { POST: 5, REEL: 2, STORY: 0, STATUS: 0 } }]);
    const [row] = rowsOf(html);
    expect(row?.label).toContain('7 publications dans cette zone');
    expect(row?.label).toContain('surtout des posts');
    expect(row?.label).toContain('5 Posts');
    expect(row?.label).toContain('2 Réels');
    expect(row?.label).not.toContain('Stories');
    expect(row?.label).not.toMatch(/\d+\s*(km|m)\b/);
  });

  test('une zone mêlée dit sa répartition au lieu d’un seul type, et le singulier garde son « 1 publication »', () => {
    const html = render([
      { cell: { cellLat: 1, cellLng: 1, count: 5, byType: { POST: 2, REEL: 2, STORY: 1 } }, count: 5, counts: { POST: 2, REEL: 2, STORY: 1, STATUS: 0 } },
      { cell: { cellLat: 2, cellLng: 2, count: 1, byType: { POST: 1, REEL: 0, STORY: 0 } }, count: 1, counts: { POST: 1, REEL: 0, STORY: 0, STATUS: 0 } },
    ]);
    const [mixed, single] = rowsOf(html);
    expect(mixed?.label).toContain('5 publications dans cette zone');
    expect(mixed?.label).toContain('zone mêlée');
    expect(mixed?.label).not.toContain('surtout');
    expect(mixed?.label).toContain('2 Posts');
    expect(mixed?.label).toContain('2 Réels');
    expect(mixed?.label).toContain('1 Stories');
    expect(single?.label).toContain('1 publication dans cette zone');
    expect(single?.label).not.toContain('1 publications');
    expect(single?.label).toContain('surtout des posts');
  });

  test('la zone sans compte dit « des publications », sans chiffre inventé, et la zone mêlée aussi', () => {
    const html = render([{ cell: { cellLat: 48.88, cellLng: 2.4, count: 1 }, count: null, counts: null }]);
    const [row] = rowsOf(html);
    expect(row?.row).toBe('48.88,2.4');
    expect(row?.label).toContain('Des publications dans cette zone');
    expect(row?.label).toContain('zone mêlée');
    expect(row?.label).not.toMatch(/\d+ publication/);
  });

  test('un type éteint ne paraît ni dans le nom ni dans le décompte', () => {
    const html = render(
      [{ cell: { cellLat: 1, cellLng: 1, count: 11, byType: { POST: 4, REEL: 6, STORY: 0 } }, count: 4, counts: { POST: 4, REEL: 0, STORY: 0, STATUS: 0 } }],
      new Set(['POST'] as const),
    );
    const [row] = rowsOf(html);
    expect(row?.label).toContain('4 publications dans cette zone');
    expect(row?.label).toContain('surtout des posts');
    expect(row?.label).toContain('4 Posts');
    expect(row?.label).not.toContain('Réels');
    expect(row?.label).not.toContain('6');
  });

  test('vide : rien ne se monte, aucun « rien ici »', () => {
    expect(render([])).toBe('');
  });
});
