import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  STICKER_CATALOGUE_LANGUAGES,
  STICKER_CATALOGUE_PACKS,
  STICKER_MOODS,
  stickerCatalogueAssetPath,
  stickerCatalogueDrawnLanguage,
  stickerCatalogueIdOf,
  stickerCatalogueTemplateId,
  STICKER_DUO_ROLES,
  type StickerCatalogueCore,
  type StickerCatalogueEntry,
  type StickerCatalogueLanguage,
  type StickerCatalogueLanguageDoc,
} from '../types/sticker-catalogue';
import { buildStickerSearchIndex, normalizeStickerText, searchStickers, stickerSemanticsIn, suggestStickers } from '../utils/sticker-search';

const ROOT = join(__dirname, '../../../apps/web/public/stickers/catalogue');
const readJson = <T,>(name: string): T => JSON.parse(readFileSync(join(ROOT, name), 'utf8')) as T;
const core = readJson<StickerCatalogueCore>('core.json');
const doc = (lang: StickerCatalogueLanguage) => readJson<StickerCatalogueLanguageDoc>(`${lang}.json`);
const indexFor = (...langs: StickerCatalogueLanguage[]) => buildStickerSearchIndex(core, langs.map(doc));

describe('le catalogue servi', () => {
  it('dépasse le millier et chaque sticker porte une humeur connue, une catégorie et des mots-clés', () => {
    expect(core.stickers.length).toBeGreaterThan(1000);
    expect(core.count).toBe(core.stickers.length);
    core.stickers.forEach((entry) => {
      expect(STICKER_MOODS).toContain(entry.m);
      expect(entry.c.length).toBeGreaterThan(0);
      expect(entry.k?.length ?? 0).toBeGreaterThan(0);
    });
  });

  it('aucune humeur n’est laissée sans choix', () => {
    STICKER_MOODS.forEach((mood) => expect(core.stickers.filter((entry) => entry.m === mood).length).toBeGreaterThanOrEqual(25));
  });

  it('chaque identifiant est unique, tient dans un gabarit de message et appartient à un pack déclaré', () => {
    const packs = new Set<string>(STICKER_CATALOGUE_PACKS.map((pack) => pack.slug));
    expect(new Set(core.stickers.map((entry) => entry.id)).size).toBe(core.stickers.length);
    core.stickers.forEach((entry) => {
      expect(packs.has(entry.f)).toBe(true);
      expect(stickerCatalogueTemplateId(entry.id).length).toBeLessThanOrEqual(64);
      expect(stickerCatalogueIdOf(stickerCatalogueTemplateId(entry.id))).toBe(entry.id);
    });
  });

  it('chaque sticker dessiné a son fichier, et un Mee n’en a pas : le client le redessine', () => {
    core.stickers.forEach((entry) => {
      const path = stickerCatalogueAssetPath(entry);
      if (entry.r === 'mee') expect(path).toBeNull();
      else expect(() => readFileSync(join(ROOT, '..', '..', path!.replace(/^\//, '')))).not.toThrow();
    });
  });

  it('les sept langues traduisent chaque mot-clé, chaque titre, chaque humeur et chaque catégorie', () => {
    const keys = new Set(core.stickers.flatMap((entry) => entry.k ?? []));
    const categories = new Set(core.stickers.map((entry) => entry.c));
    STICKER_CATALOGUE_LANGUAGES.forEach((lang) => {
      const d = doc(lang);
      STICKER_MOODS.forEach((mood) => expect(d.moods[mood]?.words.length ?? 0).toBeGreaterThan(5));
      categories.forEach((category) => expect(d.categories[category]).toBeTruthy());
      if (lang === 'fr') return;
      keys.forEach((key) => expect(d.keywords[key]?.length ?? 0).toBeGreaterThan(0));
      core.stickers.forEach((entry) => expect(d.titles[entry.id]).toBeTruthy());
    });
  });
});

describe('les stickers à deux', () => {
  const duos = core.stickers.filter((entry) => entry.u !== undefined);

  it('chaque clé a sa moitié qui ouvre, celle qui complète et leur fusion, dans le même pack', () => {
    const byKey = new Map<string, StickerCatalogueEntry[]>();
    duos.forEach((entry) => byKey.set(entry.u!.key, [...(byKey.get(entry.u!.key) ?? []), entry]));
    expect(byKey.size).toBeGreaterThanOrEqual(5);
    byKey.forEach((entries) => {
      expect(entries.map((entry) => entry.u!.role).sort()).toEqual(['a', 'b', 'fusion']);
      expect(new Set(entries.map((entry) => entry.f)).size).toBe(1);
    });
  });

  it('chaque rôle est déclaré', () => {
    duos.forEach((entry) => expect(STICKER_DUO_ROLES).toContain(entry.u!.role));
  });
});

describe('un gabarit qui ne vient pas du catalogue ne s’y résout pas', () => {
  it.each([undefined, 'mee.salut', 'pack.foo.bar', 'cat.', 'cat.sans-point', 'cat.a.b.c', 'cat.../x'])('%s', (templateId) => {
    expect(stickerCatalogueIdOf(templateId)).toBeNull();
  });
});

describe('la recherche par le sens', () => {
  it('replie accents, ligatures et apostrophes', () => {
    expect(normalizeStickerText('T’inquiète, Cœur  brisé !')).toBe('t inquiete coeur brise');
  });

  it('un mot tapé en préfixe trouve les stickers qui le portent', () => {
    const results = searchStickers(indexFor('fr'), 'amoure');
    expect(results.length).toBeGreaterThan(0);
    expect(results.slice(0, 5).every((match) => match.reasons.includes('mot') || match.reasons.includes('titre'))).toBe(true);
  });

  it('un lecteur anglophone trouve le même sticker dans sa langue', () => {
    const fr = searchStickers(indexFor('fr'), 'pizza').map((m) => m.entry.id);
    const en = searchStickers(indexFor('en'), 'pizza').map((m) => m.entry.id);
    expect(fr.length).toBeGreaterThan(0);
    expect(en).toEqual(expect.arrayContaining(fr.slice(0, 3)));
  });

  it('le prisme se lit dans son ordre : une langue de second rang trouve aussi', () => {
    const results = searchStickers(indexFor('fr', 'es'), 'cumpleaños');
    expect(results.some((match) => match.entry.c === 'evenement' || match.entry.k?.includes('anniversaire'))).toBe(true);
  });

  it('les packs non installés ne sortent pas', () => {
    const results = searchStickers(indexFor('fr'), 'coeur', { packs: new Set(['meeshy-instants']) });
    expect(results.every((match) => match.entry.f === 'meeshy-instants')).toBe(true);
  });
});

describe('la suggestion d’après le message', () => {
  it('rien d’écrit, rien de proposé', () => {
    expect(suggestStickers(indexFor('fr'), '   ')).toEqual([]);
  });

  it('un mot qui trahit une humeur fait sortir des stickers de cette humeur', () => {
    const results = suggestStickers(indexFor('fr'), 'je suis trop énervé là');
    expect(results.some((match) => match.entry.m === 'rage' && match.reasons.includes('humeur'))).toBe(true);
  });

  it('le dernier mot compte double : il passe devant', () => {
    const results = suggestStickers(indexFor('fr'), 'on se fait une pizza');
    expect(results[0]?.reasons).toContain('dernier-mot');
    expect(results[0]?.matched).toBe('pizza');
  });

  it('la proposition reste variée : au plus deux stickers par catégorie', () => {
    const results = suggestStickers(indexFor('fr'), 'bonne nuit mon amour je t’aime');
    const perCategory = new Map<string, number>();
    results.forEach((match) => perCategory.set(match.entry.c, (perCategory.get(match.entry.c) ?? 0) + 1));
    expect(Math.max(...perCategory.values())).toBeLessThanOrEqual(2);
  });

  it('un message arabe trouve ses stickers', () => {
    expect(suggestStickers(indexFor('ar'), 'أحبك').length).toBeGreaterThan(0);
  });
});

describe('la sémantique d’un sticker dans une langue', () => {
  it('rend son titre, son humeur et ses mots-clés traduits', () => {
    const index = indexFor('fr', 'en');
    const id = core.stickers.find((entry) => entry.f === 'meeshy-instants')!.id;
    const en = stickerSemanticsIn(index, id, 'en')!;
    const fr = stickerSemanticsIn(index, id, 'fr')!;
    expect(en.keywords.length).toBeGreaterThan(0);
    expect(en.moodLabel).not.toBe(fr.moodLabel);
    expect(stickerSemanticsIn(index, 'inconnu.x', 'fr')).toBeNull();
  });
});

describe('un sticker à texte se lit dans la langue du lecteur (#22995)', () => {
  const written = STICKER_CATALOGUE_PACKS.flatMap((pack) => ('drawnIn' in pack ? [pack] : []));
  const sample = core.stickers.find((entry) => written.some((pack) => pack.slug === entry.f));

  it('au moins un pack est dessiné dans les sept langues, sa langue d’écriture en tête', () => {
    expect(written.length).toBeGreaterThan(0);
    written.forEach((pack) => {
      expect([...pack.drawnIn].sort()).toEqual([...STICKER_CATALOGUE_LANGUAGES].sort());
      expect(pack.drawnIn[0]).toBe('fr');
    });
  });

  it('chaque sticker d’un pack écrit a son fichier dans chaque langue où le pack est dessiné', () => {
    core.stickers
      .filter((entry) => written.some((pack) => pack.slug === entry.f))
      .forEach((entry) => {
        const pack = written.find((candidate) => candidate.slug === entry.f)!;
        pack.drawnIn.forEach((lang) => {
          const path = stickerCatalogueAssetPath(entry, [lang])!;
          expect(() => readFileSync(join(ROOT, '..', '..', path.replace(/^\//, '')))).not.toThrow();
        });
      });
  });

  it('le lecteur reçoit la première de ses langues où le sticker est dessiné', () => {
    const [dir, name] = sample!.id.split('.');
    expect(stickerCatalogueAssetPath(sample!, ['de', 'fr'])).toBe(`/stickers/catalogue/svg/${dir}/de/${name}.svg`);
    expect(stickerCatalogueAssetPath(sample!, ['ja', 'ar'])).toBe(`/stickers/catalogue/svg/${dir}/ar/${name}.svg`);
    expect(stickerCatalogueDrawnLanguage(sample!.id, ['ja', 'ar'])).toBe('ar');
  });

  it('une langue régionale se ramène à sa langue, sans casse', () => {
    const [dir, name] = sample!.id.split('.');
    expect(stickerCatalogueAssetPath(sample!, ['PT-br'])).toBe(`/stickers/catalogue/svg/${dir}/pt/${name}.svg`);
    expect(stickerCatalogueAssetPath(sample!, ['es_MX'])).toBe(`/stickers/catalogue/svg/${dir}/es/${name}.svg`);
  });

  it('la langue d’écriture concourt à son rang : un lecteur fr puis en garde l’original', () => {
    const [dir, name] = sample!.id.split('.');
    expect(stickerCatalogueAssetPath(sample!, ['fr', 'en'])).toBe(`/stickers/catalogue/svg/${dir}/${name}.svg`);
    expect(stickerCatalogueDrawnLanguage(sample!.id, ['fr', 'en'])).toBe('fr');
  });

  it('sans langue servie, ou sans prisme, l’original', () => {
    const [dir, name] = sample!.id.split('.');
    expect(stickerCatalogueAssetPath(sample!, ['ja'])).toBe(`/stickers/catalogue/svg/${dir}/${name}.svg`);
    expect(stickerCatalogueAssetPath(sample!)).toBe(`/stickers/catalogue/svg/${dir}/${name}.svg`);
    expect(stickerCatalogueDrawnLanguage(sample!.id, ['ja'])).toBe('fr');
  });

  it('un pack qui n’est dessiné que dans une langue sert toujours son fichier', () => {
    const plain = core.stickers.find((entry) => entry.r === 'svg' && !written.some((pack) => pack.slug === entry.f))!;
    const [dir, name] = plain.id.split('.');
    expect(stickerCatalogueAssetPath(plain, ['de'])).toBe(`/stickers/catalogue/svg/${dir}/${name}.svg`);
    expect(stickerCatalogueDrawnLanguage(plain.id, ['de'])).toBeNull();
  });
});
