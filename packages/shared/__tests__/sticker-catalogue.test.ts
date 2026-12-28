import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  STICKER_CATALOGUE_LANGUAGES,
  STICKER_CATALOGUE_PACKS,
  STICKER_INSTANT_DATA,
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

describe('l’étiquetage de chaque sticker (#26534)', () => {
  const EMOJI_ONLY = /^(?:[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u{200D}\u{FE0F}\u{20E3}\u{E0020}-\u{E007F}0-9#*])+$/u;
  const namesOf = (entries: readonly StickerCatalogueEntry[]) => entries.map((entry) => entry.id);

  /** Sans `e`, un pack retombe sur l'emoji de l'humeur : une pizza s'annonçait 😋 et un calendrier 😎. */
  it('chacun porte son propre emoji de repli, tenu dans la limite d’un pack', () => {
    const wrong = core.stickers.filter((entry) => entry.e === undefined || entry.e.length > 16 || !EMOJI_ONLY.test(entry.e));
    expect(namesOf(wrong)).toEqual([]);
  });

  it('chacun porte au moins quatre mots-clés que la recherche distingue', () => {
    const wrong = core.stickers.filter(
      (entry) => new Set((entry.k ?? []).map(normalizeStickerText).filter((word) => word.length > 0)).size < 4,
    );
    expect(namesOf(wrong)).toEqual([]);
  });

  it('aucun mot-clé ne se répète ni ne se réduit à un caractère une fois replié', () => {
    const wrong = core.stickers.filter((entry) => {
      const words = (entry.k ?? []).map(normalizeStickerText);
      return words.some((word) => word.length < 2) || new Set(words).size !== words.length;
    });
    expect(namesOf(wrong)).toEqual([]);
  });

  /** Une donnée neutre (heure, date, lieu) sortait à « stylé » et « tranquille », jamais au moment du quotidien. */
  it('un Instant sans émotion n’est pas rangé dans l’humeur « cool »', () => {
    const wrong = core.stickers.filter((entry) => entry.d !== undefined && entry.m === 'cool');
    expect(namesOf(wrong)).toEqual([]);
  });

  it('un titre se lit : aucun nom de fichier n’y reste', () => {
    const RAW = /(?:^|· )(?:neon|bd|reveil|postit|flip|eiffel|colisee|liberte|coeur-brise)(?:$| ·)/;
    const wrong = core.stickers.filter((entry) => RAW.test(entry.t));
    expect(namesOf(wrong)).toEqual([]);
  });

  it('le lexique ne garde pas de mot-clé que plus aucun sticker ne porte', () => {
    const used = new Set(core.stickers.flatMap((entry) => entry.k ?? []));
    const orphans = Object.keys(doc('en').keywords).filter((word) => !used.has(word));
    expect(orphans).toEqual([]);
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
    const results = searchStickers(indexFor('fr'), 'coeur', { packs: new Set(['instants-sport']) });
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((match) => match.entry.f === 'instants-sport')).toBe(true);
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
    const id = core.stickers.find((entry) => entry.f === 'instants-heure')!.id;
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

describe('les Instants typés, les duos et l’humour entrés le 2026-12-09 (#23123)', () => {
  const lot = [
    'calendrier',
    'meteo-fetes',
    'lieux',
    'monuments',
    'duos',
    'kawaii',
    'droles',
    'culture',
    'geek',
  ] as const;
  const entriesOf = (slug: string) => core.stickers.filter((entry) => entry.f === slug);
  const entered = lot.flatMap(entriesOf);
  const docs = STICKER_CATALOGUE_LANGUAGES.map(doc);

  it('les neuf packs sont déclarés et portent leurs 343 stickers', () => {
    lot.forEach((slug) => {
      expect(STICKER_CATALOGUE_PACKS.some((pack) => pack.slug === slug)).toBe(true);
      expect(entriesOf(slug).length).toBeGreaterThanOrEqual(34);
    });
    expect(entered.length).toBeGreaterThanOrEqual(343);
  });

  it('chaque pack a son nom et sa description dans les sept langues', () => {
    docs.forEach((d) =>
      lot.forEach((slug) => {
        expect(d.packs[slug]?.name).toBeTruthy();
        expect(d.packs[slug]?.description).toBeTruthy();
      }),
    );
  });

  /** Le socle du pack (#24038 : texte, heure, position, trajet) n'est ni une moitié ni une fusion : il écrit sa donnée. */
  it('douze duos de plus : chaque sticker du pack est une moitié ou une fusion', () => {
    const duos = entriesOf('duos').filter((entry) => !entry.id.startsWith('duos.socle-'));
    expect(new Set(duos.map((entry) => entry.u?.key)).size).toBe(12);
    expect(duos.every((entry) => entry.u !== undefined)).toBe(true);
  });

  it('chaque sticker entré garde un emoji de repli, que le natif montre tant que son film n’est pas là', () => {
    expect(entered.filter((entry) => !entry.e).map((entry) => entry.id)).toEqual([]);
  });

  it('la donnée d’un Instant reste une donnée que les clients livrés connaissent', () => {
    const unknown = core.stickers.filter((entry) => entry.d !== undefined && !(STICKER_INSTANT_DATA as readonly string[]).includes(entry.d));
    expect(unknown.map((entry) => entry.id)).toEqual([]);
  });

  it('les mots du calendrier se lisent dans la langue du lecteur', () => {
    const tuesday = entered.find((entry) => entry.id === 'calendrier.jour-mardi')!;
    expect(stickerCatalogueAssetPath(tuesday, ['ar'])).toBe('/stickers/catalogue/svg/calendrier/ar/jour-mardi.svg');
    expect(stickerCatalogueAssetPath(tuesday, ['fr'])).toBe('/stickers/catalogue/svg/calendrier/jour-mardi.svg');
  });
});
