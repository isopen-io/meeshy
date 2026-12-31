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
 *
 * Une réponse MORTE avec ce qu'elle cite ne se reconnaît pas en base : la chaîne
 * citée se lit. Comptée avant d'être retirée, elle prenait la place d'un
 * résultat plus ancien (#26907). L'appelant dit donc aussi ce que SON lecteur
 * recevra (`served`), et la lecture continue jusqu'à remplir la page de cela.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ContentExitProjection } from '@meeshy/shared/utils/content-exit-law';
import { isAtOrNewerThan, type CursorData } from '../../utils/keyset-cursor';
import { keepAliveForReader } from './quoteCascade';
import { appearsInSearch } from './searchExitLaw';

type Placed = { readonly id: string; readonly createdAt: Date };

const READ_AGAIN = 100;
/** Lignes protégées lues au plus. Au-delà, la lecture se tait : dire « il en reste » redeviendrait une réponse sur ce qu'elle a retiré. */
const PROTECTED_LIMIT = 500;
/**
 * Lignes ordinaires lues au plus. Au-delà, la lecture dit OÙ elle s'arrête : la
 * page peut être vide, la suite reprend là. Les lignes protégées n'y comptent
 * pas, donc l'endroit ne dit rien d'elles.
 */
export const READ_VISIBLE_LIMIT = 1000;

export type VisibleRows<T> = {
  readonly rows: readonly T[];
  /** La dernière ligne de la page pleine, ou la dernière lue quand il en reste ; `null` : tout a été lu. */
  readonly bound: CursorData | null;
};

/** Ce que le lecteur recevra de ces lignes, dans leur ordre. */
export type ServedRows<T> = (rows: readonly T[]) => Promise<readonly T[]>;

type QuotingRow = Placed & { readonly replyToId?: string | null };

/**
 * Ce qui n'est pas mort pour CE lecteur (#7451 × #8630, #18556) : ni un éphémère
 * échu, ni la réponse à un éphémère, qui disparaît avec lui (#10429). Chaque
 * message n'est jugé qu'une fois par requête, quelle que soit la moitié de la
 * recherche qui l'a trouvé.
 */
export function aliveForReader(
  prisma: Pick<PrismaClient, 'message' | 'messageStatusEntry'>,
  participantId: string | undefined,
): <T extends QuotingRow>(rows: readonly T[]) => Promise<T[]> {
  const verdicts = new Map<string, boolean>();
  return async (rows) => {
    const unknown = rows.filter(({ id }) => !verdicts.has(id));
    if (unknown.length > 0) {
      const page = await keepAliveForReader(prisma, unknown, participantId, new Date(), { lapsed: 'drop' });
      const alive = new Set(page.alive.flatMap(({ id }) => (page.inherited.has(id) ? [] : [id])));
      for (const { id } of unknown) verdicts.set(id, alive.has(id));
    }
    return rows.filter(({ id }) => verdicts.get(id) === true);
  };
}

export async function readVisibleRows<T extends Placed & ContentExitProjection>(
  wanted: number,
  /** Du plus récent au plus ancien, strictement après `after`. */
  read: (after: CursorData | null, take: number) => Promise<readonly T[]>,
  served: ServedRows<T> = async (rows) => rows,
): Promise<VisibleRows<T>> {
  type SoFar = { readonly after: CursorData | null; readonly kept: readonly T[]; readonly ordinary: number; readonly hidden: number; readonly last: CursorData | null };

  const from = async ({ after, ...before }: SoFar): Promise<VisibleRows<T>> => {
    const take = after === null ? wanted : Math.max(wanted, READ_AGAIN);
    const rows = await read(after, take);
    const visible = rows.filter(appearsInSearch);
    const within = visible.slice(0, READ_VISIBLE_LIMIT - before.ordinary);
    const kept = [...before.kept, ...(await served(within))];
    if (kept.length >= wanted) {
      const page = kept.slice(0, wanted);
      return { rows: page, bound: placeOf(page[page.length - 1]) };
    }
    const last = within.length > 0 ? placeOf(within[within.length - 1]) : before.last;
    if (visible.length > within.length) return { rows: kept, bound: last };
    const hidden = before.hidden + rows.length - visible.length;
    if (rows.length < take || hidden >= PROTECTED_LIMIT) return { rows: kept, bound: null };
    return from({ after: placeOf(rows[rows.length - 1]), kept, ordinary: before.ordinary + visible.length, hidden, last });
  };
  return from({ after: null, kept: [], ordinary: 0, hidden: 0, last: null });
}

/** De plusieurs arrêts, le plus récent : au-dessous, une des moitiés de la recherche n'a pas tout lu. */
export const newestPlace = (places: ReadonlyArray<CursorData | null>): CursorData | null =>
  places.reduce((newest, place) =>
    newest !== null && (place === null || isAtOrNewerThan({ createdAt: new Date(newest.createdAt), id: newest.id }, place)) ? newest : place, null);

const placeOf = ({ createdAt, id }: Placed): CursorData => ({ createdAt: createdAt.toISOString(), id });
