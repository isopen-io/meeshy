/**
 * LES CHEMINS DE LA TOILE 512 DANS LE DÉPÔT (#23144) — d'où viennent les
 * films hérités, où vont les actifs. Lus ici seulement : la conversion, le
 * témoin de parité et le témoin des données relisent les mêmes.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseCatalogueInstantIndex, zonedCatalogueInstants } from '@meeshy/shared/utils/sticker-catalogue-instants';

import { INSTANT_FILMS, readFilmIndex } from '../sticker-lottie/film-index';
import { convertLegacyFilm, type FilmConversion } from './convert';
import type { LegacyFilmToolchain } from './legacy-index';
import { catalogueFilms, meeFilms, type BlankFilms, type LegacyFilm } from './sources';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

/** Le catalogue du web : son index (`films.json`) et ses films. */
export const CATALOGUE_ROOT = join(REPO, 'apps/web/public/stickers/catalogue');
/** Les films de Mee, Meo et Mee & Meo, embarqués par le SDK iOS. */
export const MEE_ROOT = join(REPO, 'packages/MeeshySDK/Sources/MeeshyUI/Resources/MeeStickers');
/** Le magasin adressé par contenu de la passerelle. */
export const PACK_STORE = join(REPO, 'services/gateway/assets/packs');

/**
 * Les Instants du catalogue qui écrivent par zones (#23796), d'après le relevé de leurs lignes
 * (`instants-lignes.json`) et ses deux index de films : la loi que `generate:sticker-packs` lit aussi.
 */
export const catalogueBlankFilms = (): BlankFilms => {
  const films = readFilmIndex(CATALOGUE_ROOT).films;
  const blank = readFilmIndex(CATALOGUE_ROOT, INSTANT_FILMS).films;
  const index = parseCatalogueInstantIndex(JSON.parse(readFileSync(join(CATALOGUE_ROOT, 'instants-lignes.json'), 'utf8')) as unknown);
  return { shelves: blank, ids: new Set(zonedCatalogueInstants({ index, films, blank }).keys()) };
};

/** Les films du catalogue, d'après son index ; un Instant qui écrit par zones est tiré de son film sans donnée. */
export const catalogueLegacyFilms = (): readonly LegacyFilm[] =>
  catalogueFilms({ root: CATALOGUE_ROOT, shelves: readFilmIndex(CATALOGUE_ROOT).films, blank: catalogueBlankFilms() });

/** Les films de Mee, d'après leur dossier. */
export const meeLegacyFilms = (): readonly LegacyFilm[] => meeFilms({ root: MEE_ROOT, files: readdirSync(MEE_ROOT) });

/** Tous les films hérités : le catalogue, puis Mee. */
export const legacyFilms = (): readonly LegacyFilm[] => [...catalogueLegacyFilms(), ...meeLegacyFilms()];

/** Convertit un film hérité depuis son fichier. */
export const convertFromDisk = (film: LegacyFilm): FilmConversion => convertLegacyFilm(film, new Uint8Array(readFileSync(film.path)));

/** L'outillage qui écrit les octets : le fflate épinglé de l'écrivain partagé (`@meeshy/shared/utils/sticker-film-package`). */
export const currentToolchain = (): LegacyFilmToolchain => ({
  fflate: (createRequire(join(REPO, 'packages/shared/package.json'))('fflate/package.json') as { readonly version: string }).version,
});
