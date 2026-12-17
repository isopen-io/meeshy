/**
 * LES FILMS HÉRITÉS (#23144) — ceux que la toile 512 reprend, chacun sous
 * l'identité que les messages, les favoris et les récents portent AUJOURD'HUI
 * (décision #23141, § Contexte) :
 *
 * - `cat.<dossier>.<nom>` pour un film du catalogue, lu dans son index
 *   (`films.json`, `sticker-lottie/film-index.ts`) : son chemin, l'image où
 *   sa boucle commence et l'empreinte qu'un client vérifie ;
 * - `mee.<id>` pour un film de Mee, Meo ou Mee & Meo, lu dans le dossier du
 *   SDK (`MeeshyUI/Resources/MeeStickers/mee.<id>.lottie`). Mee n'a pas
 *   d'index : ses films bouclent en entier.
 *
 * La langue est celle de la VARIANTE : un pack écrit (« Moqueurs »,
 * « Calendrier », `drawnIn`) a sa langue d'écriture à la racine de son
 * dossier et chaque autre langue dans le sien ; un dessin sans texte sert tout
 * lecteur (`*`). Rien ne se range en silence : une langue qu'un pack ne
 * dessine pas, ou un fichier hors de la forme d'une identité, lève.
 */
import { join } from 'node:path';

import { STICKER_CATALOGUE_PACKS } from '@meeshy/shared/types/sticker-catalogue';
import { STICKER_VARIANT_ANY_LANGUAGE } from '@meeshy/shared/types/sticker-ref';

import type { FilmEntry } from '../sticker-lottie/film-index';

export type LegacyFilm = {
  /** `cat.<dossier>.<nom>` ou `mee.<id>` : l'identité héritée. */
  readonly identity: string;
  /** La langue de la variante, ou `*` quand le dessin ne dépend pas de la langue. */
  readonly lang: string;
  /** Le `.lottie` d'origine. */
  readonly path: string;
  /** L'image où la boucle commence ; 0 quand le film boucle en entier. */
  readonly loopFrom: number;
  /** L'empreinte (seize caractères) que l'index du catalogue annonce ; `null` pour Mee, qui n'a pas d'index. */
  readonly digest: string | null;
};

type Shelves = Readonly<Record<string, Readonly<Record<string, FilmEntry>>>>;

const NAME = /^[a-z0-9-]+$/;
const MEE_FILE = /^mee\.([a-z0-9-]+)\.lottie$/;

const drawnIn = (dir: string): readonly string[] | null => {
  const pack = STICKER_CATALOGUE_PACKS.find((candidate) => candidate.dir === dir);
  return pack !== undefined && 'drawnIn' in pack ? pack.drawnIn : null;
};

/** La langue des films d'un rayon : `<dossier>` ou `<dossier>/<langue>`. */
const languageOf = (shelf: string): string => {
  const [dir = '', sub, ...rest] = shelf.split('/');
  if (!NAME.test(dir) || rest.length > 0) throw new Error(`rayon du catalogue illisible : ${shelf}`);
  const languages = drawnIn(dir);
  if (sub === undefined) return languages?.[0] ?? STICKER_VARIANT_ANY_LANGUAGE;
  if (languages === null || !languages.slice(1).includes(sub)) throw new Error(`le pack ${dir} ne dessine pas de variante ${sub} : ${shelf}`);
  return sub;
};

const byIdentity = (a: LegacyFilm, b: LegacyFilm): number => {
  if (a.identity !== b.identity) return a.identity < b.identity ? -1 : 1;
  return a.lang < b.lang ? -1 : a.lang > b.lang ? 1 : 0;
};

/**
 * Les Instants qui écrivent par zones (#23796) : leur identifiant (`<dossier>.<nom>`), et l'index de leurs
 * films SANS donnée (`films-instants.json`, #23590), que la conversion prend à la place du film du catalogue.
 */
export type BlankFilms = { readonly shelves: Shelves; readonly ids: ReadonlySet<string> };

/**
 * Les films du catalogue, d'après les rayons de son index ; `root` est le dossier du catalogue. Un Instant de
 * `blank` est tiré de son film sans donnée, dans son rayon de `films-instants/` : la zone y écrit la valeur,
 * jamais par-dessus l'exemple. Dans un pack écrit, seul l'original a son film sans donnée : une langue dont le
 * dessin est le MÊME (le socle sans mot figé, #24037) le reprend ; une langue qui dessine autre chose, un Instant à
 * zones sans film sans donnée, ou qui ne nomme aucun film du catalogue arrête tout.
 */
export function catalogueFilms(o: { readonly root: string; readonly shelves: Shelves; readonly blank?: BlankFilms }): readonly LegacyFilm[] {
  const blank = o.blank ?? { shelves: {}, ids: new Set<string>() };
  const films = Object.entries(o.shelves)
    .flatMap(([shelf, entries]) => {
      const lang = languageOf(shelf);
      const dir = shelf.split('/')[0] as string;
      return Object.entries(entries).map(([name, [, loopFrom, digest]]): LegacyFilm => {
        if (!NAME.test(name)) throw new Error(`nom de sticker illisible : ${shelf}/${name}`);
        const identity = `cat.${dir}.${name}`;
        if (!blank.ids.has(`${dir}.${name}`)) return { identity, lang, path: join(o.root, 'films', shelf, `${name}.lottie`), loopFrom, digest };
        if (shelf !== dir && o.shelves[dir]?.[name]?.[0] !== o.shelves[shelf]?.[name]?.[0]) {
          throw new Error(`un Instant à zones d'un pack écrit, dont le film sans donnée n'existe qu'en une langue : ${shelf}/${name}`);
        }
        const entry = blank.shelves[dir]?.[name];
        if (entry === undefined) throw new Error(`un Instant à zones sans film sans donnée : ${dir}.${name}`);
        return { identity, lang, path: join(o.root, 'films-instants', dir, `${name}.lottie`), loopFrom: entry[1], digest: entry[2] };
      });
    })
    .sort(byIdentity);
  const named = new Set(films.map((film) => film.identity));
  const orphan = [...blank.ids].find((id) => !named.has(`cat.${id}`));
  if (orphan !== undefined) throw new Error(`un Instant à zones sans film au catalogue : ${orphan}`);
  return films;
}

/** Les films de Mee, d'après les fichiers de leur dossier ; un fichier qui n'est pas un `.lottie` est ignoré. */
export function meeFilms(o: { readonly root: string; readonly files: readonly string[] }): readonly LegacyFilm[] {
  return o.files
    .filter((file) => file.endsWith('.lottie'))
    .map((file): LegacyFilm => {
      const id = MEE_FILE.exec(file)?.[1];
      if (id === undefined) throw new Error(`film Mee illisible : ${file}`);
      return { identity: `mee.${id}`, lang: STICKER_VARIANT_ANY_LANGUAGE, path: join(o.root, file), loopFrom: 0, digest: null };
    })
    .sort(byIdentity);
}
