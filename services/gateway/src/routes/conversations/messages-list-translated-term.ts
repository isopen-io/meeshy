/**
 * LE MOT CHERCHÉ DANS LES TRADUCTIONS, dans tout le fil (#26457).
 *
 * `Message.translations` est une carte `langue → { text }` qu'aucun filtre
 * Prisma ne fouille. On demande donc à la base les IDENTIFIANTS des messages
 * dont une traduction porte le mot, puis on les relit par la requête gardée :
 * plancher d'historique, masquage personnel, curseur et loi de sortie décident
 * seuls de ce que le lecteur trouve. Rien de ce que rend l'agrégation n'est servi.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { applyPersonalHistoryHiding, type PersonalHistoryHiding } from '../../services/personalHistoryFilter';
import { literal } from '../../utils/prisma-literal-text';
import { appearsInSearch, DISCOVERABLE_RAW, SEARCH_EXIT_LAW_SELECT } from '../../services/messaging/searchExitLaw';
import type { ServedRows } from '../../services/messaging/searchVisibleRows';
import type { ContentExitProjection } from '@meeshy/shared/utils/content-exit-law';

export type EnsembleDeRechercheParams = {
  readonly conversationId: string;
  /** Le `where` déjà construit par la route : conversation, `deletedAt`, plancher, curseur. */
  readonly base: Record<string, unknown>;
  readonly hiding: PersonalHistoryHiding;
  /** En minuscules. */
  readonly term: string;
  /** Taille de page demandée, `offset` compris — plus une ligne de sonde. */
  readonly wanted: number;
  /** Ce que CE lecteur recevra des lignes trouvées : une réponse morte ne prend la place d'aucun résultat (#26907). */
  readonly served: ServedRows<LigneTrouvee>;
  /** Demandé avant d'ouvrir plus de messages chiffrés au repos qu'à l'ordinaire pour une page vide. */
  readonly mayGoLong?: () => Promise<boolean>;
};

export type LigneTrouvee = ContentExitProjection & { readonly id: string; readonly createdAt: Date; readonly replyToId?: string | null; readonly translations?: unknown };

export const FOUND_ROW_SELECT = { id: true, createdAt: true, replyToId: true, ...SEARCH_EXIT_LAW_SELECT } as const;

type Expression = Prisma.InputJsonObject;

type Candidate = { readonly id: string; readonly at: number };

/** Identifiants relus à la fois : au-delà, une liste `in` coûte comme son carré. */
const CANDIDATES_READ = 100;

const matches = (input: Expression, pattern: string): Expression => ({ $regexMatch: { input, regex: { $literal: pattern }, options: 'i' } });

const asString = (value: string): Expression => ({ $cond: [{ $eq: [{ $type: value }, 'string'] }, value, ''] });

/** Les traductions du message, qu'elles soient rangées en carte ou en liste ; toute autre forme n'en porte aucune. */
const translationEntries: Expression = {
  $switch: {
    branches: [
      { case: { $eq: [{ $type: '$translations' }, 'object'] }, then: { $objectToArray: '$translations' } },
      { case: { $isArray: '$translations' }, then: { $map: { input: '$translations', in: { v: '$$this' } } } },
    ],
    default: [],
  },
};

/** Une traduction porte son texte sous `text` ou `content`, ou EST le texte. Chiffrée au repos, elle ne se cherche pas (#12822). */
const someTranslationMatches = (pattern: string): Expression => ({
  $anyElementTrue: {
    $map: {
      input: translationEntries,
      in: {
        $and: [
          { $ne: ['$$this.v.isEncrypted', true] },
          { $or: ['$$this.v', '$$this.v.text', '$$this.v.content'].map((value) => matches(asString(value), pattern)) },
        ],
      },
    },
  },
});

/** Les messages suivants, du plus récent au plus ancien, dont une traduction porte le mot et dont le contenu ne le porte pas. */
async function candidatesFrom(
  prisma: Pick<PrismaClient, 'message'>,
  scope: { readonly conversationId: string; readonly term: string; readonly since: Date | null },
  from: { readonly at: number; readonly seen: readonly string[] },
): Promise<Candidate[]> {
  // Un pipeline BRUT n'est pas échappé par le client Prisma : un signe (« C++ », « :) ») s'y cherche à la lettre.
  const pattern = literal(scope.term);
  const rows = (await prisma.message.aggregateRaw({
    pipeline: [
      {
        $match: {
          conversationId: { $oid: scope.conversationId },
          deletedAt: null,
          ...DISCOVERABLE_RAW,
          createdAt: {
            $lte: { $date: new Date(from.at).toISOString() },
            ...(scope.since ? { $gte: { $date: scope.since.toISOString() } } : {}),
          },
          _id: { $nin: from.seen.map(($oid) => ({ $oid })) },
        },
      },
      { $sort: { createdAt: -1 } },
      { $match: { $expr: { $and: [someTranslationMatches(pattern), { $not: matches(asString('$content'), pattern) }] } } },
      { $limit: CANDIDATES_READ },
      { $project: { _id: 1, at: { $toDouble: '$createdAt' } } },
    ],
  })) as unknown as ReadonlyArray<{ readonly _id: { readonly $oid: string }; readonly at: number }>;
  return rows.map((row) => ({ id: row._id.$oid, at: row.at }));
}

/** La plus tardive des bornes basses, `gte` ou `gt` : au-dessous, la relecture gardée écarterait tout. */
const lowerBoundOf = (createdAt: unknown): Date | null => {
  const { gte, gt } = (createdAt ?? {}) as { readonly gte?: unknown; readonly gt?: unknown };
  const bounds = [gte, gt].flatMap((bound) => (bound instanceof Date ? [bound.getTime()] : []));
  return bounds.length > 0 ? new Date(Math.max(...bounds)) : null;
};

/**
 * Les messages que CE lecteur peut trouver par une traduction, du plus récent au
 * plus ancien : au plus `wanted`, moins seulement s'il n'y en a pas davantage.
 */
export async function messagesWithTranslatedTerm(
  prisma: Pick<PrismaClient, 'message'>,
  { conversationId, base, hiding, term, wanted, served }: EnsembleDeRechercheParams,
): Promise<LigneTrouvee[]> {
  const readable = applyPersonalHistoryHiding(base, hiding);
  const newest = await prisma.message.findFirst({ where: readable, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
  if (!newest) return [];

  const scope = { conversationId, term, since: lowerBoundOf(readable.createdAt) };

  const collect = async (from: { readonly at: number; readonly seen: readonly string[] }, found: readonly LigneTrouvee[]): Promise<LigneTrouvee[]> => {
    const candidates = await candidatesFrom(prisma, scope, from);
    if (candidates.length === 0) return [...found];

    const rows = (await prisma.message.findMany({
      where: { AND: [readable, { id: { in: candidates.map((candidate) => candidate.id) } }] },
      orderBy: { createdAt: 'desc' },
      take: CANDIDATES_READ,
      select: { ...FOUND_ROW_SELECT, translations: true },
    })) as unknown as LigneTrouvee[];
    const kept = [...found, ...(await served(rows.filter((row) => appearsInSearch(row) && traductionContient(row.translations, term))))];
    if (kept.length >= wanted || candidates.length < CANDIDATES_READ) return kept.slice(0, wanted);

    // La date n'est pas unique : on repart d'elle comprise, moins ce qui en est déjà lu.
    const at = candidates[candidates.length - 1].at;
    const sameInstant = candidates.filter((candidate) => candidate.at === at).map((candidate) => candidate.id);
    return collect({ at, seen: at === from.at ? [...from.seen, ...sameInstant] : sameInstant }, kept);
  };
  return collect({ at: newest.createdAt.getTime(), seen: [] }, []);
}

/** Le second contrôle, sur la ligne relue. Même loi que `someTranslationMatches`. */
export function traductionContient(translations: unknown, term: string): boolean {
  if (!translations || typeof translations !== 'object') return false;
  return Object.values(translations as Record<string, unknown>).some((valeur) => {
    if (typeof valeur === 'string') return valeur.toLowerCase().includes(term);
    if (!valeur || typeof valeur !== 'object') return false;
    const entree = valeur as { text?: unknown; content?: unknown; isEncrypted?: unknown };
    if (entree.isEncrypted === true) return false;
    const texte = typeof entree.text === 'string' ? entree.text : typeof entree.content === 'string' ? entree.content : '';
    return texte.toLowerCase().includes(term);
  });
}
