/**
 * LES LIGNES QU'UNE RECHERCHE PEUT RENDRE, comptées avant de paginer (#14367).
 *
 * La base trouve un message par son texte sans connaître la loi de sortie : une
 * vue unique ou un éphémère qui porte le mot revient avec les autres. Le retirer
 * APRÈS avoir compté laissait le compte parler à sa place — « il reste des
 * résultats » répondait à « ce mot est-il écrit dedans ? ». Seules les lignes
 * visibles remplissent donc la page et portent son curseur.
 *
 * L'appelant écarte déjà les messages protégés en base (`onlyDiscoverable`) : ce
 * second contrôle ne relit que pour ceux que la base ne sait pas reconnaître.
 */
import type { ContentExitProjection } from '@meeshy/shared/utils/content-exit-law';
import type { CursorData } from '../../utils/keyset-cursor';
import { appearsInSearch } from './searchExitLaw';

type Placed = { readonly id: string; readonly createdAt: Date };

const READ_AGAIN = 100;
/** Au-delà, la lecture se tait : dire « il en reste » redeviendrait une réponse sur ce qu'elle a retiré. */
const MAX_READS = 5;

export type VisibleRows<T> = {
  readonly rows: readonly T[];
  /** La dernière ligne visible quand la page est pleine ; `null` : tout a été lu. */
  readonly bound: CursorData | null;
};

export async function readVisibleRows<T extends Placed & ContentExitProjection>(
  wanted: number,
  /** Du plus récent au plus ancien, strictement après `after`. */
  read: (after: CursorData | null, take: number) => Promise<readonly T[]>,
): Promise<VisibleRows<T>> {
  const from = async (after: CursorData | null, gathered: readonly T[], reads: number): Promise<VisibleRows<T>> => {
    const take = reads === 1 ? wanted : Math.max(wanted, READ_AGAIN);
    const rows = await read(after, take);
    const visible = [...gathered, ...rows.filter(appearsInSearch)];
    if (visible.length >= wanted) {
      const page = visible.slice(0, wanted);
      return { rows: page, bound: placeOf(page[page.length - 1]) };
    }
    if (rows.length < take || reads >= MAX_READS) return { rows: visible, bound: null };
    return from(placeOf(rows[rows.length - 1]), visible, reads + 1);
  };
  return from(null, [], 1);
}

const placeOf = ({ createdAt, id }: Placed): CursorData => ({ createdAt: createdAt.toISOString(), id });
