/**
 * Régénère `fixtures/sticker-search/sticker-search.vectors.json` en EXÉCUTANT
 * la recherche et la suggestion de stickers (`utils/sticker-search.ts`) sur un
 * ÉCHANTILLON FIGÉ du catalogue servi (`apps/web/public/stickers/catalogue/`).
 *
 * L'échantillon voyage DANS le fichier : les vecteurs ne bougent pas quand le
 * catalogue grandit, seulement quand la loi change ou qu'on les régénère.
 * Rejoués par `__tests__/sticker-search.vectors.test.ts` et par le miroir
 * Swift (`StickerSearchVectorTests`, MeeshySDK), par chemin relatif.
 *
 * Usage, depuis `packages/shared` :
 *
 *   bun scripts/generate-sticker-search-vectors.ts            # écrit
 *   bun scripts/generate-sticker-search-vectors.ts --check    # échoue si le fichier a dérivé de la loi
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  StickerCatalogueCore,
  StickerCatalogueEntry,
  StickerCatalogueLanguage,
  StickerCatalogueLanguageDoc,
} from '../types/sticker-catalogue.js';
import {
  buildStickerSearchIndex,
  normalizeStickerText,
  searchStickers,
  stickerSemanticsIn,
  suggestStickers,
  type StickerMatch,
  type StickerSearchIndex,
} from '../utils/sticker-search.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CATALOGUE = join(HERE, '..', '..', '..', 'apps', 'web', 'public', 'stickers', 'catalogue');
const TARGET = join(HERE, '..', 'fixtures', 'sticker-search', 'sticker-search.vectors.json');
const LANGUAGES: readonly StickerCatalogueLanguage[] = ['fr', 'en', 'es', 'de', 'ar'];

const SAMPLE_EVERY = 29;
const SAMPLE_PER_KEYWORD = 4;
/** Les mots-clés français dont l'échantillon garde quelques porteurs : ce que les cas ci-dessous cherchent. */
const SAMPLE_KEYWORDS = ['pizza', 'je t\'aime', 'énervé', 'bonne nuit', 'anniversaire', 'café', 'tkt', 'coucou', 'merci', 'fatigué', 'bravo', 'câlin', 'heure', 'pluie'];

const readJson = <T,>(name: string): T => JSON.parse(readFileSync(join(CATALOGUE, name), 'utf8')) as T;

function sampleOf(core: StickerCatalogueCore): StickerCatalogueCore {
  const wanted = new Set<number>();
  core.stickers.forEach((entry, index) => {
    if (index % SAMPLE_EVERY === 0 || entry.u !== undefined) wanted.add(index);
  });
  SAMPLE_KEYWORDS.forEach((keyword) => {
    core.stickers
      .flatMap((entry, index) => ((entry.k ?? []).includes(keyword) ? [index] : []))
      .slice(0, SAMPLE_PER_KEYWORD)
      .forEach((index) => wanted.add(index));
  });
  const stickers = core.stickers.filter((_, index) => wanted.has(index));
  return { version: core.version, count: stickers.length, moods: core.moods, stickers };
}

function docFor(sample: StickerCatalogueCore, doc: StickerCatalogueLanguageDoc): StickerCatalogueLanguageDoc {
  const ids = new Set(sample.stickers.map((entry) => entry.id));
  const keys = new Set(sample.stickers.flatMap((entry) => entry.k ?? []));
  const categories = new Set(sample.stickers.map((entry) => entry.c));
  const keep = <V,>(record: Readonly<Record<string, V>>, wanted: ReadonlySet<string>): Record<string, V> =>
    Object.fromEntries(Object.entries(record).filter(([key]) => wanted.has(key)));
  return {
    lang: doc.lang,
    moods: doc.moods,
    categories: keep(doc.categories, categories),
    packs: doc.packs,
    titles: keep(doc.titles, ids),
    keywords: keep(doc.keywords, keys),
  };
}

type Query = { readonly limit?: number; readonly perCategory?: number; readonly packs?: readonly string[] };
type Case = { readonly label: string; readonly languages: readonly StickerCatalogueLanguage[]; readonly text: string; readonly options?: Query };

const NORMALIZE: readonly (readonly [string, string])[] = [
  ['accents, ligatures et apostrophes', 'T’inquiète, Cœur  brisé !'],
  ['majuscules et ponctuation', 'OMG!!! Trop BIEN...'],
  ['ligature æ et eszett', 'Ex æquo, Straße'],
  ['eszett majuscule', 'STRAẞE'],
  ['tirets et apostrophes droites', "aujourd'hui, c'est peut-être"],
  ['chiffres gardés', 'RDV à 18h30, salle 404'],
  ['espagnol : tilde et signes inversés', '¡Feliz cumpleaños, señor!'],
  ['allemand : trémas', 'Schöne Grüße, Müller'],
  ['portugais : cédille et tilde', 'Não faço isso, coração'],
  ['arabe : voyelles brèves retirées', 'مَرْحَبًا'],
  ['arabe : alef à hamza ramené à alef', 'أحبك إلى آخر'],
  ['arabe : tatweel retiré', 'شكـــرا'],
  ['emoji gardé, sélecteur de variante retiré', 'merci ☺️'],
  ['emoji collé au mot', 'bravo🎉'],
  ['emoji seul', '😂'],
  ['emoji à teinte de peau : la teinte tombe', '👍🏽 ok'],
  ['drapeau : rien ne reste', '🇫🇷'],
  ['famille : les jonctions tombent', '👨‍👩‍👧'],
  ['espaces autour', '   coucou   '],
  ['rien que de la ponctuation', '?!…'],
  ['vide', ''],
  ['signe diacritique combinant déjà décomposé', 'été'],
  ['i majuscule pointé turc', 'İstanbul'],
  ['mot composé', 'arc-en-ciel'],
  ['grec : accent retiré', 'Καλημέρα'],
];

const SUGGEST: readonly Case[] = [
  { label: 'rien d’écrit', languages: ['fr'], text: '   ' },
  { label: 'un mot-clé présent', languages: ['fr'], text: 'on se fait une pizza ce soir' },
  { label: 'le dernier mot compte double', languages: ['fr'], text: 'on se fait une pizza' },
  { label: 'une humeur trahie', languages: ['fr'], text: 'je suis trop énervé là' },
  { label: 'une expression de plusieurs mots', languages: ['fr'], text: 'bonne nuit mon amour je t’aime' },
  { label: 'au plus deux par catégorie, par défaut', languages: ['fr'], text: 'merci merci bravo coucou' },
  { label: 'la limite demandée', languages: ['fr'], text: 'je t’aime', options: { limit: 3 } },
  { label: 'sans plafond par catégorie', languages: ['fr'], text: 'je t’aime', options: { perCategory: 50, limit: 40 } },
  { label: 'les packs installés seulement', languages: ['fr'], text: 'il est quelle heure', options: { packs: ['meeshy-instants-heure'] } },
  { label: 'aucun pack installé', languages: ['fr'], text: 'pizza', options: { packs: [] } },
  { label: 'anglais en tête, français ensuite', languages: ['en', 'fr'], text: 'happy birthday my love' },
  { label: 'anglais : humeur', languages: ['en', 'fr'], text: 'lol that is so funny' },
  { label: 'espagnol', languages: ['es', 'fr', 'en'], text: 'feliz cumpleaños' },
  { label: 'allemand', languages: ['de', 'fr', 'en'], text: 'ich bin so müde' },
  { label: 'arabe', languages: ['ar', 'fr', 'en'], text: 'أحبك' },
  { label: 'arabe : merci', languages: ['ar', 'fr', 'en'], text: 'شكرا جزيلا' },
  { label: 'un emoji trahit une humeur', languages: ['fr'], text: '😂' },
  { label: 'un emoji collé à un mot ne compte pas', languages: ['fr'], text: 'haha😂' },
  { label: 'majuscules et accents repliés', languages: ['fr'], text: 'JE SUIS FATIGUE' },
  { label: 'un sticker à deux par son mot', languages: ['fr'], text: 'j’ai besoin d’un câlin' },
  { label: 'rien ne s’y rapporte', languages: ['fr'], text: 'xqzw vbnk' },
  { label: 'le titre d’un sticker', languages: ['fr'], text: 'tkt' },
  { label: 'un français lit aussi l’anglais', languages: ['fr', 'en'], text: 'omg no way' },
];

const SEARCH: readonly Case[] = [
  { label: 'requête vide', languages: ['fr'], text: '  ' },
  { label: 'un préfixe', languages: ['fr'], text: 'amou' },
  { label: 'un mot entier', languages: ['fr'], text: 'pizza' },
  { label: 'deux mots : qui répond aux deux passe devant', languages: ['fr'], text: 'bonne nuit' },
  { label: 'deux préfixes', languages: ['fr'], text: 'bon anniv' },
  { label: 'le même mot deux fois', languages: ['fr'], text: 'merci merci' },
  { label: 'accents repliés', languages: ['fr'], text: 'enerve' },
  { label: 'une lettre', languages: ['fr'], text: 'c' },
  { label: 'limite et packs', languages: ['fr'], text: 'fatig', options: { limit: 2, packs: ['meeshy-instants-routines', 'meeshy-instants-jeux'] } },
  { label: 'au plus un par catégorie', languages: ['fr'], text: 'co', options: { perCategory: 1 } },
  { label: 'anglais', languages: ['en', 'fr'], text: 'birth' },
  { label: 'espagnol', languages: ['es', 'fr', 'en'], text: 'cumple' },
  { label: 'allemand', languages: ['de', 'fr', 'en'], text: 'müd' },
  { label: 'arabe', languages: ['ar', 'fr', 'en'], text: 'حب' },
  { label: 'une humeur par son libellé', languages: ['fr'], text: 'rage' },
  { label: 'un emoji', languages: ['fr'], text: '😂' },
  { label: 'rien ne répond', languages: ['fr'], text: 'xqzw' },
  { label: 'un sticker à deux', languages: ['fr'], text: 'câlin' },
  { label: 'une expression exacte', languages: ['fr'], text: 'top chrono' },
  { label: 'un mot entier et un préfixe', languages: ['fr'], text: 'top chr' },
];

const SEMANTICS: readonly (readonly [string, readonly StickerCatalogueLanguage[], number, StickerCatalogueLanguage])[] = [
  ['en français', ['fr', 'en'], 0, 'fr'],
  ['en anglais', ['fr', 'en'], 0, 'en'],
  ['langue non chargée : la première du prisme', ['es', 'fr'], 5, 'de'],
  ['un sticker à deux, en arabe', ['ar', 'fr', 'en'], -1, 'ar'],
];

const matchOf = (match: StickerMatch) => ({ id: match.entry.id, score: match.score, reasons: match.reasons, matched: match.matched });
const optionsOf = (options: Query | undefined) =>
  options === undefined ? {} : { ...options, ...(options.packs === undefined ? {} : { packs: new Set(options.packs) }) };

function build(): string {
  const sample = sampleOf(readJson<StickerCatalogueCore>('core.json'));
  const docs = Object.fromEntries(LANGUAGES.map((lang) => [lang, docFor(sample, readJson<StickerCatalogueLanguageDoc>(`${lang}.json`))])) as Record<
    StickerCatalogueLanguage,
    StickerCatalogueLanguageDoc
  >;
  const indexes = new Map<string, StickerSearchIndex>();
  const indexFor = (languages: readonly StickerCatalogueLanguage[]): StickerSearchIndex => {
    const key = languages.join(',');
    const known = indexes.get(key);
    if (known !== undefined) return known;
    const built = buildStickerSearchIndex(sample, languages.map((lang) => docs[lang]));
    indexes.set(key, built);
    return built;
  };
  const duo = sample.stickers.find((entry: StickerCatalogueEntry) => entry.u?.role === 'a');
  const run = (cases: readonly Case[], law: typeof suggestStickers, field: 'message' | 'query') =>
    cases.map((one) => ({
      _label: one.label,
      input: { languages: one.languages, [field]: one.text, ...(one.options === undefined ? {} : { options: one.options }) },
      expected: law(indexFor(one.languages), one.text, optionsOf(one.options)).map(matchOf),
    }));
  const file = {
    $format: {
      catalogue: 'un échantillon FIGÉ du catalogue servi : { core, docs: { <langue>: document } } — les formes de `types/sticker-catalogue.ts`',
      normalize: '{ _label, input: texte, expected: texte normalisé }',
      suggest: '{ _label, input: { languages, message, options?: { limit, perCategory, packs: [slug] } }, expected: [{ id, score, reasons, matched }] } — l’index est bâti sur les documents de `languages`, dans cet ordre',
      search: '{ _label, input: { languages, query, options? }, expected: [{ id, score, reasons, matched }] }',
      semantics: '{ _label, input: { languages, id, language }, expected: { title, mood, moodLabel, category, categoryLabel, keywords } | null }',
    },
    catalogue: { core: sample, docs },
    normalize: NORMALIZE.map(([label, input]) => ({ _label: label, input, expected: normalizeStickerText(input) })),
    suggest: run(SUGGEST, suggestStickers, 'message'),
    search: run(SEARCH, searchStickers, 'query'),
    semantics: [
      ...SEMANTICS.map(([label, languages, position, language]) => {
        const id = (position < 0 ? duo : sample.stickers[position])?.id ?? '';
        return { _label: label, input: { languages, id, language }, expected: stickerSemanticsIn(indexFor(languages), id, language) };
      }),
      { _label: 'un identifiant inconnu', input: { languages: ['fr'], id: 'nulle-part.rien', language: 'fr' }, expected: stickerSemanticsIn(indexFor(['fr']), 'nulle-part.rien', 'fr') },
    ],
  };
  return `${JSON.stringify(file, null, 1)}\n`;
}

const content = build();
const current = (() => {
  try {
    return readFileSync(TARGET, 'utf8');
  } catch {
    return '';
  }
})();

if (process.argv.includes('--check')) {
  if (current !== content) console.error('sticker-search.vectors.json a dérivé de la loi — bun scripts/generate-sticker-search-vectors.ts');
  process.exit(current === content ? 0 : 1);
}

if (current !== content) writeFileSync(TARGET, content);
console.log(current === content ? 'vecteurs à jour' : 'vecteurs régénérés');
