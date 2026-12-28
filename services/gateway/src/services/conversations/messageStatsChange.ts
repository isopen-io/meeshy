import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { dailyActivityCutoff, type ParticipantStatEntry } from './messageStatsAggregate';

/**
 * UN MESSAGE FAIT AVANCER LES STATISTIQUES EN UNE COMMANDE (#26457).
 *
 * Relire la ligne puis la réécrire entière perdait le décompte d'un message sur deux envois simultanés, et faisait
 * voyager deux fois la carte de tous les auteurs. Ici la base calcule sur la ligne qu'elle tient : rien ne se croise.
 */

type AuthorCounter = Exclude<keyof ParticipantStatEntry, 'firstMessageAt' | 'lastMessageAt'>;
type Counters<Name extends string = string> = Readonly<Partial<Record<Name, number>>>;

export type MessageStatsChange = {
  readonly conversationId: string;
  /** Colonne de la ligne → écart. */
  readonly totals: Counters;
  readonly author: { readonly key: string; readonly counters: Counters<AuthorCounter> };
  /** Présent pour un message qui ARRIVE : lui seul crée son auteur et avance les répartitions. */
  readonly arrival?: { readonly at: Date; readonly language: string | null };
};

type Expression = Prisma.InputJsonValue;

const COLLECTION = 'ConversationMessageStats';
const MAPS = ['participantStats', 'dailyActivity', 'hourlyDistribution', 'languageDistribution'] as const;
type StatsMap = (typeof MAPS)[number];

const NEW_AUTHOR = { messageCount: 0, wordCount: 0, characterCount: 0, imageCount: 0, audioCount: 0, videoCount: 0 };

const plus = (current: Expression, by: number): Expression => ({ $add: [{ $ifNull: [current, 0] }, by] });

/** `$literal` : une clé vient du client (la langue), et pourrait porter un point ou un `$`. */
const valueAt = (map: StatsMap, key: string): Expression => ({ $getField: { field: { $literal: key }, input: `$${map}` } });
const withValueAt = (map: StatsMap, key: string, value: Expression): Expression =>
  ({ $setField: { field: { $literal: key }, input: `$${map}`, value } });
const oneMoreAt = (map: StatsMap, key: string): Expression => withValueAt(map, key, plus(valueAt(map, key), 1));

const eachCounter = (counters: Counters, write: (current: string, by: number) => Expression, prefix: string): Record<string, Expression> =>
  Object.fromEntries(Object.entries(counters).flatMap(([name, by]) => (by === undefined ? [] : [[name, write(`${prefix}${name}`, by)]])));

const arrivedAuthor = (key: string, counters: Counters, at: string): Expression => withValueAt('participantStats', key, {
  $mergeObjects: [NEW_AUTHOR, '$$entry', {
    ...eachCounter(counters, plus, '$$entry.'),
    firstMessageAt: { $ifNull: ['$$entry.firstMessageAt', at] },
    lastMessageAt: at,
  }],
});

/** Un auteur que la ligne ne connaît pas n'y entre pas par une correction, et aucun compteur ne passe sous zéro. */
const correctedAuthor = (key: string, counters: Counters): Expression => ({
  $cond: [
    { $eq: [{ $type: '$$entry' }, 'object'] },
    withValueAt('participantStats', key, {
      $mergeObjects: ['$$entry', eachCounter(counters, (current, by) => ({ $max: [0, plus(current, by)] }), '$$entry.')],
    }),
    '$participantStats',
  ],
});

const recentDaysOnly = (days: Expression, since: string): Expression => ({
  $arrayToObject: { $filter: { input: { $objectToArray: days }, cond: { $gte: ['$$this.k', since] } } },
});

const distributions = (at: Date, language: string | null): Record<string, Expression> => ({
  dailyActivity: recentDaysOnly(oneMoreAt('dailyActivity', at.toISOString().slice(0, 10)), dailyActivityCutoff(at)),
  hourlyDistribution: oneMoreAt('hourlyDistribution', String(at.getUTCHours())),
  ...(language ? { languageDistribution: oneMoreAt('languageDistribution', language) } : {}),
});

/** `false` : aucune ligne à faire avancer. LÈVE quand la base refuse l'écriture. */
export async function writeMessageStatsChange(
  prisma: PrismaClient,
  { conversationId, totals, author, arrival }: MessageStatsChange,
): Promise<boolean> {
  const outcome = await prisma.$runCommandRaw({
    update: COLLECTION,
    updates: [{
      q: { conversationId: { $oid: conversationId }, ...Object.fromEntries(MAPS.map((map) => [map, { $type: 'object' }])) },
      u: [{ $set: {
        ...eachCounter(totals, plus, '$'),
        participantStats: { $let: {
          vars: { entry: valueAt('participantStats', author.key) },
          in: arrival
            ? arrivedAuthor(author.key, author.counters, arrival.at.toISOString())
            : correctedAuthor(author.key, author.counters),
        } },
        ...(arrival ? distributions(arrival.at, arrival.language) : {}),
        updatedAt: '$$NOW',
      } }],
    }],
  });
  const refused = Array.isArray(outcome.writeErrors) ? outcome.writeErrors : [];
  if (refused.length > 0) throw new Error(`statistiques non écrites : ${JSON.stringify(refused)}`);
  return typeof outcome.n === 'number' && outcome.n > 0;
}
