import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'bun:test';

import { parseStickerSemantics } from '@meeshy/shared/types/sticker-copy';
import { searchStickers, suggestStickers } from '@meeshy/shared/utils/sticker-search';

import { meeStickerOfTemplate } from '@/lib/mee/catalog';
import { catalogueFileFetch } from '@/test-support/sticker-catalogue-files';

import {
  catalogueAssetOfTemplate,
  catalogueEntryOfTemplate,
  catalogueLanguagesFor,
  catalogueSemanticsOf,
  catalogueTemplateIdOf,
  loadStickerCatalogue,
} from './catalogue';
import { staticCatalogueSvg, stickerFileOfTemplate } from './catalogue-file';
import { stickerMeaningOf } from './use-sticker-meaning';

/**
 * LE CATALOGUE COMPLET (#22809) — témoins sur les fichiers SERVIS : plus d'un
 * millier de stickers, chacun joignable par un gabarit que la passerelle
 * accepte, chacun avec son image, et un sens qui survit à la copie.
 */

const GATEWAY_TEMPLATE_ID = /^[a-z0-9][a-z0-9._-]*$/i;
const PUBLIC = fileURLToPath(new URL('../../../public/', import.meta.url));
const load = (language = 'fr') => loadStickerCatalogue(language, catalogueFileFetch);

describe('le catalogue de stickers', () => {
  test('dépasse le millier, et la langue du lecteur passe en tête de l’index', async () => {
    const index = await load('de');
    expect(index.entries.length).toBeGreaterThan(1000);
    expect(index.languages[0]).toBe('de');
    expect(catalogueLanguagesFor('xx')).toEqual(['en', 'fr']);
  });

  test('chaque sticker a un gabarit que la passerelle accepte, et une image servie ou un Mee connu', async () => {
    const index = await load();
    const broken = index.entries.filter((entry) => {
      const templateId = catalogueTemplateIdOf(entry);
      if (!GATEWAY_TEMPLATE_ID.test(templateId) || templateId.length > 64) return true;
      if (entry.r === 'mee') return meeStickerOfTemplate(templateId) === undefined;
      const asset = catalogueAssetOfTemplate(templateId);
      return asset === null || !existsSync(join(PUBLIC, asset));
    });
    expect(broken.map((entry) => entry.id)).toEqual([]);
  });

  test('un Mee garde son gabarit historique, un dessin du catalogue prend `cat.`', async () => {
    const index = await load();
    const mee = index.entries.find((entry) => entry.id === 'meo.meo-salut');
    const drawing = index.entries.find((entry) => entry.id === 'fait-main.jeune-jpp');
    expect(mee === undefined ? null : catalogueTemplateIdOf(mee)).toBe('mee.meo-salut');
    expect(drawing === undefined ? null : catalogueTemplateIdOf(drawing)).toBe('cat.fait-main.jeune-jpp');
    expect(catalogueEntryOfTemplate(index, 'mee.meo-salut')?.id).toBe('meo.meo-salut');
    expect(catalogueEntryOfTemplate(index, 'pack.tiers.x')).toBeUndefined();
  });

  test('le message en cours appelle ses stickers, et la recherche répond dans une autre langue', async () => {
    const index = await load('en');
    expect(suggestStickers(index, 'je suis crevé, j’en peux plus').some((match) => match.entry.id === 'fait-main.jeune-jpp')).toBe(true);
    expect(searchStickers(index, 'can’t take').some((match) => match.entry.id === 'fait-main.jeune-jpp')).toBe(true);
  });

  test('le sens copié porte humeur, catégorie, titres et mots-clés des langues chargées — et la passerelle le garde tel quel', async () => {
    const index = await load('es');
    const entry = catalogueEntryOfTemplate(index, 'cat.fait-main.jeune-jpp');
    if (entry === undefined) throw new Error('entrée absente');
    const semantics = catalogueSemanticsOf(index, entry);
    expect(semantics.templateId).toBe('cat.fait-main.jeune-jpp');
    expect(semantics.mood).toBe('fatigue');
    expect(Object.keys(semantics.titles ?? {}).sort()).toEqual(['en', 'es', 'fr']);
    expect(semantics.keywords?.fr).toContain('jpp');
    expect(parseStickerSemantics(JSON.parse(JSON.stringify(semantics)))).toEqual(semantics);
  });

  test('une moitié de sticker à deux copiée garde sa clé et son rôle, et un sticker ordinaire n’en invente pas', async () => {
    const index = await load('en');
    const half = catalogueEntryOfTemplate(index, 'cat.animes.duo-calin-a');
    const plain = catalogueEntryOfTemplate(index, 'cat.animes.calin');
    if (half === undefined || plain === undefined) throw new Error('entrée absente');
    expect(catalogueSemanticsOf(index, half).duo).toEqual({ key: 'calin', role: 'a' });
    expect(catalogueSemanticsOf(index, plain).duo).toBeUndefined();
    expect(catalogueSemanticsOf(index, plain).titles?.en).toBe('Hug');
  });

  test('la fiche dit le sens d’un sticker du catalogue dans la langue du lecteur ; hors catalogue, seul le gabarit voyage', async () => {
    const index = await load('en');
    const known = stickerMeaningOf(index, { templateId: 'cat.fait-main.jeune-jpp' }, 'en');
    expect(known.view?.title).toBe("I can't take it anymore");
    expect(known.view?.moodLabel).toBe('Tired');
    const foreign = stickerMeaningOf(index, { templateId: 'pack.tiers.x', slots: { message: 'hey' } }, 'en');
    expect(foreign).toEqual({ view: null, semantics: { templateId: 'pack.tiers.x', slots: { message: 'hey' } } });
  });
});

describe('l’image de repli d’un sticker du catalogue', () => {
  test('le SVG est dessiné à sa pose de repos et à 512 px', () => {
    const svg = staticCatalogueSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><g/></svg>');
    expect(svg).toContain('width="512" height="512"');
    expect(svg).toContain('animation:none');
  });

  test('un `cat.` relit son SVG, un Mee se redessine, un gabarit de tiers ne se refait pas', async () => {
    const drawn: string[] = [];
    const rasterize = async (svg: string) => {
      drawn.push(svg);
      return new Blob([new Uint8Array(4)], { type: 'image/png' });
    };
    const read: string[] = [];
    const fetchText = async (path: string) => {
      read.push(path);
      return '<svg viewBox="0 0 10 10"></svg>';
    };
    const file = await stickerFileOfTemplate({ templateId: 'cat.fait-main.jeune-jpp' }, { fetchText, rasterize });
    expect(file?.type).toBe('image/png');
    expect(read).toEqual(['/stickers/catalogue/svg/fait-main/jeune-jpp.svg']);
    expect(await stickerFileOfTemplate({ templateId: 'mee.meo-salut' }, { fetchText, rasterize })).not.toBeNull();
    expect(drawn).toHaveLength(2);
    expect(await stickerFileOfTemplate({ templateId: 'pack.tiers.x' }, { fetchText, rasterize })).toBeNull();
  });
});

describe('un sticker écrit se sert dans la langue du lecteur (#22995)', () => {
  test('la bulle désigne la variante de la première langue du lecteur où le sticker est dessiné', () => {
    expect(catalogueAssetOfTemplate('cat.moqueurs.mdr-bd', ['de', 'fr'])).toBe('/stickers/catalogue/svg/moqueurs/de/mdr-bd.svg');
    expect(catalogueAssetOfTemplate('cat.moqueurs.mdr-bd', ['fr', 'de'])).toBe('/stickers/catalogue/svg/moqueurs/mdr-bd.svg');
    expect(catalogueAssetOfTemplate('cat.moqueurs.mdr-bd')).toBe('/stickers/catalogue/svg/moqueurs/mdr-bd.svg');
  });

  test('un dessin sans texte, ou un pack écrit dans une seule langue, garde son fichier', () => {
    expect(catalogueAssetOfTemplate('cat.moqueurs-dessins.yeux-laser', ['de'])).toBe('/stickers/catalogue/svg/moqueurs-dessins/yeux-laser.svg');
    expect(catalogueAssetOfTemplate('cat.fait-main.jeune-jpp', ['de'])).toBe('/stickers/catalogue/svg/fait-main/jeune-jpp.svg');
  });

  test('l’image jointe pour les anciens clients est celle de la langue de l’expéditeur', async () => {
    const asked: string[] = [];
    const file = await stickerFileOfTemplate(
      { templateId: 'cat.moqueurs.mdr-bd' },
      { fetchText: async (path) => (asked.push(path), '<svg viewBox="0 0 10 10"></svg>'), rasterize: async () => new Blob([new Uint8Array(4)], { type: 'image/png' }), languages: ['it'] },
    );
    expect(file).not.toBeNull();
    expect(asked).toEqual(['/stickers/catalogue/svg/moqueurs/it/mdr-bd.svg']);
  });
});
