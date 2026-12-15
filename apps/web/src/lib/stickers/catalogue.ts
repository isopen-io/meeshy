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
import { resolveStickerIdentity, type StickerPackAliases } from '@meeshy/shared/types/sticker-pack-aliases';
import { buildStickerSearchIndex, stickerSemanticsIn, type StickerSearchIndex } from '@meeshy/shared/utils/sticker-search';

import { browserIdle, type IdleScheduler } from '@/lib/view/screen-preload';

/**
 * **LE CATALOGUE COMPLET DES STICKERS MEESHY** (#22809) — plus de deux mille
 * stickers, chacun avec une humeur, une catégorie et des mots-clés dans les
 * sept langues. Les fichiers vivent sous `public/stickers/catalogue/` : le
 * noyau (`core.json`) et un document par langue. Rien n'entre au démarrage ;
 * la feuille de stickers charge le noyau et les langues du lecteur à la
 * PREMIÈRE ouverture de l'onglet, puis l'index reste en mémoire pour la
 * session.
 *
 * L'index sert en DEUX vagues (#22968). La première — la langue de
 * l'interface, le français (la langue des clés) et l'anglais (« OMG »,
 * « love ») — rend la feuille utilisable tout de suite ; les quatre autres
 * langues arrivent ensuite, sans rien bloquer, et l'index complet les
 * intègre au premier moment d'inactivité : on trouve alors un sticker par un
 * mot de n'importe laquelle des sept langues. Chaque document n'est lu qu'une
 * fois par session.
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

/** Le noyau qu'un index porte déjà — `buildStickerSearchIndex` n'en lit que les stickers, dans leur ordre. */
const coreOf = (index: StickerSearchIndex): StickerCatalogueCore => ({
  version: 0,
  count: index.entries.length,
  moods: [...index.byMood.keys()],
  stickers: index.entries,
});

/**
 * L'index des SEPT langues, depuis celui d'une première vague : les mêmes
 * stickers, les documents manquants lus puis ajoutés APRÈS ceux déjà servis
 * (la langue du lecteur reste en tête). Le recalcul attend un moment
 * d'inactivité — il coûte une longue tâche, qui ne doit pas tomber sur une
 * frappe. Un index déjà complet est rendu tel quel, sans rien relire.
 */
export async function completeStickerCatalogue(
  index: StickerSearchIndex,
  { fetcher = fetchJson, idle = browserIdle }: { readonly fetcher?: CatalogueFetch; readonly idle?: IdleScheduler } = {},
): Promise<StickerSearchIndex> {
  const missing = STICKER_CATALOGUE_LANGUAGES.filter((lang) => !index.languages.includes(lang));
  if (missing.length === 0) return index;
  const docs = (await Promise.all(missing.map((lang) => fetcher(stickerCatalogueDocPath(lang))))).filter(isDoc);
  await new Promise<void>((resolve) => idle(resolve));
  return buildStickerSearchIndex(coreOf(index), [...index.docs, ...docs]);
}

/** Ce qu'une consultation retient de l'index : le plus riche des deux, tant que la langue du lecteur est la même. */
export const richerStickerIndex = (current: StickerSearchIndex | null, next: StickerSearchIndex): StickerSearchIndex =>
  current !== null && current.languages[0] === next.languages[0] && current.languages.length >= next.languages.length ? current : next;

const loaded = new Map<string, Promise<StickerSearchIndex>>();
const completed = new Map<string, Promise<StickerSearchIndex>>();

/** Une seule lecture par clé et par session ; un échec s'oublie et se rejoue à la prochaine ouverture. */
function once(cache: Map<string, Promise<StickerSearchIndex>>, key: string, load: () => Promise<StickerSearchIndex>): Promise<StickerSearchIndex> {
  const known = cache.get(key);
  if (known !== undefined) return known;
  const pending = load().catch((error: unknown) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, pending);
  return pending;
}

/**
 * L'index de la langue du lecteur — la première vague, servie dès qu'elle
 * est lue. `onComplete` demande AUSSI les sept langues : il reçoit l'index
 * complet quand il est prêt, et ne reçoit rien si leur lecture échoue (la
 * première vague reste servie).
 */
export function stickerCatalogue(language: string, onComplete?: (index: StickerSearchIndex) => void): Promise<StickerSearchIndex> {
  const key = catalogueLanguageOf(language);
  const first = once(loaded, key, () => loadStickerCatalogue(key));
  if (onComplete !== undefined) {
    once(completed, key, () => first.then((index) => completeStickerCatalogue(index))).then(onComplete, () => undefined);
  }
  return first;
}

/** Le chargeur qu'une consultation reçoit : `stickerCatalogue`, ou celui d'un témoin. */
export type StickerCatalogueLoad = (language: string, onComplete?: (index: StickerSearchIndex) => void) => Promise<StickerSearchIndex>;

/** TÉMOIN SEUL. */
export function resetStickerCatalogueForTests(): void {
  loaded.clear();
  completed.clear();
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

/** L'entrée qu'un `templateId` désigne — un `cat.`, un Mee rangé au catalogue, ou son identifiant d'aujourd'hui (#23999). */
export function catalogueEntryOfTemplate(index: StickerSearchIndex, templateId: string | undefined): StickerCatalogueEntry | undefined {
  if (templateId === undefined) return undefined;
  const id = stickerCatalogueIdOf(templateId);
  if (id !== null) {
    const position = index.byId.get(id);
    return position === undefined ? undefined : index.entries[position];
  }
  if (!templateId.startsWith('mee.')) return catalogueEntryOfIdentity(index, templateId);
  const meeId = templateId.slice('mee.'.length);
  return index.entries.find((entry) => entry.r === 'mee' && entry.id.slice(entry.id.indexOf('.') + 1) === meeId);
}

const keyOf = (entry: StickerCatalogueEntry): string => entry.n ?? entry.id.slice(entry.id.indexOf('.') + 1);

/**
 * La table d'alias que le catalogue chargé porte à lui seul : chaque id d'hier vers sa place d'aujourd'hui. Les
 * anciens PACKS n'y sont pas : le catalogue ne les nomme plus, seule la table servie par la passerelle les connaît.
 */
const catalogueAliases = new WeakMap<StickerSearchIndex, StickerPackAliases>();
const aliasesOfIndex = (index: StickerSearchIndex): StickerPackAliases => {
  const known = catalogueAliases.get(index);
  if (known !== undefined) return known;
  const built: StickerPackAliases = { version: 1, publisher: 'meeshy', packs: {}, items: Object.fromEntries(index.entries.map((entry) => [entry.id, `${entry.f}/${keyOf(entry)}`])) };
  catalogueAliases.set(index, built);
  return built;
};

/**
 * L'entrée qu'un sticker désigne sous N'IMPORTE LAQUELLE de ses formes (#23999) : `meeshy.<pack>.<clé>`,
 * `<pack>/<clé>`, son id d'hier (`fait-main.combo-fiche-0`), ses gabarits (`cat.…`, `mee.…`). Une référence à un
 * ANCIEN pack (`meeshy-fait-main/combo-fiche-0`) se lit par la table d'alias de la passerelle (`aliases`) ; sans
 * elle, elle ne se devine pas.
 */
export function catalogueEntryOfIdentity(index: StickerSearchIndex, identity: string, aliases?: StickerPackAliases): StickerCatalogueEntry | undefined {
  const own = aliasesOfIndex(index);
  const table: StickerPackAliases = aliases === undefined ? own : { ...own, packs: aliases.packs, items: { ...own.items, ...aliases.items } };
  const address = resolveStickerIdentity(table, identity);
  if (address === null) return undefined;
  return index.entries.find((entry) => entry.f === address.pack && keyOf(entry) === address.key);
}

export type CataloguePackView = { readonly slug: string; readonly stage: 'stable' | 'apercu' | 'archive' };

/** Les packs dans l'ordre du catalogue — les aperçus et les archives en dernier. */
export const CATALOGUE_PACKS: readonly CataloguePackView[] = [...STICKER_CATALOGUE_PACKS]
  .map((pack) => ({ slug: pack.slug, stage: pack.stage }))
  .sort((a, b) => Number(a.stage !== 'stable') - Number(b.stage !== 'stable'));

/** Le pack que la feuille ouvre : le premier pack DESSINÉ validé du catalogue (les packs de Mee ont leur onglet). */
export const DEFAULT_CATALOGUE_PACK: string = STICKER_CATALOGUE_PACKS.find((pack) => pack.render === 'svg' && pack.stage === 'stable')?.slug ?? STICKER_CATALOGUE_PACKS[0].slug;
