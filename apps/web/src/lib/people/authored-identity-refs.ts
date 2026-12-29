import type { IdentitySurface } from './identity-ref-read';
import { completedPerson, isRecord, isReduced, observedPeople, refOf, type Loose } from './identity-refs';

/**
 * **LES AUTEURS D'UNE PAGE DE PUBLICATIONS OU DE COMMENTAIRES** (#26651) — où la
 * passerelle verse une personne (`servedPerson`), et nulle part ailleurs :
 *
 * - une publication : son auteur, celui de chaque commentaire joint, celui de
 *   la publication qu'elle republie ;
 * - un commentaire : son auteur, celui de chaque réponse jointe.
 *
 * Mêmes positions qu'iOS (`APIPost.people`, `APIPostComment.people`). Le reste
 * d'une ligne porte ce que des gens y ont écrit : une imitation de personne
 * réduite n'y trouverait jamais d'identité, une imitation ENTIÈRE n'y apprend
 * rien au cache, ni ici ni par la récolte générale (`person-positions.ts`).
 *
 * L'auteur est ici le COMPTE, jamais un participant : aucun surnom, donc une
 * page fraîche apprend au cache ce qu'elle sert entier. Et aucun schéma de
 * réponse sur ces routes : un nom absent y part `null`, il se complète `null`.
 */
type Swap = (person: unknown) => unknown;
/** La ligne, chacune de ses personnes passée par `swap` ; la MÊME ligne quand rien ne change. */
type PeopleOf = (row: unknown, swap: Swap) => unknown;

const put = (record: Loose, key: string, value: unknown): Loose => (value === record[key] ? record : { ...record, [key]: value });

const authorOf: PeopleOf = (row, swap) => (isRecord(row) ? put(row, 'author', swap(row['author'])) : row);

const authorsOf: PeopleOf = (rows, swap) => {
  if (!Array.isArray(rows)) return rows;
  const next = rows.map((row) => authorOf(row, swap));
  return next.some((row, index) => row !== rows[index]) ? next : rows;
};

const peopleOfPublication: PeopleOf = (row, swap) => {
  const own = authorOf(row, swap);
  if (!isRecord(own)) return own;
  return put(put(own, 'comments', authorsOf(own['comments'], swap)), 'repostOf', authorOf(own['repostOf'], swap));
};

const peopleOfComment: PeopleOf = (row, swap) => {
  const own = authorOf(row, swap);
  if (!isRecord(own)) return own;
  const preview = own['repliesPreview'];
  return isRecord(preview) ? put(own, 'repliesPreview', put(preview, 'items', authorsOf(preview['items'], swap))) : own;
};

function authoredRows(peopleOf: PeopleOf): IdentitySurface<unknown> {
  const peopleIn = (rows: readonly unknown[]): readonly unknown[] => {
    const found: unknown[] = [];
    rows.forEach((row) =>
      peopleOf(row, (person) => {
        found.push(person);
        return person;
      }),
    );
    return found;
  };
  return {
    refs: (rows) =>
      peopleIn(rows).flatMap((person) => {
        const ref = isReduced(person) ? refOf(person, undefined) : null;
        return ref === null ? [] : [ref];
      }),
    hydrated: (rows, lookup) => {
      const unresolved: string[] = [];
      const completed = rows.map((row) => peopleOf(row, (person) => completedPerson(person, { lookup, unresolved, nameless: null })) as typeof row);
      return { rows: completed, unresolved: [...new Set(unresolved)] };
    },
    teaches: (rows) => observedPeople(peopleIn(rows)).filter(({ identityVersion }) => identityVersion !== undefined),
  };
}

export const AUTHORED_SURFACES = {
  feed: { capability: 'identity-ref-feed', rows: authoredRows(peopleOfPublication) },
  comments: { capability: 'identity-ref-comments', rows: authoredRows(peopleOfComment) },
} as const;

export type AuthoredSurface = keyof typeof AUTHORED_SURFACES;
