/**
 * LE CATALOGUE DES STICKERS MEESHY (#22809) — le contrat des données que le
 * client charge à la demande depuis `/stickers/catalogue/` :
 * - `core.json` : chaque sticker, son pack, son humeur, sa catégorie et ses
 *   mots-clés FRANÇAIS, qui sont aussi les CLÉS du lexique ;
 * - `<langue>.json` : pour chacune des sept langues de l'application, le
 *   titre de chaque sticker, la traduction de chaque mot-clé, le libellé et
 *   les mots déclencheurs de chaque humeur, les libellés des catégories et
 *   des packs.
 *
 * Le français porte les clés parce que les sources dessinées l'étaient en
 * français ; il n'a aucune autre préséance : la recherche lit les langues du
 * prisme du lecteur, dans leur ordre.
 *
 * Un sticker du catalogue part comme tous les stickers : l'image jointe pour
 * les clients qui ne le redessinent pas, et le descripteur
 * `{ templateId: 'cat.<id>' }`. Sa sémantique ne voyage PAS dans le message :
 * elle se relit ici depuis son identifiant, et elle se GARDE avec un sticker
 * copié dans « Mes stickers » (`sticker-copy.ts`).
 */
import { PACK_LANGUAGES, type PackLanguage } from './content-pack.js';
import type { StickerMomentFace } from './sticker-moment.js';
import type { StickerSort } from './sticker-pack-aliases.js';
import { STICKER_CATALOGUE_PACKS } from './sticker-catalogue-packs.js';

export const STICKER_CATALOGUE_LANGUAGES = PACK_LANGUAGES;
export type StickerCatalogueLanguage = PackLanguage;

/** Les 29 humeurs, ordonnées comme le panneau les présente : de la joie au quotidien. */
export const STICKER_MOODS = [
  'joie',
  'rire',
  'fete',
  'amour',
  'tendresse',
  'coquin',
  'cool',
  'fierte',
  'surprise',
  'peur',
  'stress',
  'rage',
  'agacement',
  'refus',
  'boude',
  'jalousie',
  'tristesse',
  'coeur-brise',
  'morose',
  'nostalgie',
  'fatigue',
  'douleur',
  'gene',
  'faim',
  'salut',
  'soutien',
  'defi',
  'morbide',
  'quotidien',
] as const;
export type StickerMood = (typeof STICKER_MOODS)[number];

export const isStickerMood = (value: unknown): value is StickerMood =>
  typeof value === 'string' && (STICKER_MOODS as readonly string[]).includes(value);

/** La donnée qu'un Instant met en scène — l'heure, le lieu, la météo… */
export const STICKER_INSTANT_DATA = [
  'heure',
  'date',
  'duree',
  'distance',
  'lieu',
  'meteo',
  'temperature',
  'saison',
  'batterie',
  'evenement',
  'combinaison',
  'appareil',
  'musique',
  'sante',
  'jeu',
  'texte',
  'pas',
  'reference',
  /** La tension artérielle : saisie par l'auteur (#23816), lue dans Santé plus tard (#23846). */
  'tension',
  /** Le moment de la journée — aube, matin, midi, après-midi, soir, nuit (#23811) : une donnée de l'horloge. */
  'moment',
] as const;
export type StickerInstantData = (typeof STICKER_INSTANT_DATA)[number];

/**
 * Les packs du catalogue (#23999) : des packs THÉMATIQUES de 30 à 60 stickers, un style sur un thème, que
 * `tools/stickers-generateurs/packs-thematiques/decoupage.ts` génère avec la table d'alias des packs d'hier
 * (`design/sticker-packs/aliases.json`). Les packs de Mee et de Meo sont dessinés par le client
 * (`render: 'mee'`) ; les autres sont des SVG servis tels quels.
 *
 * Un dossier peut nourrir plusieurs packs (`dir`) : chaque sticker garde son identifiant `<dossier>.<nom>`,
 * qui adresse ses dessins et ses films, et prend dans son pack la clé `n` — son identifiant est
 * `meeshy.<pack>.<clé>`.
 *
 * `stage` dit ce que le porteur a validé : `apercu` montre un travail dont le
 * dessin attend encore sa décision, `archive` garde les premiers tours.
 */
export { STICKER_CATALOGUE_PACKS };
export type StickerCataloguePack = (typeof STICKER_CATALOGUE_PACKS)[number];
export type StickerCataloguePackSlug = StickerCataloguePack['slug'];
export type StickerCatalogueSvgPackSlug = Extract<StickerCataloguePack, { readonly render: 'svg' }>['slug'];

export const STICKER_CATALOGUE_SVG_PACKS: readonly StickerCatalogueSvgPackSlug[] = STICKER_CATALOGUE_PACKS.flatMap((pack) =>
  pack.render === 'svg' ? [pack.slug] : [],
);

export const isStickerCatalogueSvgPack = (slug: string): slug is StickerCatalogueSvgPackSlug =>
  (STICKER_CATALOGUE_SVG_PACKS as readonly string[]).includes(slug);

/**
 * LES STICKERS À DEUX (#22852) : une moitié qui OUVRE (`a`), celle qui la
 * COMPLÈTE (`b`), et leur FUSION — le sticker que deux personnes composent en
 * se répondant. Seule, une moitié reste un sticker ordinaire ; un client qui
 * ne connaît pas les duos voit deux stickers qui se répondent.
 */
export const STICKER_DUO_ROLES = ['a', 'b', 'fusion'] as const;
export type StickerDuoRole = (typeof STICKER_DUO_ROLES)[number];
export type StickerDuo = { readonly key: string; readonly role: StickerDuoRole };
export const isStickerDuoRole = (value: unknown): value is StickerDuoRole =>
  typeof value === 'string' && (STICKER_DUO_ROLES as readonly string[]).includes(value);

/**
 * Une entrée de `core.json`. Les clés sont COURTES parce que le fichier porte
 * plus de deux mille entrées : `f` pack, `t` titre français, `m` humeur,
 * `c` catégorie, `k` mots-clés (clés du lexique), `d` donnée d'un Instant,
 * `q` moment où le sticker est juste (#23125, `sticker-moment.ts`), `n` clé dans le
 * pack et `o` sorte (#23999), `e` emoji
 * de repli, `s` style de dessin, `w` personnage, `u` moitié d'un sticker à
 * deux, `r` moteur de rendu.
 */
export type StickerCatalogueEntry = {
  /** `<dossier du pack>.<nom>` — il devient `cat.<id>` dans le `templateId` du message. */
  readonly id: string;
  readonly f: StickerCataloguePackSlug;
  /** La clé du sticker dans son pack (#23999), quand elle n'est pas son nom de dossier (`stickerCatalogueKeyOf`). */
  readonly n?: string;
  /** Sa sorte, déclarée (#23999) : fixe, animé, instant (rempli à l'envoi) ou live (mis à jour en direct). */
  readonly o?: StickerSort;
  readonly t: string;
  readonly m: StickerMood;
  readonly c: string;
  readonly k?: readonly string[];
  readonly d?: StickerInstantData;
  readonly q?: StickerMomentFace;
  readonly e?: string;
  readonly s?: string;
  readonly w?: string;
  readonly u?: StickerDuo;
  readonly r: 'svg' | 'mee';
};

/**
 * La clé d'un sticker dans son pack (#23999) : `n` quand le découpage thématique l'a renommé
 * (`mee.mee-coucou` → `coucou`), son nom de dossier sinon. Son identifiant est `meeshy.<f>.<clé>`.
 */
export const stickerCatalogueKeyOf = (entry: Pick<StickerCatalogueEntry, 'id' | 'n'>): string => entry.n ?? entry.id.slice(entry.id.indexOf('.') + 1);

export type StickerCatalogueCore = {
  readonly version: number;
  readonly count: number;
  readonly moods: readonly StickerMood[];
  readonly stickers: readonly StickerCatalogueEntry[];
};

export type StickerCatalogueLanguageDoc = {
  readonly lang: StickerCatalogueLanguage;
  readonly moods: Readonly<Record<StickerMood, { readonly label: string; readonly words: readonly string[] }>>;
  readonly categories: Readonly<Record<string, string>>;
  readonly packs: Readonly<Record<string, { readonly name: string; readonly description: string }>>;
  /** Absents en français : le titre de `core.json` en tient lieu. */
  readonly titles: Readonly<Record<string, string>>;
  /** Absents en français : la clé EST le mot-clé. */
  readonly keywords: Readonly<Record<string, readonly string[]>>;
};

export const STICKER_CATALOGUE_TEMPLATE_PREFIX = 'cat.';
export const STICKER_CATALOGUE_ROOT = '/stickers/catalogue';
const ID_PATTERN = /^[a-z0-9-]+\.[a-z0-9-]+$/;

export const stickerCatalogueTemplateId = (id: string): string => `${STICKER_CATALOGUE_TEMPLATE_PREFIX}${id}`;

/** L'identifiant de catalogue qu'un `templateId` désigne — `null` s'il n'en vient pas. */
export function stickerCatalogueIdOf(templateId: string | undefined): string | null {
  if (templateId === undefined || !templateId.startsWith(STICKER_CATALOGUE_TEMPLATE_PREFIX)) return null;
  const id = templateId.slice(STICKER_CATALOGUE_TEMPLATE_PREFIX.length);
  return ID_PATTERN.test(id) ? id : null;
}

const drawnInOf = (dir: string): readonly StickerCatalogueLanguage[] | null => {
  const pack = STICKER_CATALOGUE_PACKS.find((candidate) => candidate.dir === dir);
  return pack !== undefined && 'drawnIn' in pack ? pack.drawnIn : null;
};

const primaryLanguage = (language: string): string => language.toLowerCase().split(/[-_]/)[0] ?? '';

/**
 * La langue dans laquelle un lecteur VOIT un sticker écrit (#22995) — `null`
 * pour un pack dessiné dans une seule langue. Le prisme du lecteur se descend
 * dans l'ordre : la première de ses langues où le sticker est dessiné gagne,
 * la langue d'écriture (`drawnIn[0]`) concourant à son rang comme les autres ;
 * aucune ⇒ la langue d'écriture.
 */
export function stickerCatalogueDrawnLanguage(id: string, readerLanguages: readonly string[] = []): StickerCatalogueLanguage | null {
  if (!ID_PATTERN.test(id)) return null;
  const drawnIn = drawnInOf(id.split('.')[0] ?? '');
  if (drawnIn === null) return null;
  const served = readerLanguages.map(primaryLanguage).find((language) => (drawnIn as readonly string[]).includes(language));
  return (served as StickerCatalogueLanguage | undefined) ?? drawnIn[0] ?? null;
}

/**
 * L'adresse du SVG d'un sticker servi tel quel ; `null` pour un Mee, que le
 * client redessine. Un sticker écrit se sert dans la langue du lecteur :
 * `svg/<dossier>/<langue>/<nom>.svg`, l'original restant à `svg/<dossier>/<nom>.svg`.
 */
export function stickerCatalogueAssetPath(entry: Pick<StickerCatalogueEntry, 'id' | 'r'>, readerLanguages: readonly string[] = []): string | null {
  if (entry.r !== 'svg' || !ID_PATTERN.test(entry.id)) return null;
  const [dir, name] = entry.id.split('.');
  const drawn = stickerCatalogueDrawnLanguage(entry.id, readerLanguages);
  const original = drawnInOf(dir ?? '')?.[0];
  const folder = drawn === null || drawn === original ? '' : `${drawn}/`;
  return `${STICKER_CATALOGUE_ROOT}/svg/${dir}/${folder}${name}.svg`;
}

export const stickerCatalogueDocPath = (doc: 'core' | StickerCatalogueLanguage): string => `${STICKER_CATALOGUE_ROOT}/${doc}.json`;

/**
 * LES TROIS TYPES DE STICKER (#23115) : tout sticker est `normal`, `instant`
 * (il CAPTURE une valeur du moment — l'heure, le lieu, la météo, le message
 * tapé — que le client écrit dans son dessin) ou `duo` (il SE COMBINE : une
 * moitié qui, suivie de l'autre, compose la fusion — décision porteur du
 * 2026-12-10). Mee & Meo ensemble est UN sticker, donc normal : être à deux
 * personnages ne fait pas un duo. Le type se CALCULE depuis l'entrée : le
 * catalogue servi ne change pas de forme. Le duo passe avant l'instant : une
 * moitié qui porte aussi une donnée (pack `meeshy-duos`) ne vit qu'avec
 * l'autre moitié, et doit se trouver sous la puce Duo.
 *
 * Un Instant est un sticker qui ÉCRIT sa donnée (#23215) : un Mee ou un Meo
 * (`r: 'mee'`) dans l'emplacement que la donnée remplit. Un dessin du catalogue
 * (`r: 'svg'`) qui déclare une donnée reste normal : sa valeur est figée dans
 * son dessin, et une plaque collée dessous ne la rend pas vivante (#23432) —
 * les stickers vivants (`sticker-vivant.ts`) dessinent leur donnée. Un Mee
 * dont la donnée n'a pas d'emplacement reste normal.
 */
export const STICKER_KINDS = ['normal', 'instant', 'duo'] as const;
export type StickerKind = (typeof STICKER_KINDS)[number];

/** Les données qu'un Mee écrit dans son dessin — ses emplacements `time`, `place`, `weather`, `message`. */
export const STICKER_LIVE_INSTANT_DATA = ['heure', 'lieu', 'meteo', 'texte'] as const satisfies readonly StickerInstantData[];

const isLiveInstantData = (datum: StickerInstantData | undefined): boolean =>
  datum !== undefined && (STICKER_LIVE_INSTANT_DATA as readonly StickerInstantData[]).includes(datum);

/** Le sticker écrit-il sa donnée ? Seul un Mee le fait, dans l'emplacement redessiné de sa donnée vivante. */
export const writesInstantData = (entry: Pick<StickerCatalogueEntry, 'd' | 'r'>): boolean =>
  entry.r === 'mee' && isLiveInstantData(entry.d);

export function stickerKindOf(entry: Pick<StickerCatalogueEntry, 'd' | 'u' | 'r'>): StickerKind {
  if (entry.u !== undefined) return 'duo';
  if (writesInstantData(entry)) return 'instant';
  return 'normal';
}
