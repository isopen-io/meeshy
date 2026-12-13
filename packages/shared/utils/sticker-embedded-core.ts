/**
 * LE NOYAU DE STICKERS EMBARQUÉ (#23101) — la liste UNIQUE des stickers du
 * catalogue qu'une application porte dans son paquet, pour que l'onglet
 * Stickers et « Pour toi » servent dès le premier lancement, hors réseau. Le
 * reste du catalogue se télécharge à la vue et se garde en cache (#23102 web,
 * #23103 iOS, #22811 Android).
 *
 * La liste NOMME des stickers ; chaque plateforme embarque la forme qu'elle sait
 * dessiner : l'IMAGE (`svg`) au web, le FILM (`.lottie`) sur iOS. Le budget se
 * compte donc PAR FORME, index et documents de langue compris, et un sticker
 * n'entre que s'il tient dans les deux.
 *
 * Les Mee n'y entrent pas : les clients les dessinent déjà sans fichier du
 * catalogue. Seuls les packs validés (`stage: 'stable'`) y entrent.
 *
 * Générée par `apps/web/scripts/catalogue-embedded-core.ts`, publiée dans
 * `public/stickers/catalogue/embedded-core.json`.
 */
import {
  STICKER_CATALOGUE_PACKS,
  STICKER_CATALOGUE_ROOT,
  STICKER_MOODS,
  stickerCatalogueAssetPath,
  type StickerCatalogueEntry,
  type StickerCatalogueLanguage,
  type StickerMood,
} from '../types/sticker-catalogue.js';

export const STICKER_EMBEDDED_CORE_BUDGET_BYTES = 3 * 1024 * 1024;
export const STICKER_EMBEDDED_CORE_FILE = 'embedded-core.json';
export const STICKER_EMBEDDED_CORE_VERSION = 1;

export type StickerEmbeddedCoreBytes = { readonly svg: number; readonly film: number };

export type StickerEmbeddedCoreCandidate = {
  readonly id: string;
  readonly mood: StickerMood;
  readonly pack: string;
  readonly bytes: StickerEmbeddedCoreBytes;
};

export type StickerEmbeddedCoreSelection = {
  readonly ids: readonly string[];
  readonly bytes: StickerEmbeddedCoreBytes;
};

export type StickerEmbeddedCoreAssets = { readonly svg: readonly string[]; readonly film: readonly string[] };

const stageOf = (slug: string): string | undefined => STICKER_CATALOGUE_PACKS.find((pack) => pack.slug === slug)?.stage;

export const isStickerEmbeddedCoreEligible = (entry: Pick<StickerCatalogueEntry, 'f' | 'r'>): boolean =>
  entry.r === 'svg' && stageOf(entry.f) === 'stable';

const drawnInOfId = (id: string): readonly StickerCatalogueLanguage[] | null => {
  const pack = STICKER_CATALOGUE_PACKS.find((candidate) => candidate.dir === id.split('.')[0]);
  return pack !== undefined && 'drawnIn' in pack ? pack.drawnIn : null;
};

const relative = (path: string): string => path.slice(STICKER_CATALOGUE_ROOT.length + 1);

const filmOf = (svgPath: string): string => `films/${svgPath.slice('svg/'.length, -'.svg'.length)}.lottie`;

/** Les fichiers qu'un sticker embarque, relatifs au catalogue : toutes ses langues s'il est écrit. */
export function stickerEmbeddedCoreAssets(entry: Pick<StickerCatalogueEntry, 'id' | 'r'>): StickerEmbeddedCoreAssets {
  const languages = drawnInOfId(entry.id) ?? [undefined];
  const svg = languages.flatMap((language) => {
    const path = stickerCatalogueAssetPath(entry, language === undefined ? [] : [language]);
    return path === null ? [] : [relative(path)];
  });
  return { svg, film: svg.map(filmOf) };
}

const interleaveByPack = (candidates: readonly StickerEmbeddedCoreCandidate[]): readonly StickerEmbeddedCoreCandidate[] => {
  const packs = [...new Set(candidates.map((candidate) => candidate.pack))];
  const columns = packs.map((pack) => candidates.filter((candidate) => candidate.pack === pack));
  const depth = Math.max(0, ...columns.map((column) => column.length));
  return Array.from({ length: depth }, (_, row) => columns.flatMap((column) => (row < column.length ? [column[row]!] : []))).flat();
};

const added = (a: StickerEmbeddedCoreBytes, b: StickerEmbeddedCoreBytes): StickerEmbeddedCoreBytes => ({ svg: a.svg + b.svg, film: a.film + b.film });

const fits = (bytes: StickerEmbeddedCoreBytes, budget: number): boolean => bytes.svg <= budget && bytes.film <= budget;

type Pick1 = { readonly selection: StickerEmbeddedCoreSelection; readonly rest: readonly StickerEmbeddedCoreCandidate[] };

const pickFirstFitting = (queue: readonly StickerEmbeddedCoreCandidate[], selection: StickerEmbeddedCoreSelection, budget: number): Pick1 => {
  const at = queue.findIndex((candidate) => fits(added(selection.bytes, candidate.bytes), budget));
  if (at === -1) return { selection, rest: [] };
  const chosen = queue[at]!;
  return { selection: { ids: [...selection.ids, chosen.id], bytes: added(selection.bytes, chosen.bytes) }, rest: queue.slice(at + 1) };
};

const rounds = (
  queues: readonly (readonly StickerEmbeddedCoreCandidate[])[],
  selection: StickerEmbeddedCoreSelection,
  budget: number,
): StickerEmbeddedCoreSelection => {
  if (queues.every((queue) => queue.length === 0)) return selection;
  const round = queues.reduce<{ readonly selection: StickerEmbeddedCoreSelection; readonly queues: readonly (readonly StickerEmbeddedCoreCandidate[])[] }>(
    (state, queue) => {
      const picked = pickFirstFitting(queue, state.selection, budget);
      return { selection: picked.selection, queues: [...state.queues, picked.rest] };
    },
    { selection, queues: [] },
  );
  return rounds(round.queues, round.selection, budget);
};

/**
 * La sélection : une humeur après l'autre (l'ordre de `STICKER_MOODS`), les
 * packs alternés au sein d'une humeur, l'ordre du catalogue ensuite. Un sticker
 * qui ne tient plus dans le budget d'une forme est écarté ; les plus légers
 * continuent d'entrer jusqu'à ce que plus rien ne tienne.
 */
export function selectStickerEmbeddedCore(input: {
  readonly candidates: readonly StickerEmbeddedCoreCandidate[];
  readonly fixed: StickerEmbeddedCoreBytes;
  readonly budget: number;
}): StickerEmbeddedCoreSelection {
  const queues = STICKER_MOODS.map((mood) => interleaveByPack(input.candidates.filter((candidate) => candidate.mood === mood)));
  const start: StickerEmbeddedCoreSelection = { ids: [], bytes: input.fixed };
  return rounds(queues, start, input.budget);
}
