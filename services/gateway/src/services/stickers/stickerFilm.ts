/**
 * LA PORTE D'ENTRÉE DU FILM D'UN STICKER DÉPOSÉ (#22860).
 *
 * Un créateur joint à sa proposition le JSON du film de chaque sticker animé.
 * La passerelle ne se fie à rien de ce que son outil a vérifié : ce module est
 * la seule porte par laquelle un film entre dans un pack, comme
 * `stickerImage.ts` l'est pour une image.
 *
 * - le poids est jugé AVANT toute lecture : un film trop lourd n'est pas lu ;
 * - le JSON est lu sans jamais lever (une entrée abyssale est un refus) ;
 * - le film est jugé par la loi du format ouvert (`judgeStickerFilm`), la même
 *   que l'outil de dépôt et que le tournage du catalogue ;
 * - un film admis est RÉÉCRIT sous sa forme canonique, puis empaqueté par la
 *   passerelle elle-même (`packDotLottie`) : ce qui est gardé ne porte que ce
 *   qui a été jugé ;
 * - le poids du paquet est jugé sur le paquet réellement écrit.
 */
import { judgeStickerFilm, stickerFilmTiming, type StickerFilmRefusal } from '@meeshy/shared/utils/sticker-film-format';
import { packDotLottie } from './dotLottie';

export type NormalizedStickerFilm = {
  /** Le `.lottie` gardé, écrit par la passerelle. */
  readonly bytes: Buffer;
  readonly frames: number;
  /** L'image où la boucle commence : 0, ou la fin de l'entrée d'une fusion. */
  readonly loopFrom: number;
};

export type StickerFilmOutcome =
  | { readonly ok: true; readonly film: NormalizedStickerFilm }
  | { readonly ok: false; readonly refusals: readonly StickerFilmRefusal[] };

const refusedAs = (refusals: readonly StickerFilmRefusal[]): StickerFilmOutcome => ({ ok: false, refusals });

const MALFORMED: StickerFilmOutcome = refusedAs([{ reason: 'malformed', path: '' }]);

const parsed = (source: Buffer): { readonly value: unknown } | null => {
  try {
    return { value: JSON.parse(source.toString('utf8')) as unknown };
  } catch {
    return null;
  }
};

/** Juge puis empaquette le film d'un sticker. `id` le nomme dans son paquet : `<pack>.<clé>`. */
export async function normalizeStickerFilm(source: Buffer, id: string): Promise<StickerFilmOutcome> {
  const tooHeavy = judgeStickerFilm(null, { packedBytes: 0, jsonBytes: source.length });
  if (tooHeavy.some((refusal) => refusal.reason === 'too-heavy')) return refusedAs(tooHeavy);
  const read = parsed(source);
  if (read === null) return MALFORMED;
  const refusals = judgeStickerFilm(read.value, { packedBytes: 0, jsonBytes: source.length });
  if (refusals.length > 0) return refusedAs(refusals);
  const timing = stickerFilmTiming(read.value);
  if (timing === null) return MALFORMED;
  const bytes = await packDotLottie({ id, animation: read.value });
  const weighed = judgeStickerFilm(read.value, { packedBytes: bytes.length, jsonBytes: source.length });
  return weighed.length > 0 ? refusedAs(weighed) : { ok: true, film: { bytes, ...timing } };
}
