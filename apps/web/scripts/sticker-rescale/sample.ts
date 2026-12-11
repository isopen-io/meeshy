/**
 * L'ÉCHANTILLON DE LA TOILE 512 (#23144) — ce que le témoin de parité rend
 * dans Chromium et ce que la suite du web rejoue à l'octet. Convertir les six
 * mille films prend une vingtaine de secondes, les rendre bien plus : on en
 * relit quelques-uns par RAYON — un dossier du catalogue, chaque langue d'un
 * pack écrit, chaque famille de Mee —, répartis sur tout le rayon, et tous
 * ceux qui bouclent à partir d'une image, les seuls à porter un repère.
 *
 * Le rejeu complet reste une commande (`run.ts --check`) : l'échantillon ne
 * le remplace pas, il garde la suite sous la minute.
 */
import type { LegacyFilm } from './sources';

/** `<dossier>` au catalogue, `<dossier>/<langue>` pour un pack écrit, `mee/<famille>` pour Mee (`mee`, `meo`, `duo`, `instant`). */
export const shelfOf = (film: LegacyFilm): string => {
  const [source = '', dir = '', ...rest] = film.identity.split('.');
  if (source === 'mee') return `mee/${dir.split('-')[0] ?? dir}`;
  const name = rest.join('.');
  return film.lang === '*' || name === '' ? dir : `${dir}/${film.lang}`;
};

const byIdentity = (a: LegacyFilm, b: LegacyFilm): number => {
  const ka = `${a.identity} ${a.lang}`;
  const kb = `${b.identity} ${b.lang}`;
  return ka < kb ? -1 : ka > kb ? 1 : 0;
};

/** `perShelf` films par rayon, aux rangs 0, n/k, 2n/k… du rayon trié, puis chaque film qui boucle à partir d'une image. */
export function sampleFilms(films: readonly LegacyFilm[], o: { readonly perShelf: number }): readonly LegacyFilm[] {
  const sorted = [...films].sort(byIdentity);
  const shelves = sorted.reduce<ReadonlyMap<string, readonly LegacyFilm[]>>((acc, film) => new Map([...acc, [shelfOf(film), [...(acc.get(shelfOf(film)) ?? []), film]]]), new Map());
  const spread = [...shelves.values()].flatMap((shelf) => {
    const ranks = Array.from({ length: Math.min(o.perShelf, shelf.length) }, (_, at) => Math.floor((at * shelf.length) / Math.min(o.perShelf, shelf.length)));
    return [...new Set(ranks)].map((rank) => shelf[rank] as LegacyFilm);
  });
  const picked = new Set(spread);
  return sorted.filter((film) => picked.has(film) || film.loopFrom > 0);
}

/** Les instants comparés : la première image, l'entrée dans la boucle, le milieu, la dernière. */
export function sampledFrames(film: { readonly ip: number; readonly op: number; readonly loopFrom: number }): readonly number[] {
  const last = film.op - 1;
  const middle = Math.floor((film.ip + film.op) / 2);
  const frames = [film.ip, ...(film.loopFrom > 0 ? [film.loopFrom] : []), middle, last].filter((frame) => frame >= film.ip && frame <= last);
  return [...new Set(frames)].sort((a, b) => a - b);
}
