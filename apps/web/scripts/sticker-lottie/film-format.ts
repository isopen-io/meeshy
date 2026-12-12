/**
 * LE FORMAT D'UN FILM DU CATALOGUE (#22930) — un film n'est écrit que s'il
 * tient dans le vocabulaire du format ouvert
 * (`@meeshy/shared/utils/sticker-film-format`), celui qu'un créateur doit
 * respecter. Le tournage et le témoin du catalogue le jugent par cette même
 * fonction : un film qui porte une coordonnée vide, une clé inconnue ou une
 * ressource n'atteint jamais iOS.
 *
 * Les bornes du catalogue ne diffèrent de celles d'un créateur que par le
 * cadre (les dessins d'avant le cadre de 240, et ceux qu'on a agrandis pour
 * que rien ne soit coupé), par le poids, que Meeshy s'accorde plus large, et
 * par les NOMS de groupe : le tracé d'un champ d'Instant s'y nomme `t:<i>`
 * pour que le client le réécrive avec la valeur du moment (#22816).
 */
import { strFromU8, unzipSync } from 'fflate';

import {
  CREATOR_STICKER_FILM_BOUNDS,
  judgeStickerFilm,
  type StickerFilmBounds,
  type StickerFilmRefusal,
} from '@meeshy/shared/utils/sticker-film-format';

export const CATALOGUE_FILM_BOUNDS: StickerFilmBounds = {
  ...CREATOR_STICKER_FILM_BOUNDS,
  minSide: 200,
  maxSide: 300,
  maxPackedBytes: 96 * 1024,
  maxJsonBytes: 1024 * 1024,
  groupNames: true,
};

/** Un `.lottie` ouvert : son film lu, et le poids de son JSON. */
export type OpenedFilm = { readonly animation: unknown; readonly jsonBytes: number };

/**
 * Ouvre un `.lottie` écrit par l'exporteur : deux entrées, le manifeste et le
 * film. `undefined` quand le paquet n'a pas cette forme. Le témoin du
 * catalogue ouvre chaque film UNE fois et le relit pour toutes ses questions.
 */
export function openPackedFilm(bytes: Uint8Array): OpenedFilm | undefined {
  const entries = unzipSync(bytes);
  const names = Object.keys(entries);
  const animation = names.find((name) => name.startsWith('animations/') && name.endsWith('.json'));
  const json = animation === undefined ? undefined : entries[animation];
  if (names.length !== 2 || entries['manifest.json'] === undefined || json === undefined) return undefined;
  return { animation: JSON.parse(strFromU8(json)), jsonBytes: json.length };
}

/** Juge un film déjà ouvert, avec le poids de son paquet. */
export function judgeOpenedFilm(
  film: OpenedFilm | undefined,
  packedBytes: number,
  bounds: StickerFilmBounds = CATALOGUE_FILM_BOUNDS,
): readonly StickerFilmRefusal[] {
  if (film === undefined) return [{ reason: 'malformed', path: '' }];
  return judgeStickerFilm(film.animation, { packedBytes, jsonBytes: film.jsonBytes }, bounds);
}

/** Juge un `.lottie` écrit par l'exporteur : son paquet, puis son film. */
export function judgePackedFilm(bytes: Uint8Array, bounds: StickerFilmBounds = CATALOGUE_FILM_BOUNDS): readonly StickerFilmRefusal[] {
  return judgeOpenedFilm(openPackedFilm(bytes), bytes.length, bounds);
}

export const refusalCause = (refusal: StickerFilmRefusal): string => `format ${refusal.reason} ${refusal.path}`.trim().slice(0, 90);
