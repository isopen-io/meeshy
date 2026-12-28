/**
 * LA PAGE DES CONVERSATIONS CHANGÉES DE `/sync` (#26643).
 *
 * Une première synchronisation part de l'origine : toutes les préférences que la personne a jamais écrites datent alors
 * une ligne. Ces conversations-là se lisent à part, et chacune dans une seule requête : la nommer aussi dans la lecture
 * partagée doublait le coût de chaque page. Les clés d'abord ; seules les lignes de la page se lisent entières.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import {
  NO_OWN_CLOCKS, byUpdate, changedSince, isPast, rowsAtKeys, withOwnClock, type DatedKey, type Moment, type OwnClocks,
} from '../../services/conversations/ownClock';
import { readByIds } from '../../utils/read-by-ids';

export type ChangedWindow = {
  readonly conversationIds: readonly string[];
  /** Ses horloges : ses lignes masquées et ses préférences. */
  readonly clocks: OwnClocks;
  /** Celles de ces conversations que ce lecteur peut recevoir, sans dire depuis quand. */
  readonly servable: (ids: string[]) => Prisma.ConversationWhereInput;
  readonly since: Moment;
};

type RowsQuery = { readonly where: Prisma.ConversationWhereInput; readonly orderBy: Prisma.ConversationOrderByWithRelationInput[]; readonly take: number };

const BY_UPDATE: Prisma.ConversationOrderByWithRelationInput[] = [{ updatedAt: 'asc' }, { id: 'asc' }];
const KEY_SELECT = { id: true, updatedAt: true } as const;

/** Les `take` premières changées depuis la borne, par `(updatedAt, id)`. Une conversation FERMÉE en est : sa fermeture s'apprend ici. */
export async function readChangedRows<Row extends DatedKey>(
  prisma: Pick<PrismaClient, 'conversation'>,
  { conversationIds, clocks, servable, since }: ChangedWindow,
  take: number,
  readRows: (query: RowsQuery) => Promise<Row[]>,
): Promise<Row[]> {
  // Deux places tenues dans une même conversation ne la font lire qu'une fois.
  const ids = [...new Set(conversationIds)];
  const still = ids.filter((id) => !clocks.has(id));
  const shared: RowsQuery = { where: { ...servable(still), ...changedSince(NO_OWN_CLOCKS, since) }, orderBy: BY_UPDATE, take };
  if (still.length === ids.length) return readRows(shared);

  const [sharedKeys, ownKeys] = await Promise.all([
    still.length === 0 ? [] : prisma.conversation.findMany({ ...shared, take, select: KEY_SELECT }),
    readByIds(ids.filter((id) => clocks.has(id)), (part) =>
      prisma.conversation.findMany({ where: servable(part), select: KEY_SELECT, take: part.length })),
  ]);
  const moved = ownKeys.map((key) => withOwnClock(key, clocks.get(key.id))).filter((key) => isPast(since, key));
  const page = [...sharedKeys, ...moved].sort(byUpdate).slice(0, take);
  return rowsAtKeys(page, clocks, (part) => readRows({ where: { id: { in: part } }, orderBy: BY_UPDATE, take: part.length }));
}
