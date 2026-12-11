/**
 * LA PORTE D'ENTRÉE DU FILM D'UN STICKER (#22860, #23143).
 *
 * Un créateur joint à sa proposition le JSON du film de chaque sticker animé,
 * et un pack publié porte des `.lottie` (décision #23141, § 3). La passerelle ne
 * se fie à rien de ce que l'outil d'un tiers a vérifié : ce module est la seule
 * porte par laquelle un film entre dans un pack, comme `stickerImage.ts` l'est
 * pour une image. Elle a deux profils, ceux de la loi du format :
 *
 * - le CRÉATEUR (`normalizeStickerFilm`) : la toile de 240 et le repère
 *   « boucle », ceux du dépôt tant que l'outil de dépôt n'écrit pas la toile
 *   de 512 ;
 * - la PUBLICATION (`normalizePublishedStickerFilm`) : la toile de 512, 96 Ko et
 *   le repère `loop`, la même pour Meeshy et pour un tiers. C'est celle du
 *   portail des actifs (`stickerAssetGate.ts`).
 *
 * À l'un comme à l'autre :
 *
 * - le poids est jugé AVANT toute lecture : un film trop lourd n'est pas lu ;
 * - le JSON est lu sans jamais lever (une entrée abyssale est un refus) ;
 * - le film est jugé UNE fois par la loi du format ouvert (`judgeStickerFilm`),
 *   la même que l'outil de dépôt et que le tournage du catalogue ;
 * - un film admis est RÉÉCRIT sous sa forme gardée (`unnamedStickerFilm`) :
 *   canonique, nommé par l'identifiant que l'appelant donne, ses noms vidés
 *   sauf ceux des six réglages de l'ombre, réécrits au nom de leur rang que
 *   lottie-ios et lottie-android cherchent (#23238). Ce qui est gardé ne porte
 *   que ce qui a été jugé, et aucun texte que personne n'a relu. L'ordre des
 *   clés reste celui de la source : lottie-android lit le `ty` d'une forme
 *   avant ses autres clés ;
 * - c'est ce JSON réécrit qui est pesé, puis le paquet réellement écrit
 *   (`packDotLottie`) : une source écrite court ne passe pas sous la borne.
 *
 * ## Juger un film ne retient pas la boucle d'événements
 *
 * Lire, juger et réécrire un film d'un demi-mégaoctet coûte quelques dizaines
 * de millisecondes de calcul, et une proposition en porte jusqu'à mille. La
 * passerelle sert du temps réel pendant ce temps : la porte REND LA MAIN
 * entre chacune de ces trois étapes, et ne juge qu'UN film à la fois, dans
 * l'ordre d'arrivée, toutes propositions et tous profils confondus. Deux
 * déposants ne doublent donc pas la part de la boucle que les films occupent.
 */
import {
  CREATOR_STICKER_FILM_BOUNDS,
  PUBLICATION_STICKER_FILM_BOUNDS,
  judgeStickerFilm,
  stickerFilmTiming,
  unnamedStickerFilm,
  weighStickerFilm,
  type StickerFilmBounds,
  type StickerFilmRefusal,
} from '@meeshy/shared/utils/sticker-film-format';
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

type Profile = { readonly bounds: StickerFilmBounds; readonly pause: () => Promise<void>; readonly queue: KeyedMutex };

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

/** Une porte au profil donné : elle juge, réécrit, puis empaquette, en rendant la main entre chaque étape. */
function profiledGate({ bounds, pause, queue }: Profile): StickerFilmGate {
  const judged = async (source: Buffer, id: string): Promise<StickerFilmOutcome> => {
    const read = parsed(source);
    if (read === null) return MALFORMED;
    await pause();
    const refusals = judgeStickerFilm(read.value, { packedBytes: 0, jsonBytes: 0 }, bounds);
    if (refusals.length > 0) return refusedAs(refusals);
    const timing = stickerFilmTiming(read.value, bounds);
    if (timing === null) return MALFORMED;
    await pause();
    const json = JSON.stringify(unnamedStickerFilm(read.value, id));
    const kept = weighStickerFilm({ packedBytes: 0, jsonBytes: Buffer.byteLength(json, 'utf8') }, bounds);
    if (kept.length > 0) return refusedAs(kept);
    await pause();
    const bytes = await packDotLottie({ id, json });
    const packed = weighStickerFilm({ packedBytes: bytes.length, jsonBytes: 0 }, bounds);
    return packed.length > 0 ? refusedAs(packed) : { ok: true, film: { bytes, ...timing } };
  };

  return async (source, id) => {
    const tooHeavy = weighStickerFilm({ packedBytes: 0, jsonBytes: source.length }, bounds);
    return tooHeavy.length > 0 ? refusedAs(tooHeavy) : queue.runExclusive(QUEUE, () => judged(source, id));
  };
}

/** Une porte au profil du créateur, et sa file : tous les films qui la passent se suivent. */
export function stickerFilmGate(deps: StickerFilmGateDeps = {}): StickerFilmGate {
  return profiledGate({ bounds: CREATOR_STICKER_FILM_BOUNDS, pause: deps.pause ?? nextTurn, queue: new KeyedMutex() });
}

/** La file de la passerelle : les films du dépôt et ceux de la publication se suivent dans la même. */
const FILMS = new KeyedMutex();

/** La porte de la passerelle : juge puis empaquette le film d'un sticker. `id` le nomme dans son paquet : la clé du sticker. */
export const normalizeStickerFilm: StickerFilmGate = profiledGate({ bounds: CREATOR_STICKER_FILM_BOUNDS, pause: nextTurn, queue: FILMS });

/** La porte d'un film PUBLIÉ dans un pack (#23143) : la toile de 512 et 96 Ko, pour Meeshy comme pour un tiers. */
export const normalizePublishedStickerFilm: StickerFilmGate = profiledGate({ bounds: PUBLICATION_STICKER_FILM_BOUNDS, pause: nextTurn, queue: FILMS });
