import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { memberRoleCasings } from '@meeshy/shared/types/role-types';

/**
 * Ce que compte chaque classement d'administration, et la lecture qui l'exécute (#26481).
 *
 * MongoDB compte, ramène à la personne, trie et coupe : la passerelle ne reçoit que les lignes affichées. L'ordre des
 * étapes est la règle, la coupe vient toujours en DERNIER : coupée avant le retour à la personne, une personne présente
 * dans vingt conversations est sous-comptée, ou absente.
 */

type Stage = Prisma.InputJsonObject;
type Source =
  | 'message' | 'reaction' | 'mention' | 'participant' | 'conversation' | 'conversationShareLink' | 'report' | 'friendRequest'
  | 'callSession' | 'callParticipant' | 'affiliateRelation' | 'trackingLink';

export type Ranking = {
  readonly from: Source;
  /** La colonne que la période borne ; absente, le critère porte sur tout l'historique. */
  readonly dated?: string;
  readonly stages: readonly Stage[];
};

export type RankedCount = readonly [id: string, count: number];

const MEDIA_MESSAGES = { deletedAt: null, messageType: { $in: ['image', 'file', 'video', 'audio'] } };

const matching = (match: Stage): Stage => ({ $match: match });

const countBy = (column: string): readonly Stage[] => [
  matching({ [column]: { $ne: null } }),
  { $group: { _id: `$${column}`, n: { $sum: 1 } } },
];

const sumBy = (column: string, summed: string): readonly Stage[] => [
  matching({ [column]: { $ne: null }, [summed]: { $gt: 0 } }),
  { $group: { _id: `$${column}`, n: { $sum: `$${summed}` } } },
];

/** De comptes par message à des comptes par auteur, ou par conversation. Jointure sans `pipeline` : deux fois plus rapide. */
const throughMessage = (column: 'senderId' | 'conversationId'): readonly Stage[] => [
  { $lookup: { from: 'Message', localField: '_id', foreignField: '_id', as: 'message' } },
  { $unwind: '$message' },
  matching({ [`message.${column}`]: { $ne: null } }),
  { $group: { _id: `$message.${column}`, n: { $sum: '$n' } } },
];

/** De comptes par participation à des comptes par personne. Une participation sans compte (un invité) garde sa clé. */
const SEATS_TO_PEOPLE: readonly Stage[] = [
  { $lookup: { from: 'Participant', localField: '_id', foreignField: '_id', as: 'seat' } },
  { $group: { _id: { $ifNull: [{ $first: '$seat.userId' }, '$_id'] }, n: { $sum: '$n' } } },
];

/** Une conversation sans créateur enregistré ne compte pour personne. */
const CREATORS: readonly Stage[] = [
  matching({ type: { $in: ['group', 'public'] } }),
  {
    $lookup: {
      from: 'Participant',
      localField: '_id',
      foreignField: 'conversationId',
      pipeline: [
        matching({ role: { $in: memberRoleCasings(['creator']) }, userId: { $ne: null } }),
        { $sort: { joinedAt: 1 } },
        { $limit: 1 },
        { $project: { userId: 1 } },
      ],
      as: 'creator',
    },
  },
  { $unwind: '$creator' },
  { $group: { _id: '$creator.userId', n: { $sum: 1 } } },
];

const CONTACTS: readonly Stage[] = [
  matching({ status: 'accepted' }),
  { $project: { person: ['$senderId', '$receiverId'] } },
  { $unwind: '$person' },
  { $group: { _id: '$person', n: { $sum: 1 } } },
];

const MESSAGES_SENT: Ranking = { from: 'message', dated: 'createdAt', stages: [matching({ deletedAt: null }), ...countBy('senderId'), ...SEATS_TO_PEOPLE] };
const REACTIONS_GIVEN: Ranking = { from: 'reaction', dated: 'createdAt', stages: [...countBy('participantId'), ...SEATS_TO_PEOPLE] };
const CONVERSATIONS_JOINED: Ranking = { from: 'participant', dated: 'joinedAt', stages: countBy('userId') };

export const PEOPLE_RANKINGS: Readonly<Record<string, Ranking>> = {
  messages_sent: MESSAGES_SENT,
  messages: MESSAGES_SENT,
  reactions_given: REACTIONS_GIVEN,
  reactions: REACTIONS_GIVEN,
  reactions_received: { from: 'reaction', dated: 'createdAt', stages: [...countBy('messageId'), ...throughMessage('senderId'), ...SEATS_TO_PEOPLE] },
  replies_received: { from: 'message', dated: 'createdAt', stages: [...countBy('replyToId'), ...throughMessage('senderId'), ...SEATS_TO_PEOPLE] },
  // `Mention.mentionedUserId` désigne une PERSONNE ; en base, la colonne garde son ancien nom.
  mentions_received: { from: 'mention', dated: 'mentionedAt', stages: countBy('mentionedParticipantId') },
  mentions_sent: { from: 'mention', dated: 'mentionedAt', stages: [...countBy('messageId'), ...throughMessage('senderId'), ...SEATS_TO_PEOPLE] },
  conversations_joined: CONVERSATIONS_JOINED,
  conversations: CONVERSATIONS_JOINED,
  communities_created: { from: 'conversation', dated: 'createdAt', stages: CREATORS },
  share_links_created: { from: 'conversationShareLink', dated: 'createdAt', stages: countBy('createdBy') },
  files_shared: { from: 'message', dated: 'createdAt', stages: [matching(MEDIA_MESSAGES), ...countBy('senderId'), ...SEATS_TO_PEOPLE] },
  reports_sent: { from: 'report', dated: 'createdAt', stages: countBy('reporterId') },
  reports_received: { from: 'report', dated: 'createdAt', stages: [matching({ reportedType: 'user' }), ...countBy('reportedEntityId')] },
  friend_requests_sent: { from: 'friendRequest', dated: 'createdAt', stages: countBy('senderId') },
  friend_requests_received: { from: 'friendRequest', dated: 'createdAt', stages: countBy('receiverId') },
  calls_initiated: { from: 'callSession', dated: 'startedAt', stages: countBy('initiatorId') },
  call_participations: { from: 'callParticipant', dated: 'joinedAt', stages: [...countBy('participantId'), ...SEATS_TO_PEOPLE] },
  most_referrals_via_affiliate: { from: 'affiliateRelation', dated: 'createdAt', stages: countBy('affiliateUserId') },
  most_referrals_via_sharelinks: { from: 'conversationShareLink', dated: 'createdAt', stages: sumBy('createdBy', 'currentUses') },
  most_contacts: { from: 'friendRequest', stages: CONTACTS },
  most_tracking_links_created: { from: 'trackingLink', dated: 'createdAt', stages: countBy('createdBy') },
  most_tracking_link_clicks: { from: 'trackingLink', dated: 'createdAt', stages: sumBy('createdBy', 'totalClicks') },
};

const MESSAGE_COUNT: Ranking = { from: 'message', dated: 'createdAt', stages: [matching({ deletedAt: null }), ...countBy('conversationId')] };
const MEMBER_COUNT: Ranking = { from: 'participant', stages: [matching({ isActive: true }), ...countBy('conversationId')] };

export const CONVERSATION_RANKINGS: Readonly<Record<string, Ranking>> = {
  message_count: MESSAGE_COUNT,
  messages: MESSAGE_COUNT,
  member_count: MEMBER_COUNT,
  members: MEMBER_COUNT,
  reaction_count: { from: 'reaction', dated: 'createdAt', stages: [...countBy('messageId'), ...throughMessage('conversationId')] },
  files_shared: { from: 'message', dated: 'createdAt', stages: [matching(MEDIA_MESSAGES), ...countBy('conversationId')] },
  call_count: { from: 'callSession', dated: 'startedAt', stages: countBy('conversationId') },
};

const MOST_REACTIONS: Ranking = { from: 'reaction', dated: 'createdAt', stages: countBy('messageId') };
const MOST_REPLIES: Ranking = { from: 'message', dated: 'createdAt', stages: countBy('replyToId') };

export const MESSAGE_RANKINGS: Readonly<Record<string, Ranking>> = {
  most_reactions: MOST_REACTIONS,
  reactions: MOST_REACTIONS,
  most_replies: MOST_REPLIES,
  replies: MOST_REPLIES,
  most_mentions: { from: 'mention', dated: 'mentionedAt', stages: countBy('messageId') },
};

type Aggregating = { readonly aggregateRaw: (args: { pipeline: Prisma.InputJsonValue[] }) => PromiseLike<unknown> };

/** Les premiers d'un classement, l'égalité départagée par l'identifiant : deux lectures rendent le même ordre. */
export async function readRanking(
  prisma: Pick<PrismaClient, Source>,
  ranking: Ranking,
  startDate: Date | null,
  limit: number,
): Promise<RankedCount[]> {
  const source: Aggregating = prisma[ranking.from];
  const rows = await source.aggregateRaw({
    pipeline: [
      ...(ranking.dated && startDate ? [matching({ [ranking.dated]: { $gte: { $date: startDate.toISOString() } } })] : []),
      ...ranking.stages,
      { $sort: { n: -1, _id: 1 } },
      { $limit: limit },
    ],
  }) as unknown as ReadonlyArray<{ readonly _id: { readonly $oid: string }; readonly n: number }>;
  return rows.map(({ _id, n }) => [_id.$oid, n]);
}
