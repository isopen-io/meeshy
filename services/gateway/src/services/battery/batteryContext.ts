/**
 * « EN CONVERSATION » avec l'émetteur (#14147, spec § 5) — les trois faits que la passerelle
 * lit pour chaque lecteur : la conversation directe ouverte au premier plan, l'heure du dernier
 * échange, et la réponse que l'émetteur doit encore (le dernier message est du lecteur, depuis
 * moins de 24 h). La décision elle-même reste à `batteryReaderInConversation` (shared).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { directConversationIdsOf } from '../conversations/directPair';
import type { BatteryContextReader, BatteryReaderContext } from './batteryRelay';

const AWAITING_REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

const NOTHING: BatteryReaderContext = { roomOpen: false, lastExchangeAt: null, awaitingReply: false };

export type BatteryContextDb = Pick<PrismaClient, 'conversation' | 'participant' | 'message'>;

export type BatteryContextDeps = {
  readonly prisma: BatteryContextDb;
  /**
   * « Ce lecteur tient-il ouverte l'UNE de ces conversations ? » — PLURIELLE et
   * asynchrone depuis #23599 : le registre des regards se lit sur la grappe, et
   * une lecture répond pour tous les identifiants à la fois. Ne rejette pas.
   */
  readonly isViewing: (userId: string, conversationIds: readonly string[]) => Promise<boolean>;
};

async function contextOf(deps: BatteryContextDeps, params: { readonly emitterId: string; readonly readerId: string; readonly now: Date }): Promise<BatteryReaderContext> {
  const ids = await directConversationIdsOf(deps.prisma, { userId: params.readerId, peerId: params.emitterId });
  if (ids.length === 0) return NOTHING;
  // La lecture des regards part AVEC les deux lectures de base, pas après
  // elles (#23599) : c'est une lecture de grappe, donc une attente réseau, et
  // la sérialiser ajouterait sa latence à celle d'un chemin de notification
  // déjà sur le trajet d'un éventail.
  const [mine, last, roomOpen] = await Promise.all([
    deps.prisma.participant.findMany({
      where: { conversationId: { in: [...ids] }, userId: params.readerId, isActive: true },
      select: { id: true },
    } as never) as Promise<ReadonlyArray<{ readonly id: string }>>,
    deps.prisma.message.findFirst({
      where: { conversationId: { in: [...ids] }, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { senderId: true, createdAt: true },
    } as never) as Promise<{ readonly senderId: string | null; readonly createdAt: Date } | null>,
    // LE `.catch` EST ICI, et non au-dessus (#23599, constat d'audit). Le
    // `catch` de `batteryContextReaderOf` rend `NOTHING` pour les TROIS
    // champs : un rejet de la sonde y emporterait `lastExchangeAt` et
    // `awaitingReply`, deux faits qu'elle n'a pas calculés. La sonde est
    // documentée « ne rejette pas » — pratiquement vrai, structurellement non
    // garanti (son `io.in` n'est pas gardé synchroniquement) — et une garde
    // dont la doctrine du dépôt est « un verdict ne couvre que les issues
    // qu'une promesse A » se pose, elle ne se déduit pas d'un doc-comment.
    deps.isViewing(params.readerId, ids).catch(() => false),
  ]);
  if (last === null) return { ...NOTHING, roomOpen };
  const fromReader = mine.some((row) => row.id === last.senderId);
  const fresh = params.now.getTime() - last.createdAt.getTime() < AWAITING_REPLY_WINDOW_MS;
  return { roomOpen, lastExchangeAt: last.createdAt.toISOString(), awaitingReply: fromReader && fresh };
}

export function batteryContextReaderOf(deps: BatteryContextDeps): BatteryContextReader {
  return async ({ emitterId, readerIds, now }) => {
    const entries = await Promise.all(
      readerIds.map(async (readerId) => [readerId, await contextOf(deps, { emitterId, readerId, now }).catch(() => NOTHING)] as const),
    );
    return new Map(entries);
  };
}
