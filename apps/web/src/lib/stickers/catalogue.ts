import {
  STICKER_CATALOGUE_LANGUAGES,
  STICKER_CATALOGUE_PACKS,
  stickerCatalogueAssetPath,
  stickerCatalogueDocPath,
  stickerCatalogueIdOf,
  stickerCatalogueTemplateId,
  type StickerCatalogueCore,
  type StickerCatalogueEntry,
  type StickerCatalogueLanguage,
  type StickerCatalogueLanguageDoc,
} from '@meeshy/shared/types/sticker-catalogue';
import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import { parseStickerSemantics, type StickerSemantics } from '@meeshy/shared/types/sticker-copy';
import { buildStickerSearchIndex, stickerSemanticsIn, type StickerSearchIndex } from '@meeshy/shared/utils/sticker-search';

/**
 * **LE CATALOGUE COMPLET DES STICKERS MEESHY** (#22809) — plus de deux mille
 * stickers, chacun avec une humeur, une catégorie et des mots-clés dans les
 * sept langues. Les fichiers vivent sous `public/stickers/catalogue/` : le
 * noyau (`core.json`) et un document par langue. Rien n'entre au démarrage ;
 * la feuille de stickers charge le noyau et les langues du lecteur à la
 * PREMIÈRE ouverture de l'onglet, puis l'index reste en mémoire pour la
 * session.
 *
 * Les langues indexées sont la langue de l'interface, le français (la langue
 * des clés) et l'anglais : on trouve un sticker en tapant dans sa langue, et
 * aussi par les mots anglais que tout le monde emploie (« OMG », « love »).
 */

export type CatalogueFetch = (path: string) => Promise<unknown>;

const fetchJson: CatalogueFetch = async (path) => {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`catalogue-${response.status}`);
  return response.json();
};

export const catalogueLanguageOf = (language: string): StickerCatalogueLanguage =>
  (STICKER_CATALOGUE_LANGUAGES as readonly string[]).includes(language) ? (language as StickerCatalogueLanguage) : 'en';

/** La langue du lecteur en TÊTE : `stickerSemanticsIn` lit la première quand la langue demandée manque. */
export const catalogueLanguagesFor = (language: string): readonly StickerCatalogueLanguage[] => [
  ...new Set<StickerCatalogueLanguage>([catalogueLanguageOf(language), 'fr', 'en']),
];

const isCore = (value: unknown): value is StickerCatalogueCore =>
  typeof value === 'object' && value !== null && Array.isArray((value as { stickers?: unknown }).stickers);

const isDoc = (value: unknown): value is StickerCatalogueLanguageDoc =>
  typeof value === 'object' && value !== null && typeof (value as { lang?: unknown }).lang === 'string';

export async function loadStickerCatalogue(language: string, fetcher: CatalogueFetch = fetchJson): Promise<StickerSearchIndex> {
  const languages = catalogueLanguagesFor(language);
  const [core, ...docs] = await Promise.all([fetcher(stickerCatalogueDocPath('core')), ...languages.map((lang) => fetcher(stickerCatalogueDocPath(lang)))]);
  if (!isCore(core)) throw new Error('catalogue-core-invalid');
  return buildStickerSearchIndex(core, docs.filter(isDoc));
}

const loaded = new Map<string, Promise<StickerSearchIndex>>();

/** Une seule lecture par langue et par session ; un échec se rejoue à la prochaine ouverture. */
export function stickerCatalogue(language: string): Promise<StickerSearchIndex> {
  const key = catalogueLanguageOf(language);
  const known = loaded.get(key);
  if (known !== undefined) return known;
  const pending = loadStickerCatalogue(key).catch((error: unknown) => {
    loaded.delete(key);
    throw error;
  });
  loaded.set(key, pending);
  return pending;
}

/** TÉMOIN SEUL. */
export function resetStickerCatalogueForTests(): void {
  loaded.clear();
}

/**
 * Le `templateId` qu'un sticker du catalogue porte dans un message. Un Mee
 * garde son gabarit historique (`mee.<id>`) : les clients qui le redessinent
 * déjà (iOS, Android, les anciens web) le reconnaissent sans rien apprendre.
 */
export function catalogueTemplateIdOf(entry: Pick<StickerCatalogueEntry, 'id' | 'r'>): string {
  if (entry.r === 'mee') return `mee.${entry.id.slice(entry.id.indexOf('.') + 1)}`;
  return stickerCatalogueTemplateId(entry.id);
}

/**
 * L'adresse du SVG qu'un message `cat.<id>` désigne — `null` s'il ne vient pas
 * du catalogue. Un sticker écrit se sert dans la première langue du lecteur où
 * il est dessiné (#22995) : le gabarit voyage le même pour tous, chacun le lit
 * dans sa langue.
 */
export function catalogueAssetOfTemplate(templateId: string | undefined, readerLanguages: readonly string[] = []): string | null {
  const id = stickerCatalogueIdOf(templateId);
  return id === null ? null : stickerCatalogueAssetPath({ id, r: 'svg' }, readerLanguages);
}

/** Le descripteur du champ `sticker` d'un message. */
export const catalogueMessageSticker = (entry: StickerCatalogueEntry): MessageSticker => ({
  templateId: catalogueTemplateIdOf(entry),
  ...(entry.e === undefined ? {} : { emoji: entry.e }),
});

/**
 * Ce que le sticker VEUT DIRE, figé au moment de la copie : son gabarit, son
 * humeur, sa catégorie, ses titres et ses mots-clés dans chaque langue
 * chargée. « Mes stickers » le garde, la recherche le relit.
 */
export function catalogueSemanticsOf(index: StickerSearchIndex, entry: StickerCatalogueEntry, slots?: Readonly<Record<string, string>>): StickerSemantics {
  const views = index.languages.flatMap((lang) => {
    const view = stickerSemanticsIn(index, entry.id, lang);
    return view === null ? [] : [[lang, view] as const];
  });
  const raw: StickerSemantics = {
    templateId: catalogueTemplateIdOf(entry),
    ...(slots === undefined || Object.keys(slots).length === 0 ? {} : { slots }),
    mood: entry.m,
    category: entry.c,
    titles: Object.fromEntries(views.map(([lang, view]) => [lang, view.title])),
    keywords: Object.fromEntries(views.map(([lang, view]) => [lang, view.keywords])),
    ...(entry.u === undefined ? {} : { duo: entry.u }),
  };
  /* Les bornes et la forme sont celles que la passerelle applique : ce qui part est ce qu'elle gardera. */
  return parseStickerSemantics(raw) ?? raw;
}

/** L'entrée qu'un `templateId` désigne — un `cat.` ou un Mee rangé au catalogue. */
export function catalogueEntryOfTemplate(index: StickerSearchIndex, templateId: string | undefined): StickerCatalogueEntry | undefined {
  if (templateId === undefined) return undefined;
  const id = stickerCatalogueIdOf(templateId);
  if (id !== null) {
    const position = index.byId.get(id);
    return position === undefined ? undefined : index.entries[position];
  }
  if (!templateId.startsWith('mee.')) return undefined;
  const meeId = templateId.slice('mee.'.length);
  return index.entries.find((entry) => entry.r === 'mee' && entry.id.slice(entry.id.indexOf('.') + 1) === meeId);
}

export type CataloguePackView = { readonly slug: string; readonly stage: 'stable' | 'apercu' | 'archive' };

/** Les packs dans l'ordre du catalogue — les aperçus et les archives en dernier. */
export const CATALOGUE_PACKS: readonly CataloguePackView[] = [...STICKER_CATALOGUE_PACKS]
  .map((pack) => ({ slug: pack.slug, stage: pack.stage }))
  .sort((a, b) => Number(a.stage !== 'stable') - Number(b.stage !== 'stable'));
