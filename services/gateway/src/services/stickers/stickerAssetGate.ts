/**
 * LE PORTAIL DES ACTIFS DE STICKER (#23143, #22860) : la seule porte par laquelle un actif entre dans un
 * pack, de Meeshy comme d'un tiers (décision #23141, § 3). Un pack ne garde que deux formats, un film
 * `.lottie` et une image WebP ; le portail rend l'un ou l'autre, avec l'empreinte de ses octets, ou un
 * refus motivé.
 *
 * - Les octets disent ce qu'ils sont, jamais l'extension ni ce que déclare la requête : une archive zip est
 *   un `.lottie`, un objet JSON est un film nu, une image reconnue (`stickerImageKind`) devient un WebP.
 *   L'appelant peut RESTREINDRE le format qu'il attend ; un actif d'un autre format est refusé sans être
 *   ouvert.
 * - Un `.lottie` est lu par `readDotLottie`, qui n'en garde que le film ; le film est jugé au profil de
 *   PUBLICATION (la toile de 512, 96 Ko), puis réempaqueté sous une forme CANONIQUE : ses noms vidés, sauf
 *   ceux des six réglages de l'ombre, réécrits au nom de leur rang (lottie-ios et lottie-android les
 *   cherchent par ce nom, #23238), le même identifiant pour tous, des dates fixes. Le même film donne donc
 *   les mêmes octets, quel que soit l'emballage dans lequel il est arrivé, et la même adresse dans le
 *   magasin.
 * - Une image est réencodée par `convertToStickerWebp`, puis sa sortie repasse au juge du format WebP
 *   (`judgeStickerWebp`) : le portail ne garde rien que ce juge n'admette.
 */
import { createHash } from 'node:crypto';
import { STICKER_LIMITS } from '@meeshy/shared/types/sticker-definition';
import type { StickerAssetFormat } from '@meeshy/shared/types/sticker-pack-revision';
import type { StickerFilmRefusalReason } from '@meeshy/shared/utils/sticker-film-format';
import { judgeStickerWebp, type StickerWebpRefusalReason } from '@meeshy/shared/utils/sticker-webp-format';
import { readDotLottie, type DotLottieReading, type DotLottieRefusalReason } from './dotLottie';
import { normalizePublishedStickerFilm, type StickerFilmGate } from './stickerFilm';
import { convertToStickerWebp, stickerImageKind, type StickerWebpConversion, type StickerWebpConversionRefusalReason } from './stickerImage';

/** Le nom de tout film admis, dans son paquet et dans son JSON : deux films identiques ne diffèrent pas par lui. */
export const STICKER_ASSET_FILM_ID = 'sticker';

export type StickerAssetRefusalReason =
  | 'too-heavy'
  | 'unknown-format'
  | 'unexpected-format'
  | DotLottieRefusalReason
  | StickerFilmRefusalReason
  | StickerWebpRefusalReason
  | StickerWebpConversionRefusalReason;

export type StickerAssetRefusal = {
  readonly reason: StickerAssetRefusalReason;
  /** Où : l'entrée de l'archive, ou le chemin dans le film ; vide pour l'actif entier. */
  readonly path: string;
  readonly found?: number | string;
  readonly limit?: number;
};

export type AdmittedStickerAsset = {
  readonly format: StickerAssetFormat;
  readonly bytes: Buffer;
  /** L'empreinte SHA-256 des octets gardés, en hexadécimal : l'adresse de l'actif dans le magasin. */
  readonly sha256: string;
};

export type StickerAssetOutcome =
  | { readonly ok: true; readonly asset: AdmittedStickerAsset }
  | { readonly ok: false; readonly format: StickerAssetFormat | null; readonly refusals: readonly StickerAssetRefusal[] };

export type StickerAssetHint = {
  /** Le seul format que l'appelant attend : un actif d'un autre format est refusé sans être ouvert. */
  readonly format?: StickerAssetFormat;
};

export type StickerImageDoor = (source: Buffer) => Promise<StickerWebpConversion>;

export type StickerAssetGateDeps = {
  readonly film?: StickerFilmGate;
  readonly image?: StickerImageDoor;
};

export type StickerAssetGate = (bytes: Buffer, hint?: StickerAssetHint) => Promise<StickerAssetOutcome>;

type Source = { readonly format: StickerAssetFormat; readonly shape: 'archive' | 'film' | 'image' };

const ARCHIVE_SIGNATURES: readonly Buffer[] = [Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from([0x50, 0x4b, 0x05, 0x06])];
const BYTE_ORDER_MARK = Buffer.from([0xef, 0xbb, 0xbf]);
const JSON_BLANKS: ReadonlySet<number> = new Set([0x20, 0x09, 0x0a, 0x0d]);
/** Un film nu ouvre son objet dans ses premiers octets : le portail ne parcourt pas plus loin des blancs. */
const SNIFFED_FILM_BYTES = 1024;
const OPENING_BRACE = 0x7b;

const opensAnObject = (bytes: Buffer): boolean => {
  const text = bytes.subarray(0, BYTE_ORDER_MARK.length).equals(BYTE_ORDER_MARK) ? bytes.subarray(BYTE_ORDER_MARK.length) : bytes;
  return text.subarray(0, SNIFFED_FILM_BYTES).find((byte) => !JSON_BLANKS.has(byte)) === OPENING_BRACE;
};

function sourceOf(bytes: Buffer): Source | null {
  const head = bytes.subarray(0, 4);
  if (ARCHIVE_SIGNATURES.some((signature) => head.equals(signature))) return { format: 'lottie', shape: 'archive' };
  if (opensAnObject(bytes)) return { format: 'lottie', shape: 'film' };
  return stickerImageKind(bytes) === null ? null : { format: 'webp', shape: 'image' };
}

const refused = (format: StickerAssetFormat | null, refusals: readonly StickerAssetRefusal[]): StickerAssetOutcome => ({ ok: false, format, refusals });

const admitted = (format: StickerAssetFormat, bytes: Buffer): StickerAssetOutcome => ({
  ok: true,
  asset: { format, bytes, sha256: createHash('sha256').update(bytes).digest('hex') },
});

const onTheWhole = <R extends { readonly reason: StickerAssetRefusalReason }>(refusals: readonly R[]): readonly StickerAssetRefusal[] =>
  refusals.map((refusal) => ({ path: '', ...refusal }));

async function admittedFilm(door: StickerFilmGate, reading: DotLottieReading): Promise<StickerAssetOutcome> {
  if (reading.ok === false) return refused('lottie', [reading.refusal]);
  const outcome = await door(reading.film, STICKER_ASSET_FILM_ID);
  return outcome.ok === true ? admitted('lottie', outcome.film.bytes) : refused('lottie', outcome.refusals);
}

async function admittedImage(door: StickerImageDoor, bytes: Buffer): Promise<StickerAssetOutcome> {
  const converted = await door(bytes);
  if (converted.ok === false) return refused('webp', onTheWhole(converted.refusals));
  const verdict = judgeStickerWebp(converted.bytes);
  return verdict.ok === true ? admitted('webp', converted.bytes) : refused('webp', onTheWhole(verdict.refusals));
}

/** Un portail dont les portes du film et de l'image se remplacent : les témoins y glissent la leur. */
export function stickerAssetGate(deps: StickerAssetGateDeps = {}): StickerAssetGate {
  const film = deps.film ?? normalizePublishedStickerFilm;
  const image = deps.image ?? convertToStickerWebp;
  return async (bytes, hint = {}) => {
    const ceiling = STICKER_LIMITS.maxSourceBytes;
    if (bytes.length > ceiling) return refused(null, [{ reason: 'too-heavy', path: '', found: bytes.length, limit: ceiling }]);
    const source = sourceOf(bytes);
    if (source === null) return refused(null, [{ reason: 'unknown-format', path: '' }]);
    if (hint.format !== undefined && hint.format !== source.format) {
      return refused(source.format, [{ reason: 'unexpected-format', path: '', found: source.format }]);
    }
    if (source.shape === 'image') return admittedImage(image, bytes);
    return admittedFilm(film, source.shape === 'archive' ? await readDotLottie(bytes) : { ok: true, film: bytes });
  };
}

/**
 * L'actif d'un pack, admis sous l'un des deux formats d'un pack avec l'empreinte de ses octets, ou refusé
 * avec ses raisons. Lève `StickerImageConverterUnavailableError` quand `heif-convert` manque à la machine.
 */
export const admitStickerAsset: StickerAssetGate = stickerAssetGate();
