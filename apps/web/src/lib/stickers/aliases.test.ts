import { describe, expect, test } from 'bun:test';

import { parseStickerPackAliases } from '@meeshy/shared/types/sticker-pack-aliases';

import { catalogueFileFetch } from '@/test-support/sticker-catalogue-files';

import { catalogueEntryOfIdentity, catalogueEntryOfTemplate, CATALOGUE_PACKS, DEFAULT_CATALOGUE_PACK, loadStickerCatalogue } from './catalogue';

/**
 * LES ANCIENS NOMS D'UN STICKER (#23999) — le découpage thématique range le catalogue en packs de 30 à 60 et
 * nomme chaque sticker `meeshy.<pack>.<clé>`. Le web retrouve un sticker sous chacune de ses formes, d'hier ou
 * d'aujourd'hui ; une forme d'hier qui nomme un ANCIEN PACK passe par la table d'alias que la passerelle sert.
 */

const ALIASES = parseStickerPackAliases({
  version: 1,
  publisher: 'meeshy',
  packs: { 'meeshy-fait-main': { dir: 'fait-main', successors: ['humour'] }, mee: { dir: 'mee', successors: ['mee-emotions', 'mee-moments'] } },
  items: { 'fait-main.combo-fiche-0': 'humour/combo-fiche-0', 'mee.mee-coucou': 'mee-emotions/coucou' },
})!;

describe('un sticker se retrouve sous toutes ses formes (#23999)', () => {
  test('son identifiant `meeshy.pack.clé`, sa référence `pack/clé`, son id d’hier et ses gabarits', async () => {
    const index = await loadStickerCatalogue('fr', catalogueFileFetch);
    const ids = (forms: readonly string[]) => forms.map((form) => catalogueEntryOfIdentity(index, form)?.id ?? null);
    expect(ids(['meeshy.humour.combo-fiche-0', 'humour/combo-fiche-0', 'fait-main.combo-fiche-0', 'cat.fait-main.combo-fiche-0'])).toEqual(
      Array.from({ length: 4 }, () => 'fait-main.combo-fiche-0'),
    );
    expect(ids(['meeshy.mee-emotions.coucou', 'mee.mee-coucou'])).toEqual(['mee.mee-coucou', 'mee.mee-coucou']);
  });

  test('une référence à un ANCIEN pack se lit par la table d’alias servie, jamais par une supposition', async () => {
    const index = await loadStickerCatalogue('fr', catalogueFileFetch);
    expect(catalogueEntryOfIdentity(index, 'meeshy-fait-main/combo-fiche-0')).toBeUndefined();
    expect(catalogueEntryOfIdentity(index, 'meeshy-fait-main/combo-fiche-0', ALIASES)?.id).toBe('fait-main.combo-fiche-0');
    expect(catalogueEntryOfIdentity(index, 'mee/mee-coucou', ALIASES)?.id).toBe('mee.mee-coucou');
    expect(catalogueEntryOfIdentity(index, 'meeshy-fait-main/inconnu', ALIASES)).toBeUndefined();
  });

  test('un gabarit sous sa forme d’aujourd’hui se lit aussi là où l’on attend un gabarit', async () => {
    const index = await loadStickerCatalogue('fr', catalogueFileFetch);
    expect(catalogueEntryOfTemplate(index, 'meeshy.humour.combo-fiche-0')?.id).toBe('fait-main.combo-fiche-0');
  });
});

describe('les packs que la feuille propose (#23999)', () => {
  test('le pack ouvert par défaut est un pack dessiné du catalogue, et il a des stickers', async () => {
    const index = await loadStickerCatalogue('fr', catalogueFileFetch);
    expect(CATALOGUE_PACKS.map((pack) => pack.slug)).toContain(DEFAULT_CATALOGUE_PACK);
    expect(index.entries.filter((entry) => entry.f === DEFAULT_CATALOGUE_PACK && entry.r === 'svg').length).toBeGreaterThanOrEqual(30);
  });
});
