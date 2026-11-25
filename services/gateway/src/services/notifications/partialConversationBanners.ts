import { notificationLogger } from '../../utils/logger-enhanced';
import type { RetractedNotification } from './retractedNotifications';

/**
 * Les types dont la bannière Android est GROUPÉE sous l'index de sa
 * conversation : un arrivage de message remplace la précédente du fil. Miroir
 * de `ConversationIndexedNotifications` (`apps/android/.../NotificationRevocation.kt`).
 */
export const CONVERSATION_BANNER_TYPES: readonly string[] = ['new_message', 'message_reply'];

/** userId → conversations où une bannière de message reste non lue après le retrait. */
export type PartialConversationBanners = ReadonlyMap<string, ReadonlySet<string>>;

/** La seule surface de Prisma que ce calcul touche — un double de test l'observe sans monter Mongo. */
export interface NotificationBannerLedger {
  $runCommandRaw(command: Record<string, unknown>): Promise<unknown>;
}

/**
 * Plafond des couples (destinataire, conversation) relus. Au-delà, les couples
 * manquants retombent sur le retrait par conversation, le comportement d'avant.
 */
const MAX_PAIRS = 1000;

const OBJECT_ID = /^[0-9a-f]{24}$/i;

type Pair = { readonly userId: string; readonly conversationId: string };

type RawAggregate = {
  readonly cursor?: {
    readonly firstBatch?: ReadonlyArray<{
      readonly _id?: { readonly userId?: unknown; readonly conversationId?: unknown };
    }>;
  };
};

function bannerPairsOf(revoked: readonly RetractedNotification[]): Pair[] {
  return revoked.flatMap((row) =>
    row.pushSent === true &&
    OBJECT_ID.test(row.userId) &&
    typeof row.conversationId === 'string' &&
    row.conversationId !== '' &&
    typeof row.type === 'string' &&
    CONVERSATION_BANNER_TYPES.includes(row.type)
      ? [{ userId: row.userId, conversationId: row.conversationId }]
      : []
  );
}

function idOf(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const oid = (value as { readonly $oid?: unknown }).$oid;
    return typeof oid === 'string' ? oid : null;
  }
  return null;
}

const pairKey = (pair: Pair): string => `${pair.userId}:${pair.conversationId}`;

function toPartialMap(found: readonly Pair[], asked: readonly Pair[]): PartialConversationBanners {
  const askedKeys = new Set(asked.map(pairKey));
  return found
    .filter((pair) => askedKeys.has(pairKey(pair)))
    .reduce((map, pair) => {
      const current = map.get(pair.userId) ?? new Set<string>();
      return new Map(map).set(pair.userId, new Set([...current, pair.conversationId]));
    }, new Map<string, ReadonlySet<string>>());
}

/**
 * Pour chaque destinataire, les conversations dont le retrait ne couvre PAS
 * toutes les bannières de message : il y reste, non lue et poussée, une ligne
 * `new_message` / `message_reply` hors des lignes retirées. Bloquer B dans un
 * groupe laisse ainsi chez A la bannière du message de C (#19138).
 *
 * UNE commande pour tout le lot. Ne lève jamais : une panne rend une carte
 * vide, et le client retire alors par conversation, comme avant ce calcul.
 */
export async function partialConversationBanners(
  ledger: NotificationBannerLedger,
  revoked: readonly RetractedNotification[]
): Promise<PartialConversationBanners> {
  const asked = bannerPairsOf(revoked);
  if (asked.length === 0) return new Map();

  const userIds = [...new Set(asked.map((pair) => pair.userId))];
  const conversationIds = [...new Set(asked.map((pair) => pair.conversationId))];
  const retractedIds = [...new Set(revoked.map((row) => row.id).filter((id) => OBJECT_ID.test(id)))];

  try {
    const raw = (await ledger.$runCommandRaw({
      aggregate: 'Notification',
      pipeline: [
        {
          $match: {
            userId: { $in: userIds.map((id) => ({ $oid: id })) },
            type: { $in: [...CONVERSATION_BANNER_TYPES] },
            isRead: false,
            'delivery.pushSent': true,
            'context.conversationId': { $in: conversationIds },
            _id: { $nin: retractedIds.map((id) => ({ $oid: id })) },
          },
        },
        { $group: { _id: { userId: '$userId', conversationId: '$context.conversationId' } } },
        { $limit: MAX_PAIRS },
      ],
      cursor: { batchSize: MAX_PAIRS },
    })) as RawAggregate | undefined;

    const found = (raw?.cursor?.firstBatch ?? []).flatMap((entry) => {
      const userId = idOf(entry._id?.userId);
      const conversationId = entry._id?.conversationId;
      return userId && typeof conversationId === 'string' ? [{ userId, conversationId }] : [];
    });
    return toPartialMap(found, asked);
  } catch (error) {
    notificationLogger.warn('partial conversation banners lookup failed — revocation falls back to conversation grain', {
      error: error instanceof Error ? error.message : String(error),
    });
    return new Map();
  }
}
