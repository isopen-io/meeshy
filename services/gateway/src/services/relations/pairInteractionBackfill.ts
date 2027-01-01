/**
 * LE RATTRAPAGE HISTORIQUE DE `PairInteractionDay` (#14033) — au premier
 * déploiement l'agrégat est vide : les paires déjà actives n'ont ni série
 * hebdomadaire ni Connaissance automatique. Ce rattrapage reconstruit, par
 * SET et non par incrément, les douze dernières semaines (84 jours UTC
 * inclusifs) depuis les sources qui ont déjà compté en direct.
 *
 * - Fenêtre : `utcDayStart(now) - 83 j` à `now` inclus ; chaque source est
 *   datée par son propre champ (`createdAt`, `viewedAt`, `answeredAt`) et
 *   filtrée sur cette fenêtre, puis revérifiée à l'accumulation.
 * - Messages : mêmes règles que le direct (`recipients`, `messageSource
 *   === 'user'`, participants actifs de type `user`, agent officiel exclu) ;
 *   groupe : réponse et mentions seulement, dédupliquées.
 * - Réactions, vues, commentaires, reposts et appels décrochetés à deux :
 *   soi-même et identifiants nuls ignorés ; appel de groupe, manqué ou
 *   refusé ignoré. Une `Reaction` sur une ligne née masquée (`BORN_MASKED_AT`)
 *   ne compte pas, comme en direct (`ReactionService`) : la réaction ne
 *   rapproche pas la paire.
 * - Vues : le direct ne note que la PREMIÈRE vue explicite du post AFFICHÉ
 *   (`postReach.ts`, `isNewView`). Une `PostView` née d'un crédit
 *   d'engagement (`creditEngagedReaderView` : première réaction ou
 *   commentaire du lecteur) ou du crédit de la racine d'un repost
 *   (`creditRoot`) n'est pas une vue explicite : elle est reconnue à son
 *   horodatage — postérieure ou égale au premier engagement du même lecteur
 *   sur le même post, ou postérieure à la première vue d'un descendant
 *   dont elle est la racine — et ne compte pas. Une vue et un engagement
 *   dans la même milliseconde sont indécidables : le doute tranche contre
 *   la vue. Un engagement RETIRÉ avant le rattrapage ne laisse plus de
 *   trace : sa `PostView` compte alors comme une vue (surcomptage résiduel,
 *   indécidable depuis les seules sources — aucune marque n'est rangée).
 * - Écriture : un seul `upsert` SET par jour calculé, posant les 16
 *   compteurs reconstructibles et `expiresAt = day + 120 j` ; les deux
 *   `Share` prennent le MAXIMUM entre le recomputé (reposts) et le vivant
 *   (partage simple, sans ligne source : un SET le ferait retomber à 0 sur
 *   un jour mélangé). Une ligne déjà conforme n'est pas réécrite ; les
 *   lignes hors fenêtre et les jours sans source ne sont jamais touchés.
 *   Deux passes donnent le même état.
 * - Une paire dont l'un s'oppose à la Connaissance automatique, sans lien choisi,
 *   n'est pas reconstituée (#14682) : même règle que le direct, ses jours sont ignorés.
 * - `dryRun` : même calcul et même rapport, zéro écriture.
 * - Aucun contenu n'est lu ni stocké : seuls ids, dates, types et MIME.
 *
 * À jouer sur le staging ; en production SEULEMENT avec le feu vert du
 * porteur et une sauvegarde vérifiée (#9223).
 */
import { relationPairKey, relationSideOf } from '@meeshy/shared/types/relation';
import { addUtcDays, utcDayStart } from '@meeshy/shared/utils/iso-week';
import {
  PAIR_INTERACTION_NATURES,
  pairDayColumn,
  type PairInteractionNature,
  type PairInteractionSide,
} from '@meeshy/shared/utils/relation-interactions';
import { PAIR_INTERACTION_RETENTION_DAYS, optedOutWithoutChosenLink, type PairOppositionDb } from './pairInteractionRecorder.js';
import { recipients, type MessageInteraction } from './messageInteractions.js';
import { BORN_MASKED_SELECT, isBornMasked } from '../../socketio/maskedReaders.js';

export type PairInteractionBackfillOptions = {
  readonly dryRun: boolean;
  readonly now: Date;
  readonly batchSize?: number;
};

export type PairInteractionBackfillReport = {
  readonly scannedParSource: {
    readonly message: number;
    readonly reaction: number;
    readonly postReaction: number;
    readonly commentReaction: number;
    readonly postView: number;
    readonly postComment: number;
    readonly post: number;
    readonly callSession: number;
  };
  readonly joursÉcrits: number;
  readonly joursDéjàConformes: number;
  readonly ignorés: number;
};

type CounterColumn = `by${'Low' | 'High'}${Capitalize<PairInteractionNature>}`;

const COUNTER_COLUMNS: readonly CounterColumn[] = (['low', 'high'] as const).flatMap((side) =>
  PAIR_INTERACTION_NATURES.map((nature) => pairDayColumn(side, nature) as CounterColumn),
);

const DAY_SELECT: Record<string, boolean> = Object.fromEntries(
  [...COUNTER_COLUMNS, 'day', 'expiresAt'].map((column) => [column, true]),
);

type PageArgs = {
  readonly orderBy: { readonly id: 'asc' };
  readonly take: number;
  readonly cursor?: { readonly id: string };
  readonly skip?: number;
};

type Window = { readonly start: Date; readonly now: Date };

type MessageRow = {
  readonly id: string;
  readonly conversationId: string;
  readonly sender: { readonly userId: string | null } | null;
  readonly messageType: string;
  readonly messageSource: string | null;
  readonly encryptionMode: string | null;
  readonly storyReplyToId: string | null;
  readonly replyTo: { readonly sender: { readonly userId: string | null } | null } | null;
  readonly attachments: ReadonlyArray<{ readonly mimeType: string }>;
  readonly mentions: ReadonlyArray<{ readonly mentionedUserId: string }>;
  readonly conversation: {
    readonly type: string;
    readonly participants: ReadonlyArray<{
      readonly userId: string | null;
      readonly type: string;
      readonly isActive: boolean;
      readonly user: { readonly username: string; readonly role: string } | null;
    }>;
  } | null;
  readonly createdAt: Date;
};

type ReactionRow = {
  readonly id: string;
  readonly createdAt: Date;
  readonly participant: { readonly userId: string | null } | null;
  readonly message: {
    readonly sender: { readonly userId: string | null } | null;
    readonly userDeletions: ReadonlyArray<{ readonly userId: string }>;
  } | null;
};

type PostReactionRow = {
  readonly id: string;
  readonly postId: string;
  readonly userId: string;
  readonly createdAt: Date;
  readonly post: { readonly authorId: string } | null;
};

type CommentReactionRow = {
  readonly id: string;
  readonly userId: string;
  readonly createdAt: Date;
  readonly comment: { readonly authorId: string } | null;
};

type PostViewRow = {
  readonly id: string;
  readonly postId: string;
  readonly userId: string;
  readonly viewedAt: Date;
  readonly post: {
    readonly authorId: string;
    readonly repostOfId?: string | null;
    readonly originalRepostOfId?: string | null;
  } | null;
};

type PostCommentRow = {
  readonly id: string;
  readonly postId: string;
  readonly authorId: string;
  readonly createdAt: Date;
  readonly post: { readonly authorId: string } | null;
  readonly parent: { readonly authorId: string } | null;
};

type PostRow = {
  readonly id: string;
  readonly authorId: string;
  readonly createdAt: Date;
  readonly repostOfId: string | null;
  readonly repostOf: { readonly authorId: string } | null;
};

type CallSessionRow = { readonly id: string; readonly answeredAt: Date | null };

type ExistingDayRow = { readonly day: Date; readonly expiresAt: Date } & Readonly<Record<string, unknown>>;

export interface PairInteractionBackfillDb extends PairOppositionDb {
  readonly message: {
    findMany(args: PageArgs & {
      readonly where: { readonly createdAt: { readonly gte: Date; readonly lte: Date } };
      readonly select: {
        readonly id: true; readonly conversationId: true;
        readonly sender: { readonly select: { readonly userId: true } };
        readonly messageType: true; readonly messageSource: true; readonly encryptionMode: true;
        readonly storyReplyToId: true;
        readonly replyTo: { readonly select: { readonly sender: { readonly select: { readonly userId: true } } } };
        readonly attachments: { readonly select: { readonly mimeType: true } };
        readonly mentions: { readonly select: { readonly mentionedUserId: true } };
        readonly conversation: {
          readonly select: {
            readonly type: true;
            readonly participants: {
              readonly select: {
                readonly userId: true; readonly type: true; readonly isActive: true;
                readonly user: { readonly select: { readonly username: true; readonly role: true } };
              };
            };
          };
        };
        readonly createdAt: true;
      };
    }): PromiseLike<ReadonlyArray<MessageRow>>;
  };
  readonly reaction: {
    findMany(args: PageArgs & {
      readonly where: { readonly createdAt: { readonly gte: Date; readonly lte: Date } };
      readonly select: {
        readonly id: true; readonly createdAt: true;
        readonly participant: { readonly select: { readonly userId: true } };
        readonly message: {
          readonly select: {
            readonly sender: { readonly select: { readonly userId: true } };
            readonly userDeletions: { readonly where: { readonly deletedAt: Date }; readonly select: { readonly userId: true } };
          };
        };
      };
    }): PromiseLike<ReadonlyArray<ReactionRow>>;
  };
  readonly postReaction: {
    findMany(args: PageArgs & {
      readonly where: { readonly createdAt: { readonly gte: Date; readonly lte: Date } };
      readonly select: {
        readonly id: true; readonly postId: true; readonly userId: true; readonly createdAt: true;
        readonly post: { readonly select: { readonly authorId: true } };
      };
    }): PromiseLike<ReadonlyArray<PostReactionRow>>;
  };
  readonly commentReaction: {
    findMany(args: PageArgs & {
      readonly where: { readonly createdAt: { readonly gte: Date; readonly lte: Date } };
      readonly select: {
        readonly id: true; readonly userId: true; readonly createdAt: true;
        readonly comment: { readonly select: { readonly authorId: true } };
      };
    }): PromiseLike<ReadonlyArray<CommentReactionRow>>;
  };
  readonly postView: {
    findMany(args: PageArgs & {
      readonly where: { readonly viewedAt: { readonly gte: Date; readonly lte: Date } };
      readonly select: {
        readonly id: true; readonly postId: true; readonly userId: true; readonly viewedAt: true;
        readonly post: {
          readonly select: { readonly authorId: true; readonly repostOfId: true; readonly originalRepostOfId: true };
        };
      };
    }): PromiseLike<ReadonlyArray<PostViewRow>>;
  };
  readonly postComment: {
    findMany(args: PageArgs & {
      readonly where: { readonly createdAt: { readonly gte: Date; readonly lte: Date } };
      readonly select: {
        readonly id: true; readonly postId: true; readonly authorId: true; readonly createdAt: true;
        readonly post: { readonly select: { readonly authorId: true } };
        readonly parent: { readonly select: { readonly authorId: true } };
      };
    }): PromiseLike<ReadonlyArray<PostCommentRow>>;
  };
  readonly post: {
    findMany(args: PageArgs & {
      readonly where: { readonly createdAt: { readonly gte: Date; readonly lte: Date } };
      readonly select: {
        readonly id: true; readonly authorId: true; readonly createdAt: true; readonly repostOfId: true;
        readonly repostOf: { readonly select: { readonly authorId: true } };
      };
    }): PromiseLike<ReadonlyArray<PostRow>>;
  };
  readonly callSession: {
    findMany(args: PageArgs & {
      readonly where: { readonly answeredAt: { readonly gte: Date; readonly lte: Date } };
      readonly select: { readonly id: true; readonly answeredAt: true };
    }): PromiseLike<ReadonlyArray<CallSessionRow>>;
  };
  readonly callParticipant: {
    findMany(args: {
      readonly where: { readonly callSessionId: string };
      readonly select: { readonly participant: { readonly select: { readonly userId: true } } };
    }): PromiseLike<ReadonlyArray<{ readonly participant: { readonly userId: string | null } | null }>>;
  };
  readonly pairInteractionDay: {
    findMany(args: {
      readonly where: { readonly userLowId: string; readonly userHighId: string };
      readonly select: Record<string, boolean>;
    }): PromiseLike<ReadonlyArray<ExistingDayRow>>;
    upsert(args: {
      readonly where: {
        readonly userLowId_userHighId_day: { readonly userLowId: string; readonly userHighId: string; readonly day: Date };
      };
      readonly create: {
        readonly userLowId: string; readonly userHighId: string; readonly day: Date; readonly expiresAt: Date;
      } & Record<CounterColumn, number>;
      readonly update: { readonly expiresAt: Date } & Record<CounterColumn, number>;
    }): PromiseLike<unknown>;
  };
}

type DayEntry = {
  readonly userLowId: string;
  readonly userHighId: string;
  readonly day: Date;
  readonly counters: Record<CounterColumn, number>;
};

const zeroCounters = (): Record<CounterColumn, number> => {
  const counters = {} as Record<CounterColumn, number>;
  for (const column of COUNTER_COLUMNS) counters[column] = 0;
  return counters;
};

const createAccumulator = (window: Window) => {
  const entries = new Map<string, DayEntry>();
  const add = (
    actorId: string | null | undefined,
    otherId: string | null | undefined,
    nature: PairInteractionNature,
    at: Date,
  ): boolean => {
    if (!actorId || !otherId || actorId === otherId || at < window.start || at > window.now) return false;
    const pair = relationPairKey(actorId, otherId);
    const side = relationSideOf(pair, actorId);
    if (!side) return false;
    const day = utcDayStart(at);
    const key = `${pair.userLowId}\0${pair.userHighId}\0${day.getTime()}`;
    const entry = entries.get(key) ?? {
      ...pair, day, counters: zeroCounters(),
    };
    if (!entries.has(key)) entries.set(key, entry);
    entry.counters[pairDayColumn(side as PairInteractionSide, nature) as CounterColumn] += 1;
    return true;
  };
  return { entries, add };
};

type ScanResult = { readonly scanned: number; readonly ignored: number };

async function scanSource<T extends { readonly id: string }>(
  fetchPage: (cursor: string | null) => PromiseLike<ReadonlyArray<T>>,
  take: number,
  handle: (row: T) => boolean | PromiseLike<boolean>,
): Promise<ScanResult> {
  let scanned = 0;
  let ignored = 0;
  let cursor: string | null = null;
  for (;;) {
    const rows = await fetchPage(cursor);
    for (const row of rows) {
      scanned += 1;
      if (!(await handle(row))) ignored += 1;
    }
    if (rows.length < take) return { scanned, ignored };
    cursor = rows[rows.length - 1].id;
  }
}

const pageArgs = (cursor: string | null, take: number): PageArgs => ({
  orderBy: { id: 'asc' },
  take,
  ...(cursor === null ? {} : { cursor: { id: cursor }, skip: 1 }),
});

const dateWindow = (window: Window) => ({ gte: window.start, lte: window.now });

async function scanMessages(
  db: PairInteractionBackfillDb, accumulator: ReturnType<typeof createAccumulator>, window: Window, take: number,
): Promise<ScanResult> {
  return scanSource(
    (cursor) => db.message.findMany({
      ...pageArgs(cursor, take),
      where: { createdAt: dateWindow(window) },
      select: {
        id: true, conversationId: true,
        sender: { select: { userId: true } },
        messageType: true, messageSource: true, encryptionMode: true, storyReplyToId: true,
        replyTo: { select: { sender: { select: { userId: true } } } },
        attachments: { select: { mimeType: true } },
        mentions: { select: { mentionedUserId: true } },
        conversation: {
          select: {
            type: true,
            participants: {
              select: {
                userId: true, type: true, isActive: true,
                user: { select: { username: true, role: true } },
              },
            },
          },
        },
        createdAt: true,
      },
    }),
    take,
    (row) => {
      if (row.messageSource !== 'user') return false;
      const senderId = row.sender?.userId;
      const conversation = row.conversation;
      if (!senderId || !conversation) return false;
      const interaction: MessageInteraction = {
        conversationId: row.conversationId,
        senderUserId: senderId,
        messageSource: row.messageSource,
        messageType: row.messageType,
        encryptionMode: row.encryptionMode,
        attachmentMimeTypes: row.attachments.map((attachment) => attachment.mimeType),
        replyToAuthorUserId: row.replyTo?.sender?.userId ?? null,
        isStoryReply: Boolean(row.storyReplyToId),
        mentionedUserIds: row.mentions.map((mention) => mention.mentionedUserId),
        at: row.createdAt,
      };
      const participants = conversation.participants.filter((p) => p.isActive && p.type === 'user');
      let counted = false;
      for (const { otherId, nature } of recipients(interaction, { type: conversation.type, participants }, senderId)) {
        if (accumulator.add(senderId, otherId, nature, row.createdAt)) counted = true;
      }
      return counted;
    },
  );
}

async function scanReactions(
  db: PairInteractionBackfillDb, accumulator: ReturnType<typeof createAccumulator>, window: Window, take: number,
): Promise<ScanResult> {
  return scanSource(
    (cursor) => db.reaction.findMany({
      ...pageArgs(cursor, take),
      where: { createdAt: dateWindow(window) },
      select: {
        id: true, createdAt: true,
        participant: { select: { userId: true } },
        message: { select: { sender: { select: { userId: true } }, ...BORN_MASKED_SELECT } },
      },
    }),
    take,
    (row) => {
      // Parité avec le direct : sur une ligne née masquée, la réaction ne
      // rapproche pas la paire. `BORN_MASKED_SELECT` n'a ramené que les
      // masques à l'époque ; une « supprimer pour moi » ultérieure ne bloque
      // pas, exactement comme `isBornMasked` en direct.
      if (isBornMasked(row.message)) return false;
      return accumulator.add(row.participant?.userId, row.message?.sender?.userId, 'reaction', row.createdAt);
    },
  );
}

/** Premier engagement (réaction ou commentaire) d'un lecteur sur un post, en ms. */
type FirstEngagements = Map<string, number>;

const engagementKey = (postId: string, userId: string): string => `${postId}\0${userId}`;

const noteFirstEngagement = (first: FirstEngagements, postId: string, userId: string, at: Date): void => {
  const key = engagementKey(postId, userId);
  const previous = first.get(key);
  if (previous === undefined || at.getTime() < previous) first.set(key, at.getTime());
};

async function scanPostReactions(
  db: PairInteractionBackfillDb, accumulator: ReturnType<typeof createAccumulator>, window: Window, take: number,
  firstEngagements: FirstEngagements,
): Promise<ScanResult> {
  return scanSource(
    (cursor) => db.postReaction.findMany({
      ...pageArgs(cursor, take),
      where: { createdAt: dateWindow(window) },
      select: { id: true, postId: true, userId: true, createdAt: true, post: { select: { authorId: true } } },
    }),
    take,
    (row) => {
      // `creditEngagedReaderView` ne crédite jamais l'auteur : son engagement
      // ne peut pas avoir créé de `PostView`.
      if (row.post?.authorId !== row.userId) noteFirstEngagement(firstEngagements, row.postId, row.userId, row.createdAt);
      return accumulator.add(row.userId, row.post?.authorId, 'reaction', row.createdAt);
    },
  );
}

async function scanCommentReactions(
  db: PairInteractionBackfillDb, accumulator: ReturnType<typeof createAccumulator>, window: Window, take: number,
): Promise<ScanResult> {
  return scanSource(
    (cursor) => db.commentReaction.findMany({
      ...pageArgs(cursor, take),
      where: { createdAt: dateWindow(window) },
      select: { id: true, userId: true, createdAt: true, comment: { select: { authorId: true } } },
    }),
    take,
    (row) => accumulator.add(row.userId, row.comment?.authorId, 'reaction', row.createdAt),
  );
}

/** Une `PostView` née d'un engagement : créée APRÈS (ou dans la ms de) le premier geste. */
const isEngagedView = (row: PostViewRow, firstEngagements: FirstEngagements): boolean => {
  if (!row.postId) return false;
  const first = firstEngagements.get(engagementKey(row.postId, row.userId));
  return first !== undefined && row.viewedAt.getTime() >= first;
};

const rootOf = (row: PostViewRow): string | null => row.post?.originalRepostOfId ?? row.post?.repostOfId ?? null;

/**
 * Première vue d'un descendant, par lecteur et par racine (en ms) — toute
 * vue, explicite ou créditée : si la racine a été vue APRÈS un descendant,
 * sa ligne n'a pu naître que du crédit de racine (`creditRoot`, posé à
 * chaque vue du descendant) ; une vue directe de la racine la précède.
 */
const firstDescendantView = (rows: ReadonlyArray<PostViewRow>): Map<string, number> => {
  const first = new Map<string, number>();
  for (const row of rows) {
    const root = rootOf(row);
    if (!root || root === row.postId) continue;
    const key = `${row.userId}\0${root}`;
    const previous = first.get(key);
    if (previous === undefined || row.viewedAt.getTime() < previous) first.set(key, row.viewedAt.getTime());
  }
  return first;
};

async function scanPostViews(
  db: PairInteractionBackfillDb, accumulator: ReturnType<typeof createAccumulator>, window: Window, take: number,
  firstEngagements: FirstEngagements,
): Promise<ScanResult> {
  const rows: PostViewRow[] = [];
  const collected = await scanSource(
    (cursor) => db.postView.findMany({
      ...pageArgs(cursor, take),
      where: { viewedAt: dateWindow(window) },
      select: {
        id: true, postId: true, userId: true, viewedAt: true,
        post: { select: { authorId: true, repostOfId: true, originalRepostOfId: true } },
      },
    }),
    take,
    (row) => { rows.push(row); return true; },
  );
  const descendants = firstDescendantView(rows);
  let ignored = 0;
  for (const row of rows) {
    // Crédit d'engagement : la réaction / le commentaire compte, la vue non.
    if (isEngagedView(row, firstEngagements)) { ignored += 1; continue; }
    // Crédit de racine : la vue du repost compte envers son auteur, pas celle
    // de la racine envers le sien. Une racine vue AVANT tout descendant est
    // une vue explicite et compte.
    const descendantAt = descendants.get(`${row.userId}\0${row.postId}`);
    if (descendantAt !== undefined && descendantAt <= row.viewedAt.getTime()) { ignored += 1; continue; }
    if (!accumulator.add(row.userId, row.post?.authorId, 'postView', row.viewedAt)) ignored += 1;
  }
  return { scanned: collected.scanned, ignored };
}

async function scanPostComments(
  db: PairInteractionBackfillDb, accumulator: ReturnType<typeof createAccumulator>, window: Window, take: number,
  firstEngagements: FirstEngagements,
): Promise<ScanResult> {
  return scanSource(
    (cursor) => db.postComment.findMany({
      ...pageArgs(cursor, take),
      where: { createdAt: dateWindow(window) },
      select: {
        id: true, postId: true, authorId: true, createdAt: true,
        post: { select: { authorId: true } },
        parent: { select: { authorId: true } },
      },
    }),
    take,
    (row) => {
      if (row.post?.authorId !== row.authorId) {
        noteFirstEngagement(firstEngagements, row.postId, row.authorId, row.createdAt);
      }
      const targets = [...new Set([row.post?.authorId, row.parent?.authorId].filter(
        (id): id is string => typeof id === 'string' && id.length > 0,
      ))];
      let counted = false;
      for (const target of targets) {
        if (accumulator.add(row.authorId, target, 'comment', row.createdAt)) counted = true;
      }
      return counted;
    },
  );
}

async function scanReposts(
  db: PairInteractionBackfillDb, accumulator: ReturnType<typeof createAccumulator>, window: Window, take: number,
): Promise<ScanResult> {
  return scanSource(
    (cursor) => db.post.findMany({
      ...pageArgs(cursor, take),
      where: { createdAt: dateWindow(window) },
      select: {
        id: true, authorId: true, createdAt: true, repostOfId: true,
        repostOf: { select: { authorId: true } },
      },
    }),
    take,
    (row) => (row.repostOfId && row.repostOf
      ? accumulator.add(row.authorId, row.repostOf.authorId, 'share', row.createdAt)
      : false),
  );
}

async function scanCalls(
  db: PairInteractionBackfillDb, accumulator: ReturnType<typeof createAccumulator>, window: Window, take: number,
): Promise<ScanResult> {
  return scanSource(
    (cursor) => db.callSession.findMany({
      ...pageArgs(cursor, take),
      where: { answeredAt: dateWindow(window) },
      select: { id: true, answeredAt: true },
    }),
    take,
    async (row) => {
      if (!row.answeredAt) return false;
      const rows = await db.callParticipant.findMany({
        where: { callSessionId: row.id },
        select: { participant: { select: { userId: true } } },
      });
      const users = [...new Set(rows.map((r) => r.participant?.userId).filter((id): id is string => Boolean(id)))];
      if (users.length !== 2) return false;
      let counted = false;
      if (accumulator.add(users[0], users[1], 'call', row.answeredAt)) counted = true;
      if (accumulator.add(users[1], users[0], 'call', row.answeredAt)) counted = true;
      return counted;
    },
  );
}

const counterValue = (row: ExistingDayRow, column: CounterColumn): number => {
  const value = row[column];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
};

const isConforming = (row: ExistingDayRow, entry: DayEntry): boolean =>
  row.expiresAt.getTime() === addUtcDays(entry.day, PAIR_INTERACTION_RETENTION_DAYS).getTime()
  && COUNTER_COLUMNS.every((column) => counterValue(row, column) === entry.counters[column]);

/**
 * Les `Share` ne se reconstruisent que depuis les reposts ; le partage
 * SIMPLE n'a pas de ligne source et vit en direct. Un SET à la valeur
 * recomputée ferait retomber son compteur vivant à 0 sur un jour mélangé,
 * sans passe pour le restaurer : on pose donc le MAXIMUM des deux.
 */
const withLiveShares = (entry: DayEntry, existing: ExistingDayRow | undefined): DayEntry => {
  if (!existing) return entry;
  return {
    ...entry,
    counters: {
      ...entry.counters,
      byLowShare: Math.max(entry.counters.byLowShare, counterValue(existing, 'byLowShare')),
      byHighShare: Math.max(entry.counters.byHighShare, counterValue(existing, 'byHighShare')),
    },
  };
};

async function writeDays(
  db: PairInteractionBackfillDb, entries: ReadonlyArray<DayEntry>, dryRun: boolean,
): Promise<{ readonly joursÉcrits: number; readonly joursDéjàConformes: number; readonly joursOpposés: number }> {
  const opposed = new Map<string, boolean>();
  const isOpposed = async ({ userLowId, userHighId }: DayEntry): Promise<boolean> => {
    const key = `${userLowId}|${userHighId}`;
    const known = opposed.get(key) ?? (await optedOutWithoutChosenLink(db, { userLowId, userHighId }));
    opposed.set(key, known);
    return known;
  };
  let joursOpposés = 0;
  const sorted = [...entries].sort((a, b) =>
    a.userLowId.localeCompare(b.userLowId) || a.userHighId.localeCompare(b.userHighId) || a.day.getTime() - b.day.getTime());
  let joursÉcrits = 0;
  let joursDéjàConformes = 0;
  for (const entry of sorted) {
    if (await isOpposed(entry)) {
      joursOpposés += 1;
      continue;
    }
    const existing = await db.pairInteractionDay.findMany({
      where: { userLowId: entry.userLowId, userHighId: entry.userHighId },
      select: DAY_SELECT,
    });
    const match = existing.find((row) => row.day.getTime() === entry.day.getTime());
    const effective = withLiveShares(entry, match);
    if (match && isConforming(match, effective)) {
      joursDéjàConformes += 1;
      continue;
    }
    joursÉcrits += 1;
    if (dryRun) continue;
    const expiresAt = addUtcDays(entry.day, PAIR_INTERACTION_RETENTION_DAYS);
    await db.pairInteractionDay.upsert({
      where: { userLowId_userHighId_day: { userLowId: entry.userLowId, userHighId: entry.userHighId, day: entry.day } },
      create: { userLowId: entry.userLowId, userHighId: entry.userHighId, day: entry.day, expiresAt, ...effective.counters },
      update: { expiresAt, ...effective.counters },
    });
  }
  return { joursÉcrits, joursDéjàConformes, joursOpposés };
}

export async function backfillPairInteractionDays(
  db: PairInteractionBackfillDb,
  options: PairInteractionBackfillOptions,
): Promise<PairInteractionBackfillReport> {
  const take = options.batchSize ?? 200;
  const window: Window = { start: addUtcDays(utcDayStart(options.now), -83), now: options.now };
  const accumulator = createAccumulator(window);

  const scannedParSource: Record<string, number> = {
    message: 0, reaction: 0, postReaction: 0, commentReaction: 0,
    postView: 0, postComment: 0, post: 0, callSession: 0,
  };
  let ignorés = 0;
  // Les engagements d'abord : `scanPostViews` les lit pour écarter les vues
  // créditée par une réaction / un commentaire (et le crédit de racine).
  const firstEngagements: FirstEngagements = new Map();
  const scanners: ReadonlyArray<readonly [string, () => Promise<ScanResult>]> = [
    ['message', () => scanMessages(db, accumulator, window, take)],
    ['reaction', () => scanReactions(db, accumulator, window, take)],
    ['postReaction', () => scanPostReactions(db, accumulator, window, take, firstEngagements)],
    ['commentReaction', () => scanCommentReactions(db, accumulator, window, take)],
    ['postComment', () => scanPostComments(db, accumulator, window, take, firstEngagements)],
    ['postView', () => scanPostViews(db, accumulator, window, take, firstEngagements)],
    ['post', () => scanReposts(db, accumulator, window, take)],
    ['callSession', () => scanCalls(db, accumulator, window, take)],
  ];
  for (const [source, scan] of scanners) {
    const result = await scan();
    scannedParSource[source] = result.scanned;
    ignorés += result.ignored;
  }

  const written = await writeDays(db, [...accumulator.entries.values()], options.dryRun);
  return {
    scannedParSource: {
      message: scannedParSource.message,
      reaction: scannedParSource.reaction,
      postReaction: scannedParSource.postReaction,
      commentReaction: scannedParSource.commentReaction,
      postView: scannedParSource.postView,
      postComment: scannedParSource.postComment,
      post: scannedParSource.post,
      callSession: scannedParSource.callSession,
    },
    joursÉcrits: written.joursÉcrits,
    joursDéjàConformes: written.joursDéjàConformes,
    ignorés: ignorés + written.joursOpposés,
  };
}
