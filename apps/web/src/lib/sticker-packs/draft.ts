import { isStickerAnimated, stickerMimeFromSignature } from '@meeshy/shared/types/sticker-definition';
import { STICKER_PACK_LIMITS, STICKER_TEXT_WEIGHTS, validateStickerPackManifest } from '@meeshy/shared/types/sticker-pack';
import type {
  StickerKind,
  StickerPackManifest,
  StickerPackProblem,
  StickerPackProblemCode,
  StickerTextBox,
  StickerTextZone,
} from '@meeshy/shared/types/sticker-pack';
import { CREATOR_STICKER_FILM_BOUNDS, judgeStickerFilm, stickerFilmTiming } from '@meeshy/shared/utils/sticker-film-format';
import type { StickerFilmRefusal, StickerFilmRefusalReason, StickerFilmTiming } from '@meeshy/shared/utils/sticker-film-format';

import type { PlainStickerPacksKey } from '@/lib/i18n-sticker-packs-catalog';
import { INK } from '@/lib/mee/art';

/**
 * **LE BROUILLON D'UN PACK** (#9141) — ce que le tiers remplit dans l'éditeur,
 * et sa traduction en manifeste. Tout ce qui peut se DÉDUIRE se déduit, pour
 * que proposer un pack se résume à déposer ses images et lui donner un nom :
 * - l'adresse (`slug`) vient du nom ;
 * - la clé et le titre d'un sticker viennent du nom de son fichier ;
 * - le genre vient des OCTETS : une image qui bouge est cinématique, une
 *   image fixe est fixe ; seul « Instant » se choisit, parce qu'il ajoute du
 *   texte ;
 * - une zone d'Instant naît en bandeau en bas du sticker, déjà valide.
 * La validation est celle de la passerelle (`validateStickerPackManifest`) :
 * ce que l'éditeur accepte, la passerelle l'accepte.
 *
 * Un sticker peut joindre son FILM (#22860) : le JSON de son animation, jugé ici
 * par la loi même de la passerelle (`judgeStickerFilm`). Son image devient
 * l'affiche, et le sticker un cinématique.
 */

/** Le film joint à un sticker : son fichier, et ce que la loi du format en dit avant tout envoi. */
export type DraftFilm = {
  readonly file: File;
  /** Vide : la loi l'admet. Le poids empaqueté, lui, n'est connu que de la passerelle. */
  readonly refusals: readonly StickerFilmRefusal[];
  /** Sa durée et le début de sa boucle, quand ils se lisent. */
  readonly timing: StickerFilmTiming | null;
};

export type DraftItem = {
  readonly id: string;
  readonly file: File;
  readonly key: string;
  readonly title: string;
  readonly emoji: string;
  /** Lu dans les octets — ce qui décide entre fixe et cinématique. */
  readonly animated: boolean;
  readonly instant: boolean;
  readonly zones: readonly StickerTextZone[];
  /** `null` : le sticker n'a que son image. */
  readonly film: DraftFilm | null;
};

/**
 * Deux stickers du pack qui se complètent, et leur résultat (#22861) : chaque rôle porte la clé d'un sticker
 * du brouillon, ou rien tant qu'il n'est pas choisi. `id` devient la clé de la combinaison dans le manifeste.
 */
export type DraftCombination = { readonly id: string; readonly a: string; readonly b: string; readonly fusion: string };

export type PackDraft = {
  readonly name: string;
  readonly description: string;
  readonly author: string;
  readonly items: readonly DraftItem[];
  readonly combinations: readonly DraftCombination[];
};

export const EMPTY_DRAFT: PackDraft = { name: '', description: '', author: '', items: [], combinations: [] };

/** La première clé `duo-<n>` qu'aucune combinaison du brouillon ne porte. */
export const freshCombinationId = (combinations: readonly Pick<DraftCombination, 'id'>[]): string => {
  const taken = new Set(combinations.map((combination) => combination.id));
  const free = Array.from({ length: combinations.length + 1 }, (_, index) => `duo-${index + 1}`).find((id) => !taken.has(id));
  return free ?? `duo-${combinations.length + 1}`;
};

/** `Chats de Paris` → `chats-de-paris` ; borné, sans accent, sans tiret en bord. */
export function slugOf(value: string, max: number = STICKER_PACK_LIMITS.maxSlugLength): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, max)
    .replace(/^-+|-+$/g, '');
}

const titleOf = (fileName: string): string => {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  const title = base === '' ? 'Sticker' : base.charAt(0).toUpperCase() + base.slice(1);
  return title.slice(0, STICKER_PACK_LIMITS.maxTitleLength);
};

/** Une clé neuve, unique dans le pack : le nom du fichier, suffixé s'il est déjà pris. */
function freshKey(fileName: string, taken: ReadonlySet<string>): string {
  const base = slugOf(fileName.replace(/\.[^.]+$/, ''), STICKER_PACK_LIMITS.maxKeyLength - 3) || 'sticker';
  if (!taken.has(base)) return base;
  const n = Array.from({ length: STICKER_PACK_LIMITS.maxItems + 1 }, (_, i) => i + 2).find((i) => !taken.has(`${base}-${i}`));
  return `${base}-${n ?? taken.size + 2}`;
}

/** Le bandeau d'un Instant neuf s'écrit dans le poids le plus gras que le contrat admet (ses poids vont du plus maigre au plus gras). */
const [, , HEAVIEST_WEIGHT] = STICKER_TEXT_WEIGHTS;

/**
 * La zone d'un Instant qui vient d'être créé : un bandeau en bas, une ligne, un texte court — valide d'emblée.
 * Son encre est celle de la famille des stickers (`INK`, `lib/mee/art`) : un pack se dessine dans la même
 * palette que les stickers de Meeshy, il ne la recopie pas.
 */
export function defaultZone(index: number): StickerTextZone {
  return {
    slot: index === 0 ? 'texte' : `texte${index + 1}`,
    label: 'Texte',
    box: { x: 40, y: 392 - index * 110, width: 432, height: 96 },
    defaultText: 'Ton texte',
    maxLength: 16,
    maxLines: 1,
    minFontSize: STICKER_PACK_LIMITS.minFontSize,
    maxFontSize: 64,
    color: INK,
    weight: HEAVIEST_WEIGHT,
    align: 'center',
  };
}

/** `null` : ce fichier n'est pas une image dont on puisse faire un sticker. */
export async function draftItemOf(file: File, taken: ReadonlySet<string>, id: string): Promise<DraftItem | null> {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const mime = stickerMimeFromSignature(head);
  if (mime === null) return null;
  const bytes = mime === 'image/gif' ? new Uint8Array(await file.arrayBuffer()) : head;
  return { id, file, key: freshKey(file.name, taken), title: titleOf(file.name), emoji: '✨', animated: isStickerAnimated(bytes), instant: false, zones: [], film: null };
}

/** Le sticker au bout du pack, sous une clé qu'aucun autre n'y porte à cet instant. */
export const withItem = (draft: PackDraft, item: DraftItem): PackDraft => ({
  ...draft,
  items: [...draft.items, { ...item, key: freshKey(item.file.name, new Set(draft.items.map(({ key }) => key))) }],
});

const parsedJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/**
 * Ce que la loi du format dit d'un fichier déposé comme film. Un fichier trop lourd n'est pas lu ; un fichier
 * qui n'est pas du JSON est un film mal formé, jamais une erreur.
 */
export async function draftFilmOf(file: File): Promise<DraftFilm> {
  const limit = CREATOR_STICKER_FILM_BOUNDS.maxJsonBytes;
  if (file.size > limit) return { file, refusals: [{ reason: 'too-heavy', path: '', found: file.size, limit }], timing: null };
  const film = parsedJson(await file.text());
  return { file, refusals: judgeStickerFilm(film, { packedBytes: 0, jsonBytes: file.size }), timing: stickerFilmTiming(film) };
}

/** Un film fait bouger son sticker : son image, fixe, n'en est plus que l'affiche. */
export const kindOf = (item: Pick<DraftItem, 'animated' | 'instant' | 'film'>): StickerKind =>
  item.instant ? 'instant' : item.animated || item.film !== null ? 'cinematic' : 'static';

const EXTENSION: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/jpeg': 'jpg' };
const assetOf = (item: DraftItem): string => `${item.key}.${EXTENSION[item.file.type] ?? 'png'}`;
const filmAssetOf = (item: DraftItem): string => `${item.key}.json`;

/** Le manifeste du brouillon et les fichiers à joindre, nommés comme le manifeste les désigne. */
export function manifestOf(draft: PackDraft): { readonly manifest: StickerPackManifest; readonly files: ReadonlyMap<string, Blob> } {
  return {
    manifest: {
      slug: slugOf(draft.name),
      name: draft.name.trim(),
      description: draft.description.trim(),
      author: draft.author.trim(),
      items: draft.items.map((item) => ({
        key: item.key,
        title: item.title.trim(),
        emoji: item.emoji.trim(),
        kind: kindOf(item),
        asset: assetOf(item),
        ...(item.instant ? { zones: item.zones } : {}),
        ...(item.film === null ? {} : { film: filmAssetOf(item) }),
      })),
      ...(draft.combinations.length === 0 ? {} : { combinations: draft.combinations.map(({ id, a, b, fusion }) => ({ key: id, a, b, fusion })) }),
    },
    files: new Map(
      draft.items.flatMap((item): readonly (readonly [string, Blob])[] => [
        [assetOf(item), item.file],
        ...(item.film === null ? [] : [[filmAssetOf(item), item.film.file] as const]),
      ]),
    ),
  };
}

export const draftProblems = (draft: PackDraft): readonly StickerPackProblem[] => {
  const result = validateStickerPackManifest(manifestOf(draft).manifest);
  return result.ok ? [] : result.problems;
};

/** Les films que la loi refuse, chacun avec l'indice de son sticker : tant qu'il en reste un, rien ne part. */
export const draftFilmRefusals = (draft: PackDraft): readonly { readonly index: number; readonly refusal: StickerFilmRefusal }[] =>
  draft.items.flatMap((item, index) => (item.film?.refusals ?? []).map((refusal) => ({ index, refusal })));

const FILM_REFUSAL_KEYS: Readonly<Record<StickerFilmRefusalReason, PlainStickerPacksKey>> = {
  malformed: 'stickerPacks.film.refusal.malformed',
  'unknown-key': 'stickerPacks.film.refusal.unknownKey',
  'unknown-layer': 'stickerPacks.film.refusal.unknownLayer',
  'unknown-shape': 'stickerPacks.film.refusal.unknownShape',
  'unknown-effect': 'stickerPacks.film.refusal.unknownEffect',
  expression: 'stickerPacks.film.refusal.expression',
  'external-asset': 'stickerPacks.film.refusal.externalAsset',
  frame: 'stickerPacks.film.refusal.frame',
  rate: 'stickerPacks.film.refusal.rate',
  'too-long': 'stickerPacks.film.refusal.tooLong',
  'too-heavy': 'stickerPacks.film.refusal.tooHeavy',
  'too-complex': 'stickerPacks.film.refusal.tooComplex',
  'out-of-range': 'stickerPacks.film.refusal.outOfRange',
  marker: 'stickerPacks.film.refusal.marker',
};

export const filmRefusalKey = (refusal: Pick<StickerFilmRefusal, 'reason'>): PlainStickerPacksKey => FILM_REFUSAL_KEYS[refusal.reason];

/** La durée d'un film en secondes, à la cadence que la loi impose. */
export const filmSeconds = (timing: StickerFilmTiming): number => timing.frames / CREATOR_STICKER_FILM_BOUNDS.rate;

const SUBMIT_REFUSAL_KEYS: Readonly<Record<string, PlainStickerPacksKey>> = {
  STICKER_PACK_SLUG_TAKEN: 'stickerPacks.submit.slugTaken',
  STICKER_PACK_TOO_MANY_PENDING: 'stickerPacks.submit.tooMany',
  STICKER_PACK_ASSET_REFUSED: 'stickerPacks.submit.assetRefused',
  STICKER_PACK_TOO_LARGE: 'stickerPacks.submit.tooLarge',
  STICKER_PACK_FILM_REFUSED: 'stickerPacks.submit.filmRefused',
  STICKER_PACK_FILMS_CLOSED: 'stickerPacks.submit.filmsClosed',
  STICKER_PACK_COMBINATIONS_CLOSED: 'stickerPacks.submit.combinationsClosed',
  RATE_LIMITED: 'stickerPacks.submit.rateLimited',
};

/** La phrase d'un refus de la passerelle à l'envoi ; un code qu'on ne connaît pas garde la phrase générale. */
export const submitRefusalKey = (code: string | undefined): PlainStickerPacksKey =>
  (code === undefined ? undefined : SUBMIT_REFUSAL_KEYS[code]) ?? 'stickerPacks.submit.failed';

const PROBLEM_KEYS: Readonly<Record<StickerPackProblemCode, PlainStickerPacksKey>> = {
  invalid: 'stickerPacks.problem.invalid',
  'reserved-slug': 'stickerPacks.problem.reservedSlug',
  'duplicate-key': 'stickerPacks.problem.duplicate',
  'duplicate-asset': 'stickerPacks.problem.duplicate',
  'duplicate-slot': 'stickerPacks.problem.duplicateSlot',
  'zones-required': 'stickerPacks.problem.zonesRequired',
  'zones-forbidden': 'stickerPacks.problem.invalid',
  'zone-outside': 'stickerPacks.problem.zoneOutside',
  'zones-overlap': 'stickerPacks.problem.zonesOverlap',
  'font-range': 'stickerPacks.problem.invalid',
  'default-too-long': 'stickerPacks.problem.defaultTooLong',
  'default-overflows': 'stickerPacks.problem.defaultOverflows',
  'longest-overflows': 'stickerPacks.problem.longestOverflows',
  'film-forbidden': 'stickerPacks.problem.filmForbidden',
  'combination-unknown-sticker': 'stickerPacks.problem.combinationUnknownSticker',
  'combination-fusion-instant': 'stickerPacks.problem.combinationFusionInstant',
  'combination-fusion-is-a-half': 'stickerPacks.problem.combinationFusionIsAHalf',
  'duplicate-combination-key': 'stickerPacks.problem.combinationKeyTaken',
  'combination-pair-taken': 'stickerPacks.problem.combinationPairTaken',
};

/**
 * La clé qui dit un problème. Seul le refus du nombre de stickers porte des paramètres : les bornes de la
 * loi, que `ProblemList` écrit dans la langue de l'interface, pour qu'aucun catalogue ne les recopie.
 */
export type StickerPackProblemKey = PlainStickerPacksKey | 'stickerPacks.problem.count';

export const problemKey = (problem: StickerPackProblem): StickerPackProblemKey => {
  if (problem.code !== 'invalid') return PROBLEM_KEYS[problem.code];
  if (problemCombination(problem) !== null) return 'stickerPacks.problem.combinationIncomplete';
  if (problem.path === 'items') return 'stickerPacks.problem.count';
  if (['name', 'description', 'author', 'slug'].includes(problem.path)) return 'stickerPacks.problem.packField';
  return PROBLEM_KEYS.invalid;
};

/** L'indice du sticker qu'un problème vise (`items.3.zones…` → 3), `null` pour le pack. */
export const problemItem = (problem: StickerPackProblem): number | null => {
  const match = /^items\.(\d+)/.exec(problem.path);
  return match === null ? null : Number(match[1]);
};

/** L'indice de la combinaison qu'un problème vise (`combinations.1.fusion` → 1), `null` pour le reste. */
export function problemCombination(problem: StickerPackProblem): number | null {
  const match = /^combinations\.(\d+)/.exec(problem.path);
  return match === null ? null : Number(match[1]);
}

/** Un rectangle tracé à la souris ou au doigt, ramené dans le carré de 512 et à une taille utile. */
export function boxFromDrag(a: { readonly x: number; readonly y: number }, b: { readonly x: number; readonly y: number }, scale: number): StickerTextBox {
  const C = STICKER_PACK_LIMITS.canvas;
  const min = STICKER_PACK_LIMITS.minZoneEdge;
  const clamp = (v: number) => Math.max(0, Math.min(C, Math.round(v * scale)));
  const x0 = clamp(Math.min(a.x, b.x));
  const y0 = clamp(Math.min(a.y, b.y));
  const width = Math.max(min, clamp(Math.max(a.x, b.x)) - x0);
  const height = Math.max(min, clamp(Math.max(a.y, b.y)) - y0);
  return { x: Math.min(x0, C - width), y: Math.min(y0, C - height), width, height };
}
