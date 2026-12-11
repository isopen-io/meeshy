/**
 * LES LOIS DE SENS NOURRIES PAR LES MANIFESTES DE PACK (#23141, #23144) —
 * des adaptateurs PURS d'une version de pack (`StickerPackRevision`, lue par
 * `readStickerPackRevision`) vers ce que les lois de sens lisent déjà. Elles
 * restent inchangées, comme leurs vecteurs :
 * - la recherche et la suggestion (`sticker-search.ts`), puis le moment
 *   (`sticker-moment.ts`), lisent `stickerCatalogueOfRevisions` : un cœur et
 *   un document par langue ;
 * - la table des combinaisons (`sticker-combinations.ts`) lit
 *   `stickerCombinationsOfRevisions` : ce qui se combine aujourd'hui ;
 * - l'appariement (`sticker-pairing.ts`) lit `stickerHalvesOfRef`, et la fusion
 *   qu'il annonce s'affiche par `stickerFusionRefOf` : l'un et l'autre lisent la
 *   version que CITE le message, jamais la plus récente, pour qu'une nouvelle
 *   version ne réécrive pas une conversation et que deux clients la rendent pareil.
 *
 * L'identité d'un item est celle de sa référence (`stickerRefIdentity`) :
 * `<pack>/<clé>`. Les règles, et ce que la loi de recherche ne sait pas encore
 * dire (#23236), sont écrites dans `fixtures/sticker-revision-adapters/`, dont
 * les vecteurs se rejouent à l'identique sur iOS et Android.
 */
import { PACK_LANGUAGES, type PackLanguage } from '../types/content-pack.js';
import { MEESHY_PUBLISHER_SLUG } from '../types/pack-publisher.js';
import {
  STICKER_DUO_ROLES,
  STICKER_MOODS,
  type StickerCatalogueCore,
  type StickerCatalogueEntry,
  type StickerCatalogueLanguageDoc,
  type StickerCataloguePackSlug,
  type StickerDuo,
  type StickerMood,
} from '../types/sticker-catalogue.js';
import type { StickerPackItem, StickerPackLanguageMap, StickerPackRevision } from '../types/sticker-pack-revision.js';
import { stickerRefIdentity, type PackStickerRef, type StickerRef } from '../types/sticker-ref.js';
import {
  stickerCombinationTable,
  stickerFusionTemplateOf,
  stickerHalvesOf,
  type StickerCombination,
  type StickerCombinationTable,
} from './sticker-combinations.js';
import type { StickerHalf } from './sticker-pairing.js';

/** Les libellés et les mots des 29 humeurs dans une langue : aucun manifeste ne les porte. */
export type StickerMoodLexicon = Pick<StickerCatalogueLanguageDoc, 'lang' | 'moods'>;

export type StickerRevisionCatalogue = {
  readonly core: StickerCatalogueCore;
  readonly docs: readonly StickerCatalogueLanguageDoc[];
};

const CORE_VERSION = 1;
const FRENCH: PackLanguage = 'fr';
const PUBLISHER_SEPARATOR = '/';
const PACK_MARK = '#';
const COMBINATION_SEPARATOR = '.';
const RENDER: StickerCatalogueEntry['r'] = 'svg';

type Labels = StickerPackLanguageMap<string>;

/** Une catégorie telle qu'une entrée la porte (`c`), et ce qui la libelle. */
type Category = { readonly name: string; readonly labels: Labels; readonly fallback: string };

type Placed = { readonly revision: StickerPackRevision; readonly item: StickerPackItem; readonly category: Category };

/** Une table sans prototype : `constructor` est une clé de catégorie, une clé d'item et un mot-clé valides (#23211). */
const tableOf = <T,>(pairs: readonly (readonly [string, T])[]): Readonly<Record<string, T>> => {
  const table: Record<string, T> = Object.create(null);
  pairs.forEach(([key, value]) => {
    table[key] = value;
  });
  return table;
};

const inLanguage = <T,>(map: StickerPackLanguageMap<T>, lang: PackLanguage): T | undefined => map[lang] ?? map[FRENCH];

/** La référence d'un item : son pack, sa version, sa clé et son repli — ni variante ni texte de zone. */
export const stickerRefOfItem = (revision: StickerPackRevision, item: StickerPackItem): PackStickerRef => ({
  kind: 'pack',
  pack: revision.pack,
  rev: revision.rev,
  key: item.key,
  alt: item.alt,
});

const identityOf = (revision: StickerPackRevision, item: StickerPackItem): string => stickerRefIdentity(stickerRefOfItem(revision, item));

/** Une version par pack : la plus haute, la première à version égale. Celle qui reste garde sa place. */
export const currentStickerPackRevisions = (revisions: readonly StickerPackRevision[]): readonly StickerPackRevision[] => {
  const kept = new Map<string, number>();
  revisions.forEach((revision, index) => {
    const held = kept.get(revision.pack);
    const heldRev = held === undefined ? undefined : revisions[held]?.rev;
    if (heldRev === undefined || revision.rev > heldRev) kept.set(revision.pack, index);
  });
  return revisions.filter((revision, index) => kept.get(revision.pack) === index);
};

const combinationKeyOf = (revision: StickerPackRevision, combination: StickerCombination): string =>
  `${revision.pack}${COMBINATION_SEPARATOR}${combination.key}`;

/** La première combinaison du manifeste où l'item tient un rôle, lu dans l'ordre `a`, `b`, `fusion`. */
const duoOf = (revision: StickerPackRevision, item: StickerPackItem): StickerDuo | undefined =>
  revision.combinations.flatMap((combination): StickerDuo[] => {
    const role = STICKER_DUO_ROLES.find((candidate) => combination[candidate] === item.key);
    return role === undefined ? [] : [{ key: combinationKeyOf(revision, combination), role }];
  })[0];

/**
 * La loi de recherche type `f` sur les vingt packs du catalogue d'hier, mais ne le lit que dans l'ensemble
 * des packs installés (`ReadonlySet<string>`) : le slug d'un pack de tiers y est aussi bien défini (#23236).
 */
const packOfTheSearchLaw = (pack: string): StickerCataloguePackSlug => pack as StickerCataloguePackSlug;

/**
 * L'humeur d'un item, ou son identité s'il n'en a pas : une humeur à lui seul, qu'aucun mot ne trahit (#23236).
 * La loi type `m` sur les 29 humeurs, mais ne le lit que comme clé — de `byMood`, de la preuve d'humeur et du
 * libellé de la fiche. Une identité porte « / » : elle n'y rencontre ni une humeur ni une autre identité.
 */
const moodOfTheSearchLaw = (item: StickerPackItem, identity: string): StickerMood => item.meaning.mood ?? (identity as StickerMood);

const entryOf = ({ revision, item, category }: Placed): StickerCatalogueEntry => {
  const id = identityOf(revision, item);
  const { moment } = item.meaning;
  const duo = duoOf(revision, item);
  return {
    id,
    f: packOfTheSearchLaw(revision.pack),
    t: item.titles.fr ?? item.key,
    m: moodOfTheSearchLaw(item, id),
    c: category.name,
    k: item.meaning.keywords.fr ?? [],
    ...(moment === undefined ? {} : { q: moment }),
    e: item.alt,
    ...(duo === undefined ? {} : { u: duo }),
    r: RENDER,
  };
};

/** L'éditeur `meeshy` écrit ses catégories nues, celles du catalogue d'aujourd'hui ; un autre, `<éditeur>/<clé>`. */
const publisherScopeOf = (revision: StickerPackRevision): string =>
  revision.publisher.slug === MEESHY_PUBLISHER_SLUG ? '' : `${revision.publisher.slug}${PUBLISHER_SEPARATOR}`;

/**
 * Deux façons de libeller sont la même quand elles S'AFFICHENT pareil dans les sept langues, un libellé absent se
 * lisant en français, et se comparent unité UTF-16 par unité UTF-16, sans normalisation : le juge garde un texte tel quel.
 */
const sameLabels = (left: Labels, right: Labels): boolean =>
  PACK_LANGUAGES.every((lang) => inLanguage(left, lang) === inLanguage(right, lang));

type Declaration = { readonly pack: string; readonly key: string; readonly shared: string; readonly labels: Labels };

/** Les catégories que nomme au moins un item de son pack : les seules qui comptent. */
const namedDeclarationsOf = (revision: StickerPackRevision): readonly Declaration[] => {
  const named = new Set(revision.items.flatMap(({ meaning }) => (meaning.category === undefined ? [] : [meaning.category])));
  return revision.categories
    .filter(({ key }) => named.has(key))
    .map(({ key, labels }) => ({ pack: revision.pack, key, shared: `${publisherScopeOf(revision)}${key}`, labels }));
};

/** Les déclarations d'une même catégorie partagée, groupées par libellés identiques : un groupe par façon de la libeller. */
const labelGroupsOf = (declarations: readonly Declaration[]): readonly (readonly Declaration[])[] =>
  declarations.reduce<readonly (readonly Declaration[])[]>((groups, declaration) => {
    const at = groups.findIndex(([first]) => first !== undefined && sameLabels(first.labels, declaration.labels));
    return at === -1 ? [...groups, [declaration]] : groups.map((group, i) => (i === at ? [...group, declaration] : group));
  }, []);

/** Le plus petit slug d'un groupe, dans l'ordre des unités UTF-16 : un slug est ASCII, l'ordre est le même partout. */
const smallestPackOf = (group: readonly Declaration[]): string =>
  group.map(({ pack }) => pack).reduce((smallest, pack) => (pack < smallest ? pack : smallest));

/**
 * Le nom d'une catégorie partagée : nu quand tous les packs de l'éditeur la libellent pareil ; sinon chaque façon
 * de la libeller garde la sienne, marquée du plus petit slug de son groupe. Rien ne dépend de l'ordre des versions.
 */
const sharedCategoriesOf = (declarations: readonly Declaration[]): readonly (readonly [string, Category])[] => {
  const groups = labelGroupsOf(declarations);
  return groups.flatMap((group) =>
    group.map(({ pack, key, shared, labels }): readonly [string, Category] => [
      `${pack}${PUBLISHER_SEPARATOR}${key}`,
      { name: groups.length === 1 ? shared : `${shared}${PACK_MARK}${smallestPackOf(group)}`, labels, fallback: key },
    ]),
  );
};

/** La catégorie de chaque item nommé, indexée par `<pack>/<clé de catégorie>` (#23211). */
const namedCategoriesOf = (revisions: readonly StickerPackRevision[]): ReadonlyMap<string, Category> => {
  const byShared = new Map<string, readonly Declaration[]>();
  revisions.flatMap(namedDeclarationsOf).forEach((declaration) => {
    byShared.set(declaration.shared, [...(byShared.get(declaration.shared) ?? []), declaration]);
  });
  return new Map([...byShared.values()].flatMap(sharedCategoriesOf));
};

/** Un item sans catégorie compte dans celle de son pack, libellée du nom du pack. */
const packCategoryOf = (revision: StickerPackRevision): Category => ({
  name: `${PACK_MARK}${revision.pack}`,
  labels: Object.fromEntries(
    PACK_LANGUAGES.flatMap((lang) => {
      const names = revision.names[lang];
      return names === undefined ? [] : [[lang, names.name] as const];
    }),
  ),
  fallback: revision.pack,
});

const placedOf = (revisions: readonly StickerPackRevision[]): readonly Placed[] => {
  const named = namedCategoriesOf(revisions);
  return revisions.flatMap((revision) =>
    revision.items.map((item) => {
      const key = item.meaning.category;
      const category = key === undefined ? undefined : named.get(`${revision.pack}${PUBLISHER_SEPARATOR}${key}`);
      return { revision, item, category: category ?? packCategoryOf(revision) };
    }),
  );
};

const categoriesIn = (placed: readonly Placed[], lang: PackLanguage): Readonly<Record<string, string>> => {
  const categories = [...new Map(placed.map(({ category }) => [category.name, category] as const)).values()];
  return tableOf(categories.map(({ name, labels, fallback }) => [name, inLanguage(labels, lang) ?? fallback]));
};

const packsIn = (revisions: readonly StickerPackRevision[], lang: PackLanguage): StickerCatalogueLanguageDoc['packs'] =>
  tableOf(revisions.map((revision) => [revision.pack, inLanguage(revision.names, lang) ?? { name: revision.pack, description: '' }]));

/** En français, la loi lit le titre de l'entrée ; dans une autre langue, le titre que l'item y a, s'il en a un. */
const titlesIn = (placed: readonly Placed[], lang: PackLanguage): Readonly<Record<string, string>> =>
  tableOf(
    lang === FRENCH
      ? []
      : placed.flatMap(({ revision, item }) => {
          const title = item.titles[lang];
          return title === undefined ? [] : [[identityOf(revision, item), title] as const];
        }),
  );

/**
 * Le document d'une langue. Son lexique de mots-clés reste vide : la loi ne lit les mots-clés d'une autre
 * langue que par un lexique partagé, indexé par mot-clé français, qui prêterait à un item les mots d'un autre
 * ou les lui retirerait. Les mots-clés des autres langues attendent la loi de #23236.
 */
const docOf = (
  lexicon: StickerMoodLexicon,
  revisions: readonly StickerPackRevision[],
  placed: readonly Placed[],
): StickerCatalogueLanguageDoc => ({
  lang: lexicon.lang,
  moods: lexicon.moods,
  categories: categoriesIn(placed, lexicon.lang),
  packs: packsIn(revisions, lexicon.lang),
  titles: titlesIn(placed, lexicon.lang),
  keywords: tableOf<readonly string[]>([]),
});

const usedMoodsOf = (stickers: readonly StickerCatalogueEntry[]): readonly StickerMood[] => {
  const used = new Set<string>(stickers.map((entry) => entry.m));
  return STICKER_MOODS.filter((mood) => used.has(mood));
};

/** Le cœur et les documents de langue que lisent la recherche, la suggestion et le moment. */
export const stickerCatalogueOfRevisions = (
  revisions: readonly StickerPackRevision[],
  lexicons: readonly StickerMoodLexicon[],
): StickerRevisionCatalogue => {
  const current = currentStickerPackRevisions(revisions);
  const placed = placedOf(current);
  const stickers = placed.map(entryOf);
  return {
    core: { version: CORE_VERSION, count: stickers.length, moods: usedMoodsOf(stickers), stickers },
    docs: lexicons.map((lexicon) => docOf(lexicon, current, placed)),
  };
};

/**
 * Les combinaisons d'une version : la clé préfixée du pack, chaque item nommé par son identité. Une clé qu'aucun
 * item ne porte — qu'un manifeste lu n'a jamais — se nomme `''`, et la table refuse la combinaison.
 */
const combinationsOfRevision = (revision: StickerPackRevision): readonly StickerCombination[] => {
  const identities = new Map(revision.items.map((item) => [item.key, identityOf(revision, item)] as const));
  const identity = (key: string): string => identities.get(key) ?? '';
  return revision.combinations.map((combination) => ({
    key: combinationKeyOf(revision, combination),
    a: identity(combination.a),
    b: identity(combination.b),
    fusion: identity(combination.fusion),
  }));
};

/** Ce qui se combine aujourd'hui, pour `stickerCombinationTable` : les combinaisons de la version courante de chaque pack. */
export const stickerCombinationsOfRevisions = (revisions: readonly StickerPackRevision[]): readonly StickerCombination[] =>
  currentStickerPackRevisions(revisions).flatMap(combinationsOfRevision);

/** La version qu'une référence cite, parmi celles qu'on a : la première qui porte son pack et sa version. */
const citedRevisionOf = (revisions: readonly StickerPackRevision[], ref: StickerRef): StickerPackRevision | undefined =>
  ref.kind === 'pack' ? revisions.find((revision) => revision.pack === ref.pack && revision.rev === ref.rev) : undefined;

const tableOfRevision = (revision: StickerPackRevision): StickerCombinationTable => stickerCombinationTable(combinationsOfRevision(revision));

/**
 * Les moitiés qu'un message porte, lues dans la version qu'il CITE. Aucune pour ce qui ne se combine pas, ni pour
 * une version qu'on n'a pas : le message s'affiche seul jusqu'à ce que son manifeste arrive.
 */
export const stickerHalvesOfRef = (revisions: readonly StickerPackRevision[], ref: StickerRef): readonly StickerHalf[] => {
  const revision = citedRevisionOf(revisions, ref);
  return revision === undefined ? [] : stickerHalvesOf(tableOfRevision(revision), stickerRefIdentity(ref));
};

/**
 * Le sticker entier qu'affiche la fusion `key`, annoncée sur le message qui complète : l'item de la version que CE
 * message cite. `null` si cette version n'est pas là ou ne déclare pas la combinaison.
 */
export const stickerFusionRefOf = (revisions: readonly StickerPackRevision[], ref: StickerRef, key: string): PackStickerRef | null => {
  const revision = citedRevisionOf(revisions, ref);
  if (revision === undefined) return null;
  const fusion = stickerFusionTemplateOf(tableOfRevision(revision), key);
  const item = revision.items.find((candidate) => identityOf(revision, candidate) === fusion);
  return item === undefined ? null : stickerRefOfItem(revision, item);
};
