/**
 * UN FILM HÉRITÉ DEVIENT UN ACTIF PUBLIÉ (#23144) — ouvert, porté sur la
 * toile de 512 (`rescale.ts`), empaqueté sous sa forme publiée
 * (`packPublishedStickerFilm`), puis JUGÉ par le profil de publication de S2
 * (`PUBLICATION_STICKER_FILM_BOUNDS`) : la toile de 512, 96 Ko au plus, la
 * liste blanche du format. Le juge est celui de la passerelle et des tiers :
 * un film de Meeshy n'a aucun droit qu'un film de tiers n'a pas.
 *
 * L'écrivain l'est aussi : `packPublishedStickerFilm`
 * (`@meeshy/shared/utils/sticker-film-package`) est celui du portail des
 * actifs. Il vide les noms du film, sauf ceux des six réglages de l'ombre,
 * que lottie-ios et lottie-android cherchent. Un actif rangé ici, repassé
 * par le portail, redonne donc ses octets, et son adresse.
 *
 * Un Instant du catalogue (#22816) perd ici le texte d'exemple que ses
 * zones écrivent : les groupes nommés par sa liste (`erase`, les `t:<i>` du
 * tournage) sortent de chaque calque, à toute profondeur, et aucun groupe
 * gardé ne garde son nom, que le profil de publication n'admet pas. Une pièce
 * à retirer que le film ne porte pas est un refus : le film précéderait le
 * marquage, et le client écrirait sa valeur par-dessus l'exemple.
 *
 * Un film refusé n'est jamais écrit, et jamais tu : sa conversion porte ses
 * problèmes, chacun avec ce qui a été trouvé et la borne, et le rapport les
 * chiffre (`conversionReport`). Un film qui n'est pas celui que l'index du
 * catalogue annonce n'est pas converti : l'actif dériverait d'un dessin que
 * personne n'a jugé.
 */
import { createHash } from 'node:crypto';

import { PUBLICATION_STICKER_FILM_BOUNDS } from '@meeshy/shared/utils/sticker-film-format';
import { packPublishedStickerFilm } from '@meeshy/shared/utils/sticker-film-package';

import { judgePackedFilm, openPackedFilm, type OpenedFilm } from '../sticker-lottie/film-format';
import { filmDigest } from '../sticker-lottie/film-index';
import { legacyFilmAsset } from './legacy-index';
import { rescaleStickerFilm } from './rescale';
import type { LegacyFilm } from './sources';

/** Un actif du magasin adressé par contenu : `<sha16>.lottie`, son empreinte entière et son poids. */
export type StoredAsset = { readonly src: string; readonly sha256: string; readonly bytes: number };

export type ConversionProblem = {
  readonly reason: string;
  readonly path: string;
  readonly found?: number | string;
  readonly limit?: number;
  readonly expected?: string;
};

export type FilmConversion =
  | { readonly ok: true; readonly film: LegacyFilm; readonly source: string; readonly asset: StoredAsset; readonly packed: Uint8Array }
  | { readonly ok: false; readonly film: LegacyFilm; readonly source: string; readonly problems: readonly ConversionProblem[] };

export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export const assetOf = (packed: Uint8Array): StoredAsset => {
  const sha256 = sha256Of(packed);
  return { src: legacyFilmAsset({ sha256 }), sha256, bytes: packed.length };
};

/** Un paquet qui n'est pas un zip, ou dont le film n'est pas du JSON, est illisible — jamais une exception qui arrête toute la conversion. */
const openedOrNothing = (bytes: Uint8Array): OpenedFilm | undefined => {
  try {
    return openPackedFilm(bytes);
  } catch {
    return undefined;
  }
};

type Rec = Readonly<Record<string, unknown>>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Les groupes d'une liste de formes, sans ceux que `erase` nomme, et sans nom ; `seen` reçoit chaque nom retiré. */
const keptShapes = (items: readonly unknown[], erase: ReadonlySet<string>, seen: Set<string>): readonly unknown[] =>
  items.flatMap((item) => {
    if (!isRec(item) || item['ty'] !== 'gr') return [item];
    const name = item['nm'];
    if (typeof name === 'string' && erase.has(name)) {
      seen.add(name);
      return [];
    }
    const group = Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'nm'));
    return [{ ...group, it: Array.isArray(item['it']) ? keptShapes(item['it'], erase, seen) : item['it'] }];
  });

const keptLayers = (layers: unknown, erase: ReadonlySet<string>, seen: Set<string>): unknown =>
  Array.isArray(layers)
    ? layers.map((layer) => (isRec(layer) && Array.isArray(layer['shapes']) ? { ...layer, shapes: keptShapes(layer['shapes'], erase, seen) } : layer))
    : layers;

/** Le film sans les pièces que ses zones écrivent, et les noms à retirer qu'il ne portait pas. */
export function erasedFilm(animation: unknown, erase: readonly string[]): { readonly animation: unknown; readonly absent: readonly string[] } {
  if (!isRec(animation)) return { animation, absent: [...erase] };
  const wanted = new Set(erase);
  const seen = new Set<string>();
  const assets = Array.isArray(animation['assets'])
    ? animation['assets'].map((asset) => (isRec(asset) && 'layers' in asset ? { ...asset, layers: keptLayers(asset['layers'], wanted, seen) } : asset))
    : animation['assets'];
  const layers = keptLayers(animation['layers'], wanted, seen);
  return { animation: { ...animation, layers, ...(assets === undefined ? {} : { assets }) }, absent: erase.filter((name) => !seen.has(name)) };
}

const refusedAs = (film: LegacyFilm, source: string, problems: readonly ConversionProblem[]): FilmConversion => ({ ok: false, film, source, problems });

/** Convertit un film hérité, à partir des octets de son `.lottie` d'origine. */
export function convertLegacyFilm(film: LegacyFilm, bytes: Uint8Array): FilmConversion {
  const source = filmDigest(bytes);
  if (film.digest !== null && film.digest !== source) return refusedAs(film, source, [{ reason: 'source', path: '', found: source, expected: film.digest }]);
  const opened = openedOrNothing(bytes);
  if (opened === undefined) return refusedAs(film, source, [{ reason: 'malformed', path: '' }]);
  const erased = erasedFilm(opened.animation, film.erase ?? []);
  if (erased.absent.length > 0) return refusedAs(film, source, erased.absent.map((name) => ({ reason: 'erase', path: name, found: 'absent' })));
  const rescaled = rescaleStickerFilm(erased.animation, { loopFrom: film.loopFrom });
  if (!rescaled.ok) return refusedAs(film, source, [{ reason: 'rescale', path: rescaled.problem.path, found: rescaled.problem.reason }]);
  const packed = packPublishedStickerFilm(rescaled.film.animation);
  const refusals = judgePackedFilm(packed, PUBLICATION_STICKER_FILM_BOUNDS);
  if (refusals.length > 0) return refusedAs(film, source, refusals);
  return { ok: true, film, source, asset: assetOf(packed), packed };
}

const KIB = 1024;

const measure = (problem: ConversionProblem): string => {
  if (problem.reason === 'too-heavy' && typeof problem.found === 'number' && problem.limit !== undefined)
    return `${problem.found} o > ${problem.limit} o (${problem.limit / KIB} Ko), ${(problem.found / KIB).toFixed(1)} Ko`;
  if (problem.expected !== undefined) return `${String(problem.found)}, l’index annonce ${problem.expected}`;
  const found = problem.found === undefined ? '' : String(problem.found);
  const limit = problem.limit === undefined ? '' : ` > ${problem.limit}`;
  return `${found}${limit}`.trim();
};

const describeProblem = (problem: ConversionProblem): string => {
  const where = problem.path === '' ? problem.reason : `${problem.reason} ${problem.path}`;
  const measured = measure(problem);
  return measured === '' ? where : `${where} — ${measured}`;
};

export type ConversionReport = { readonly written: number; readonly refused: number; readonly lines: readonly string[] };

/** Le rapport d'une conversion : ce qui est écrit, ce qui est refusé, et une ligne CHIFFRÉE par refus. */
export function conversionReport(conversions: readonly FilmConversion[]): ConversionReport {
  const refused = conversions.flatMap((conversion) => (conversion.ok ? [] : [conversion]));
  return {
    written: conversions.length - refused.length,
    refused: refused.length,
    lines: refused.map(({ film, problems }) => `${film.identity} [${film.lang}] : ${problems.map(describeProblem).join(' ; ')}`),
  };
}
