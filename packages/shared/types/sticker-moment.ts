/**
 * LES FACES DU MOMENT (#23125) — ce qu'un sticker du catalogue déclare sous sa
 * clé `q` : le moment où il est JUSTE. « Mardi » est juste le mardi, « Le
 * matin » le matin, « Joyeux Noël » le 25 décembre. Une face porte EXACTEMENT
 * une dimension ; ses valeurs sont celles de l'atelier qui l'a dessinée, en
 * français comme les humeurs (`m`) et les données d'Instant (`d`).
 *
 * L'ordre de `STICKER_MOMENT_DIMENSIONS` est celui dans lequel le moment les
 * propose : la fête d'abord (un jour par an), puis ce par quoi on nomme le
 * moment en parlant (le jour, le moment de la journée), l'heure pile, et les
 * cadres larges (le mois, la saison). La météo ferme la marche : elle n'entre
 * que si l'appareil la connaît.
 */

export const STICKER_MOMENT_DIMENSIONS = ['fete', 'jour', 'moment', 'heure', 'mois', 'saison', 'meteo'] as const;
export type StickerMomentDimension = (typeof STICKER_MOMENT_DIMENSIONS)[number];

/** Les moments de la journée, de l'aube à la nuit. */
export const STICKER_MOMENTS_OF_DAY = ['aube', 'matin', 'midi', 'apres-midi', 'soir', 'nuit'] as const;
export type StickerMomentOfDay = (typeof STICKER_MOMENTS_OF_DAY)[number];

export const STICKER_SEASONS = ['printemps', 'ete', 'automne', 'hiver'] as const;
export type StickerSeason = (typeof STICKER_SEASONS)[number];

export const STICKER_WEATHERS = [
  'soleil',
  'eclaircies',
  'nuages',
  'pluie',
  'deluge',
  'orage',
  'neige',
  'grele',
  'brouillard',
  'vent',
  'canicule',
  'gel',
] as const;
export type StickerWeather = (typeof STICKER_WEATHERS)[number];

/**
 * `jour` : 1 = lundi … 7 = dimanche (ISO 8601). `heure` : l'heure pile, 0 à 23.
 * `mois` : 1 à 12. `fete` : « MM-JJ ».
 */
export type StickerMomentFace =
  | { readonly fete: string }
  | { readonly jour: number }
  | { readonly moment: StickerMomentOfDay }
  | { readonly heure: number }
  | { readonly mois: number }
  | { readonly saison: StickerSeason }
  | { readonly meteo: StickerWeather };

const FEAST_PATTERN = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const isWhole = (value: unknown, min: number, max: number): boolean =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

const isAmong = (values: readonly string[], value: unknown): boolean =>
  typeof value === 'string' && values.includes(value);

const VALID: Readonly<Record<StickerMomentDimension, (value: unknown) => boolean>> = {
  fete: (value) => typeof value === 'string' && FEAST_PATTERN.test(value),
  jour: (value) => isWhole(value, 1, 7),
  moment: (value) => isAmong(STICKER_MOMENTS_OF_DAY, value),
  heure: (value) => isWhole(value, 0, 23),
  mois: (value) => isWhole(value, 1, 12),
  saison: (value) => isAmong(STICKER_SEASONS, value),
  meteo: (value) => isAmong(STICKER_WEATHERS, value),
};

const isDimension = (key: string): key is StickerMomentDimension =>
  (STICKER_MOMENT_DIMENSIONS as readonly string[]).includes(key);

/**
 * La dimension d'une face VALIDE ; `null` pour tout le reste. Une face lue
 * d'un catalogue plus récent, ou abîmée, n'est pas une face : le sticker reste
 * dans le catalogue, sans moment.
 */
export function stickerMomentDimensionOf(value: unknown): StickerMomentDimension | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  const [key, inner] = entries[0] ?? [];
  if (entries.length !== 1 || key === undefined || !isDimension(key)) return null;
  return VALID[key](inner) ? key : null;
}

export const isStickerMomentFace = (value: unknown): value is StickerMomentFace => stickerMomentDimensionOf(value) !== null;
