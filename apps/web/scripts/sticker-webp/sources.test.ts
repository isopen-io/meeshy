import { describe, expect, test } from 'bun:test';

import { CATALOGUE_WEBP_EXPECTED, catalogueWebpCount, catalogueWebpSource, catalogueWebpSources, formatCatalogueWebpCount } from './sources';

const missing = (cause = 'parité 2.00 % (filter)') => ['0123abcd', cause] as const;

describe('catalogueWebpSource — l’identité héritée et la langue d’un dessin sans film', () => {
  test('un dossier dessiné dans une seule langue sert tout le monde : sa variante est « * »', () => {
    expect(catalogueWebpSource('fait-main', 'agacement-ca-m-enerve')).toEqual({
      ok: true,
      source: { id: 'cat.fait-main.agacement-ca-m-enerve', lang: '*', folder: 'fait-main', name: 'agacement-ca-m-enerve', svg: 'svg/fait-main/agacement-ca-m-enerve.svg' },
    });
  });

  test('l’original d’un pack écrit est dans sa langue d’écriture, la première où il est dessiné', () => {
    expect(catalogueWebpSource('moqueurs', 'ah-bah-bravo-lasercut')).toEqual({
      ok: true,
      source: { id: 'cat.moqueurs.ah-bah-bravo-lasercut', lang: 'fr', folder: 'moqueurs', name: 'ah-bah-bravo-lasercut', svg: 'svg/moqueurs/ah-bah-bravo-lasercut.svg' },
    });
  });

  test('une variante d’un pack écrit garde l’identité de l’original, dans la langue de son sous-dossier', () => {
    expect(catalogueWebpSource('moqueurs/ar', 'ah-bah-bravo-lasercut')).toEqual({
      ok: true,
      source: { id: 'cat.moqueurs.ah-bah-bravo-lasercut', lang: 'ar', folder: 'moqueurs/ar', name: 'ah-bah-bravo-lasercut', svg: 'svg/moqueurs/ar/ah-bah-bravo-lasercut.svg' },
    });
  });

  test('un dossier que le catalogue ne déclare pas est refusé', () => {
    expect(catalogueWebpSource('inconnu', 'bravo')).toEqual({ ok: false, refusal: { folder: 'inconnu', name: 'bravo', reason: 'unknown-folder' } });
  });

  test('un pack que le client redessine (Mee) n’a pas de dessin à rendre', () => {
    expect(catalogueWebpSource('mee', 'mee-coucou')).toEqual({ ok: false, refusal: { folder: 'mee', name: 'mee-coucou', reason: 'not-drawn-as-svg' } });
  });

  test('une langue où le pack n’est pas dessiné est refusée, comme un pack dessiné dans une seule langue', () => {
    expect(catalogueWebpSource('fait-main/en', 'bravo')).toEqual({ ok: false, refusal: { folder: 'fait-main/en', name: 'bravo', reason: 'language-not-drawn' } });
    expect(catalogueWebpSource('moqueurs/zh', 'bravo')).toEqual({ ok: false, refusal: { folder: 'moqueurs/zh', name: 'bravo', reason: 'language-not-drawn' } });
  });

  test('la langue d’écriture vit à la racine du pack, jamais dans un sous-dossier', () => {
    expect(catalogueWebpSource('moqueurs/fr', 'bravo')).toEqual({ ok: false, refusal: { folder: 'moqueurs/fr', name: 'bravo', reason: 'language-not-drawn' } });
  });

  test('un dossier imbriqué plus profond qu’une langue est refusé', () => {
    expect(catalogueWebpSource('moqueurs/en/x', 'bravo')).toEqual({ ok: false, refusal: { folder: 'moqueurs/en/x', name: 'bravo', reason: 'unknown-folder' } });
  });

  test('un nom hors de l’alphabet des identifiants du catalogue est refusé', () => {
    expect(catalogueWebpSource('fait-main', 'Bravo')).toEqual({ ok: false, refusal: { folder: 'fait-main', name: 'Bravo', reason: 'invalid-name' } });
    expect(catalogueWebpSource('fait-main', 'a.b')).toEqual({ ok: false, refusal: { folder: 'fait-main', name: 'a.b', reason: 'invalid-name' } });
    expect(catalogueWebpSource('fait-main', '../x')).toEqual({ ok: false, refusal: { folder: 'fait-main', name: '../x', reason: 'invalid-name' } });
  });
});

describe('catalogueWebpSources — les dessins sans film de `films-sans.json`', () => {
  test('une source par entrée, triée par identité puis langue, les refus à part', () => {
    const sans = { 'moqueurs/en': { zut: missing() }, 'fait-main': { bravo: missing() }, moqueurs: { zut: missing() }, autre: { x: missing() } };
    const read = catalogueWebpSources(sans);
    expect(read.sources.map((source) => `${source.id} ${source.lang}`)).toEqual(['cat.fait-main.bravo *', 'cat.moqueurs.zut en', 'cat.moqueurs.zut fr']);
    expect(read.refused).toEqual([{ folder: 'autre', name: 'x', reason: 'unknown-folder' }]);
  });
});

describe('le compte des dessins à rendre : 407, et tout écart chiffré', () => {
  test('le compte attendu est celui mesuré le 2026-12-10, dossier par dossier', () => {
    expect(CATALOGUE_WEBP_EXPECTED.total).toBe(407);
    expect(Object.values(CATALOGUE_WEBP_EXPECTED.byFolder).reduce((sum, count) => sum + count, 0)).toBe(407);
  });

  test('aucun écart : le rapport le dit', () => {
    const sans = { 'fait-main': { a: missing(), b: missing() } };
    const count = catalogueWebpCount(catalogueWebpSources(sans).sources, { total: 2, byFolder: { 'fait-main': 2 } });
    expect(count).toEqual({ total: 2, expected: 2, gaps: [] });
    expect(formatCatalogueWebpCount(count)).toBe('2 dessins sans film, 2 attendus');
  });

  test('un écart se chiffre dossier par dossier, y compris un dossier disparu ou nouveau', () => {
    const sans = { 'fait-main': { a: missing() }, instants: { b: missing(), c: missing() } };
    const count = catalogueWebpCount(catalogueWebpSources(sans).sources, { total: 4, byFolder: { 'fait-main': 2, moqueurs: 2 } });
    expect(count).toEqual({
      total: 3,
      expected: 4,
      gaps: [
        { folder: 'fait-main', expected: 2, found: 1 },
        { folder: 'instants', expected: 0, found: 2 },
        { folder: 'moqueurs', expected: 2, found: 0 },
      ],
    });
    expect(formatCatalogueWebpCount(count)).toBe('3 dessins sans film, 4 attendus — fait-main : 1 au lieu de 2 ; instants : 2 au lieu de 0 ; moqueurs : 0 au lieu de 2');
  });
});
