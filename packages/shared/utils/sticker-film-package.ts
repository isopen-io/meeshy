/**
 * LE PAQUET `.lottie` D'UN FILM DE STICKER (#23144, #23143) : le SEUL écrivain du dépôt. La passerelle
 * l'appelle pour chaque film qu'elle garde (`services/gateway/src/services/stickers/dotLottie.ts`), et
 * la conversion des films de Meeshy à la toile 512 l'appelle pour chaque actif qu'elle range
 * (`apps/web/scripts/sticker-rescale/`).
 *
 * Le format est dotLottie : un zip qui porte `manifest.json` puis `animations/<id>.json`, que lottie-ios
 * ouvre par `DotLottieFile` et lottie-android par son lecteur de zip.
 *
 * ## Un seul écrivain, parce que l'adresse d'un actif est l'empreinte de ses octets
 *
 * Un actif publié s'adresse `/api/v1/pack-assets/<sha16>.lottie` (décision #23141, § 3). Deux écrivains
 * qui rangent le même film sous deux formes le rangent sous deux adresses : un actif de Meeshy repassé
 * par le portail des actifs changerait d'adresse, et un pack Meeshy garderait une forme qu'un tiers
 * n'obtient pas. Le film gardé (`unnamedStickerFilm`, la loi du format) et son paquet (`packStickerFilm`)
 * sont donc écrits ici, une fois, pour les deux.
 *
 * ## Les mêmes octets sous Node, sous Bun, sur toute machine
 *
 * La compression est celle de fflate, écrite en JavaScript : le même film donne les mêmes octets partout.
 * Celle de `node:zlib` ne le garantit pas : mesuré le 2026-12-11 sur les 400 premiers films du magasin
 * des packs, Node 22 et Bun 1.3.14 compressent le même JSON en d'autres octets au même niveau. La
 * version de fflate est épinglée exactement : en changer change les octets de chaque actif, et le
 * témoin du paquet figé le dit.
 *
 * Elle s'exécute sur le fil qui l'appelle : 1,5 ms en moyenne par film du magasin, 40 ms au plus pour
 * un film d'un mégaoctet déplié, le plafond du profil de publication. La porte de la passerelle rend la
 * main avant de l'appeler.
 *
 * ## La date ne dépend pas du fuseau du poste
 *
 * Un zip écrit une date LOCALE, et fflate la lit par les accesseurs locaux de `Date`. La date de chaque
 * entrée est minuit LOCAL du 1er janvier 1980, la plus petite qu'un zip sache écrire, construite à
 * chaque paquet : la même partout.
 */
import { strToU8, zipSync } from 'fflate';
import { unnamedStickerFilm } from './sticker-film-format.js';

/** Le nom de tout film publié, dans son paquet et dans son JSON : un actif est partagé par les items qui le citent, il ne nomme personne. */
export const STICKER_ASSET_FILM_ID = 'sticker';

/** Ce que le manifeste dit de l'écrivain. */
export const STICKER_FILM_PACKAGE_GENERATOR = 'meeshy/sticker-film';

/** Un identifiant de film nomme un fichier du paquet : ni dossier, ni remontée, ni majuscule. */
const FILM_ID = /^[a-z0-9][a-z0-9.-]{0,95}$/;

const ZIP_LEVEL = 9;

/** Minuit local du 1er janvier 1980, à l'heure du poste qui écrit. */
const epoch = (): Date => new Date(1980, 0, 1, 0, 0, 0, 0);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Le paquet `.lottie` d'un film déjà écrit : le manifeste puis le film, sous `animations/<id>.json`.
 * Lève quand `id` ne peut pas nommer un fichier du paquet.
 */
export function packStickerFilm(o: { readonly id: string; readonly json: string }): Uint8Array {
  if (!FILM_ID.test(o.id)) throw new Error(`identifiant de film irrecevable : ${JSON.stringify(o.id.slice(0, 40))}`);
  const manifest = { version: '1', generator: STICKER_FILM_PACKAGE_GENERATOR, animations: [{ id: o.id }] };
  const mtime = epoch();
  return zipSync(
    {
      'manifest.json': [strToU8(JSON.stringify(manifest)), { mtime }],
      [`animations/${o.id}.json`]: [strToU8(o.json), { mtime }],
    },
    { level: ZIP_LEVEL }
  );
}

/** Le JSON qu'un paquet garde d'un film admis : sa forme gardée, nommée par `id`, écrite sans espace. */
export function keptStickerFilmJson(film: unknown, id: string): string {
  return JSON.stringify(unnamedStickerFilm(film, id));
}

/**
 * L'actif d'un film PUBLIÉ dans un pack, de Meeshy comme d'un tiers : sa forme gardée, nommée
 * `sticker`, dans son paquet. Le portail des actifs écrit ces octets-là pour tout film qu'il admet ; un
 * actif ainsi écrit, repassé par lui, redonne ses octets. Ne juge rien : un film n'est publié qu'admis
 * par `judgeStickerFilm`.
 */
export function packPublishedStickerFilm(film: unknown): Uint8Array {
  if (!isRecord(film)) throw new Error('un actif de sticker est un film : un objet JSON');
  return packStickerFilm({ id: STICKER_ASSET_FILM_ID, json: keptStickerFilmJson(film, STICKER_ASSET_FILM_ID) });
}
