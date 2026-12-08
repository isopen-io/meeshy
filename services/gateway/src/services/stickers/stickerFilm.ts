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
 * - le film est jugé UNE fois par la loi du format ouvert (`judgeStickerFilm`),
 *   la même que l'outil de dépôt et que le tournage du catalogue ;
 * - un film admis est RÉÉCRIT sous sa forme gardée (`unnamedStickerFilm`) :
 *   canonique, ses noms vidés, nommé par la clé de son sticker. Ce qui est
 *   gardé ne porte que ce qui a été jugé, et aucun texte que personne n'a relu ;
 * - c'est ce JSON réécrit qui est pesé, puis le paquet réellement écrit
 *   (`packDotLottie`) : une source écrite court ne passe pas sous la borne.
 *
 * ## Juger un film ne retient pas la boucle d'événements
 *
 * Lire, juger et réécrire un film d'un demi-mégaoctet coûte quelques dizaines
 * de millisecondes de calcul, et une proposition en porte jusqu'à cent vingt.
 * La passerelle sert du temps réel pendant ce temps : la porte REND LA MAIN
 * entre chacune de ces trois étapes, et ne juge qu'UN film à la fois, dans
 * l'ordre d'arrivée, toutes propositions confondues. Deux déposants ne
 * doublent donc pas la part de la boucle que les films occupent.
 */
import { judgeStickerFilm, stickerFilmTiming, unnamedStickerFilm, weighStickerFilm, type StickerFilmRefusal } from '@meeshy/shared/utils/sticker-film-format';
import { KeyedMutex } from '../../utils/keyed-mutex';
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

export type StickerFilmGate = (source: Buffer, id: string) => Promise<StickerFilmOutcome>;

export type StickerFilmGateDeps = {
  /** Rend la main à la boucle d'événements ; par défaut, jusqu'à son prochain tour. */
  readonly pause?: () => Promise<void>;
};

const refusedAs = (refusals: readonly StickerFilmRefusal[]): StickerFilmOutcome => ({ ok: false, refusals });

const MALFORMED: StickerFilmOutcome = refusedAs([{ reason: 'malformed', path: '' }]);

const BYTE_ORDER_MARK = Buffer.from([0xef, 0xbb, 0xbf]);

const unmarked = (source: Buffer): Buffer => (source.subarray(0, 3).equals(BYTE_ORDER_MARK) ? source.subarray(3) : source);

const parsed = (source: Buffer): { readonly value: unknown } | null => {
  try {
    return { value: JSON.parse(unmarked(source).toString('utf8')) as unknown };
  } catch {
    return null;
  }
};

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const QUEUE = 'films';

/** Une porte, et sa file : tous les films qui la passent se suivent. */
export function stickerFilmGate(deps: StickerFilmGateDeps = {}): StickerFilmGate {
  const pause = deps.pause ?? nextTurn;
  const queue = new KeyedMutex();

  const judged = async (source: Buffer, id: string): Promise<StickerFilmOutcome> => {
    const read = parsed(source);
    if (read === null) return MALFORMED;
    await pause();
    const refusals = judgeStickerFilm(read.value, { packedBytes: 0, jsonBytes: 0 });
    if (refusals.length > 0) return refusedAs(refusals);
    const timing = stickerFilmTiming(read.value);
    if (timing === null) return MALFORMED;
    await pause();
    const json = JSON.stringify(unnamedStickerFilm(read.value, id));
    const kept = weighStickerFilm({ packedBytes: 0, jsonBytes: Buffer.byteLength(json, 'utf8') });
    if (kept.length > 0) return refusedAs(kept);
    await pause();
    const bytes = await packDotLottie({ id, json });
    const packed = weighStickerFilm({ packedBytes: bytes.length, jsonBytes: 0 });
    return packed.length > 0 ? refusedAs(packed) : { ok: true, film: { bytes, ...timing } };
  };

  return async (source, id) => {
    const tooHeavy = weighStickerFilm({ packedBytes: 0, jsonBytes: source.length });
    return tooHeavy.length > 0 ? refusedAs(tooHeavy) : queue.runExclusive(QUEUE, () => judged(source, id));
  };
}

/** La porte de la passerelle : juge puis empaquette le film d'un sticker. `id` le nomme dans son paquet : la clé du sticker. */
export const normalizeStickerFilm: StickerFilmGate = stickerFilmGate();
