/**
 * L'HORLOGE D'UNE CONVERSATION POUR SON SEUL AUTEUR (#26042).
 *
 * Une ligne née masquée à l'autre (`socketio/maskedReaders.ts`) n'écrit RIEN sur `Conversation` : ni `lastMessageAt`, ni
 * `lastActivityAt`, ni `lastReaction*`, ni `firstMessageSentAt`, donc pas non plus `updatedAt`. L'autre lit cette ligne
 * partagée : son rang, sa page, son delta diraient qu'un message est né. Ce que la ligne avance chez son auteur vit ici,
 * dans `OwnConversationClock`, et se fond dans les lignes qu'on lui sert.
 *
 * Écriture et lecture best-effort : une panne rend à l'auteur le rang partagé, jamais à l'autre celui de l'auteur.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { idParts } from '../../utils/read-by-ids';

const logger = enhancedLogger.child({ module: 'OwnClock' });

type ClockPrisma = Pick<PrismaClient, 'ownConversationClock'>;

export type OwnClock = {
  readonly userId: string;
  readonly conversationId: string;
  readonly lineAt: Date | null;
  readonly activityAt: Date | null;
  readonly reactionAt: Date | null;
  readonly reactionId: string | null;
  readonly updatedAt: Date;
};
export type OwnClocks = ReadonlyMap<string, OwnClock>;

export const NO_OWN_CLOCKS: OwnClocks = new Map();

const CLOCK_SELECT = { userId: true, conversationId: true, lineAt: true, activityAt: true, reactionAt: true, reactionId: true, updatedAt: true } as const;

const clockId = (userId: string, conversationId: string): string => `${userId}:${conversationId}`;

type OwnMoment = Partial<Pick<OwnClock, 'lineAt' | 'activityAt' | 'reactionAt' | 'reactionId' | 'updatedAt'>>;

/**
 * Avance l'horloge de `userId`. Sans compte (invité), il n'y a pas d'horloge à tenir. Sans moment à écrire, `updatedAt`
 * se donne : `@updatedAt` ne se pose pas sur une mise à jour vide.
 */
export async function advanceOwnClock(
  prisma: ClockPrisma,
  { userId, conversationId, ...moment }: { readonly userId: string | null; readonly conversationId: string } & OwnMoment,
): Promise<void> {
  if (!userId) return;
  const id = clockId(userId, conversationId);
  const write = () => prisma.ownConversationClock.upsert({ where: { id }, create: { id, userId, conversationId, ...moment }, update: moment });
  try {
    await write().catch((error: unknown) => {
      if ((error as { code?: unknown } | null)?.code !== 'P2002') throw error;
      return write();
    });
  } catch (error) {
    logger.warn('own clock not advanced', { conversationId, error });
  }
}

/** Recule l'horloge de `userId` à sa dernière ligne restante, si elle existe. */
export async function rewindOwnLine(prisma: ClockPrisma, { userId, conversationId, lineAt }: Pick<OwnClock, 'conversationId' | 'lineAt'> & { readonly userId: string | null }): Promise<void> {
  if (!userId) return;
  try {
    await prisma.ownConversationClock.updateMany({ where: { id: clockId(userId, conversationId) }, data: { lineAt } });
  } catch (error) {
    logger.warn('own clock not rewound', { conversationId, error });
  }
}

/** La réaction retirée ne se lit plus chez elle, comme `forgetLastReaction` pour la ligne partagée. */
export async function forgetOwnReaction(prisma: ClockPrisma, { userId, conversationId, reactionId }: { readonly userId: string | null | undefined; readonly conversationId: string; readonly reactionId: string }): Promise<void> {
  if (!userId) return;
  try {
    await prisma.ownConversationClock.updateMany({ where: { id: clockId(userId, conversationId), reactionId }, data: { reactionId: null } });
  } catch (error) {
    logger.warn('own reaction not forgotten', { conversationId, error });
  }
}

async function clocksWhere(prisma: ClockPrisma, id: { readonly in: string[] } | { readonly gte: string; readonly lt: string }): Promise<readonly OwnClock[]> {
  try {
    return await prisma.ownConversationClock.findMany({ where: { id }, select: CLOCK_SELECT });
  } catch (error) {
    logger.warn('own clocks unreadable — shared ranks served', { error });
    return [];
  }
}

/** Les horloges de `userId`, presque toujours aucune. `;` suit `:` : la plage couvre exactement son préfixe. */
export async function loadOwnClocks(prisma: ClockPrisma, userId: string | null | undefined): Promise<OwnClocks> {
  if (!userId) return NO_OWN_CLOCKS;
  return new Map((await clocksWhere(prisma, { gte: `${userId}:`, lt: `${userId};` })).map((clock) => [clock.conversationId, clock]));
}

/** Les horloges de CETTE conversation, par `User.id`. */
export async function loadClocksOfReaders(prisma: ClockPrisma, conversationId: string, userIds: readonly string[]): Promise<ReadonlyMap<string, OwnClock>> {
  if (userIds.length === 0) return new Map();
  const clocks = await clocksWhere(prisma, { in: userIds.map((userId) => clockId(userId, conversationId)) });
  return new Map(clocks.map((clock) => [clock.userId, clock]));
}

/** Celles de ces conversations : une part de la liste ne compare que les siennes (`read-by-ids.ts`). */
export const clocksAmong = (clocks: OwnClocks, conversationIds: readonly string[]): OwnClocks =>
  new Map(conversationIds.flatMap((id) => {
    const clock = clocks.get(id);
    return clock ? [[id, clock] as const] : [];
  }));

const later = (a: Date | null | undefined, b: Date | null | undefined): Date | null => (a && b ? (a >= b ? a : b) : a ?? b ?? null);

type ClockedRow = {
  readonly lastMessageAt?: Date | null;
  readonly lastActivityAt?: Date | null;
  readonly lastReactionAt?: Date | null;
  readonly lastReactionId?: string | null;
  readonly updatedAt?: Date | null;
};

/** La ligne telle que l'auteur la voit : chaque colonne PRÉSENTE prend la plus tardive des deux horloges. */
export function withOwnClock<T extends object>(row: T, clock: OwnClock | undefined): T {
  if (!clock) return row;
  const { lastMessageAt, lastActivityAt, lastReactionAt, updatedAt } = row as ClockedRow;
  const reacted = clock.reactionAt !== null && (!lastReactionAt || clock.reactionAt > lastReactionAt);
  return {
    ...row,
    ...('lastMessageAt' in row ? { lastMessageAt: later(lastMessageAt, clock.lineAt) } : {}),
    ...('lastActivityAt' in row ? { lastActivityAt: later(lastActivityAt, clock.activityAt) } : {}),
    ...('updatedAt' in row ? { updatedAt: later(updatedAt, clock.updatedAt) } : {}),
    ...('lastReactionId' in row && reacted ? { lastReactionId: clock.reactionId } : {}),
    ...('lastReactionAt' in row && reacted ? { lastReactionAt: clock.reactionId ? clock.reactionAt : null } : {}),
  };
}

/** Une borne : `updatedAt` seul, ou avec un `id` le couple `(updatedAt, id)` d'une page triée. */
export type Moment = { readonly at: Date; readonly id?: string };
export type DatedKey = { readonly id: string; readonly updatedAt: Date };

/** Cette clé passe-t-elle la borne ? */
export const isPast = ({ at, id }: Moment, key: DatedKey): boolean =>
  key.updatedAt > at || (id !== undefined && key.updatedAt.getTime() === at.getTime() && key.id > id);

/** « A changé depuis » vu par l'auteur : la borne partagée, plus les conversations dont SA propre horloge la dépasse. */
export function changedSince(clocks: OwnClocks, moment: Moment): Prisma.ConversationWhereInput {
  const { at, id } = moment;
  const shared: Prisma.ConversationWhereInput = id === undefined
    ? { updatedAt: { gt: at } }
    : { OR: [{ updatedAt: { gt: at } }, { updatedAt: at, id: { gt: id } }] };
  const moved = [...clocks.values()]
    .filter(({ updatedAt, conversationId }) => isPast(moment, { id: conversationId, updatedAt }))
    .map(({ conversationId }) => conversationId);
  return moved.length === 0 ? shared : { OR: [shared, { id: { in: moved } }] };
}

/**
 * Une page dont l'ordre dépend d'une horloge : les conversations que l'auteur tient à part se lisent hors de la page
 * partagée, prennent leur horloge, puis se fondent à leur place. Sans horloge, une seule lecture, inchangée.
 */
export async function readPageWithOwnClocks<T extends { readonly id: string }>(request: {
  readonly clocks: OwnClocks;
  readonly where: Prisma.ConversationWhereInput;
  readonly read: (where: Prisma.ConversationWhereInput, window: { readonly skip?: number; readonly take: number }) => Promise<T[]>;
  readonly compare: (a: NoInfer<T>, b: NoInfer<T>) => number;
  readonly skip?: number;
  readonly take: number;
}): Promise<T[]> {
  const { clocks, where, read, compare, skip, take } = request;
  if (clocks.size === 0) return read(where, { ...(skip === undefined ? {} : { skip }), take });
  const ids = [...clocks.keys()];
  const from = skip ?? 0;
  const [shared, own] = await Promise.all([
    read({ AND: [where, { id: { notIn: ids } }] }, { take: from + take }),
    read({ AND: [where, { id: { in: ids } }] }, { take: ids.length }),
  ]);
  return [...shared, ...own.map((row) => withOwnClock(row, clocks.get(row.id)))].sort(compare).slice(from, from + take);
}

/**
 * Les lignes ENTIÈRES d'une page choisie sur ses clés, dans son ordre. Chacune garde la date de son CHOIX : le prochain
 * delta part de la plus tardive reçue, et sauterait un fil changé entre-temps.
 */
export async function rowsAtKeys<T extends { readonly id: string }>(keys: readonly DatedKey[], clocks: OwnClocks, read: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  const rows = (await Promise.all(idParts(keys.map(({ id }) => id)).map(read))).flat();
  const byRowId = new Map(rows.map((row) => [row.id, row]));
  return keys.flatMap(({ id, updatedAt }) => {
    const row = byRowId.get(id);
    return row ? [withOwnClock({ ...row, updatedAt }, clocks.get(id))] : [];
  });
}

const byId = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1);

/** L'ordre d'un delta : `(updatedAt, id)` croissants. */
export const byUpdate = (a: DatedKey, b: DatedKey): number =>
  a.updatedAt.getTime() - b.updatedAt.getTime() || byId(a.id, b.id);
