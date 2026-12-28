/**
 * CE QUE LES AUTRES NE SAVENT PAS ENCORE DES ACCUSÉS D'UN LECTEUR (#26650).
 *
 * Un accusé qui ne change rien se tait, parce que le premier a parlé. Quand le premier n'a pas parlé, c'est retenu ici :
 *
 * - `withheld` : le lecteur ne partageait pas cette trace, ou son réglage était illisible ;
 * - `failed` : la diffusion est tombée, ou l'écriture après avoir gravé ;
 * - `unnamed` : la diffusion n'a nommé que le dernier des messages gravés.
 *
 * Les deux premiers gardent l'instant de la première écriture tue, et le prochain accusé de ce lecteur nomme tout ce qui
 * s'est gravé depuis : les trois applications ne posent un résumé que sur le message qu'il nomme. Le dernier ne fait que
 * rendre la parole à l'accusé redondant qui en nomme plusieurs : une lecture par position suit l'autre pendant des
 * semaines, et les renommer toutes coûterait plus que ce que l'auteur y gagne.
 *
 * Mémoire d'UN processus, bornée : un redémarrage ou un autre nœud l'oublie, et la coche revient alors à la prochaine
 * lecture entière du fil.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { RECEIPTS_MAX_WRITE_MESSAGE_IDS } from '../services/messaging/receiptLimits.js';
import { BoundedTtlCache } from '../utils/bounded-cache.js';
import { KeyedMutex } from '../utils/keyed-mutex.js';
import { enhancedLogger } from '../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'OwedReceipts' });

/** Ce qu'une diffusion n'a appris à personne, ou pas à tous. */
export type ReceiptDebt = 'withheld' | 'failed';

/** Un lecteur sur un fil. Une remise et une lecture partagent leur dette : un résumé porte les deux comptes. */
export type ReceiptReader = { readonly conversationId: string; readonly participantId: string };

export type OwedReceipt = { readonly debt: ReceiptDebt; readonly since: Date } | { readonly debt: 'unnamed' };

/** Ce qu'un accusé a gravé : depuis quand, et combien d'entrées (absent : celles que `messageIds` nomme). */
export type WrittenEntries = { readonly since: Date; readonly count?: number };

/** L'accusé à dire, tel que `broadcastReadStatus` le reçoit. */
type Saying = ReceiptReader & {
  readonly userId: string;
  readonly isAnonymous: boolean;
  readonly messageIds?: readonly string[];
  readonly unchanged?: boolean;
  readonly written?: WrittenEntries;
};

type SharingLaw = { shouldShowReadReceipts(userId: string, isAnonymous: boolean): Promise<boolean> };
type Deps = { readonly prisma: Pick<PrismaClient, 'messageStatusEntry'>; readonly privacyPreferencesService: SharingLaw };

const OWED_RECEIPTS_MAX = 10_000;

const OWED = new BoundedTtlCache<string, OwedReceipt>({ maxSize: OWED_RECEIPTS_MAX });

const keyOf = ({ conversationId, participantId }: ReceiptReader): string => `${conversationId}:${participantId}`;

export const owedReceipt = (reader: ReceiptReader): OwedReceipt | undefined => OWED.get(keyOf(reader));

/** La plus ancienne écriture tue borne la dette : une seconde ne fait pas oublier la première. */
export function oweReceipt(reader: ReceiptReader, debt: ReceiptDebt, since: Date): void {
  const held = owedReceipt(reader);
  const isOlder = held && held.debt !== 'unnamed' && held.since < since;
  OWED.set(keyOf(reader), { debt, since: isOlder ? held.since : since });
}

/** Une écriture qui lève a pu graver avant de tomber : l'accusé suivant ne trouvera plus rien à graver, et la dira. */
export async function writingReceipt<Result>(reader: ReceiptReader, since: Date, write: () => Promise<Result>): Promise<Result> {
  try {
    return await write();
  } catch (error) {
    oweReceipt(reader, 'failed', since);
    throw error;
  }
}

/** Pour l'isolation des tests, comme `clearPrivacyPreferencesCache`. */
export const forgetOwedReceipts = (): void => OWED.clear();

/**
 * Cet accusé peut-il dire ce qui est dû ? Un partage toujours coupé le garde muet, et des messages non nommés attendent
 * un accusé qui en nomme plusieurs : redire la position atteinte n'apprend rien d'eux.
 */
export async function maySayOwed(sharing: SharingLaw, receipt: Omit<Saying, 'unchanged' | 'written'>): Promise<boolean> {
  const debt = owedReceipt(receipt)?.debt;
  if (debt === 'withheld') return sharing.shouldShowReadReceipts(receipt.userId, receipt.isAnonymous);
  if (debt === 'unnamed') return (receipt.messageIds?.length ?? 0) > 1;
  return debt === 'failed';
}

/**
 * Les messages que cet accusé doit nommer pour solder la dette, le plus récent en dernier ; `null` quand il n'a rien à
 * solder. Une relecture qui tombe ne le retient pas : il part tel quel, et la dette reste.
 */
async function messagesToSay({ prisma, privacyPreferencesService }: Deps, receipt: Saying): Promise<readonly string[] | null> {
  const owed = owedReceipt(receipt);
  if (!owed || !(await maySayOwed(privacyPreferencesService, receipt))) return null;
  if (owed.debt === 'unnamed') return receipt.messageIds ?? [];
  try {
    const { conversationId, participantId } = receipt;
    const engraved = await prisma.messageStatusEntry.findMany({
      where: { participantId, conversationId, OR: [{ readAt: { gte: owed.since } }, { deliveredAt: { gte: owed.since } }] },
      select: { messageId: true },
      orderBy: { messageId: 'desc' },
      take: RECEIPTS_MAX_WRITE_MESSAGE_IDS,
    });
    const unsaid = engraved.map(({ messageId }) => messageId).reverse();
    const reported = (receipt.messageIds ?? []).filter((id) => !unsaid.includes(id));
    return [...reported, ...unsaid].slice(-RECEIPTS_MAX_WRITE_MESSAGE_IDS);
  } catch (error) {
    logger.warn('owed receipts unreadable — still owed', { conversationId: receipt.conversationId, error });
    return null;
  }
}

/** Les accusés d'un lecteur sur un fil partent à leur TOUR, chacun lisant son résumé au sien : la remise dite par la page
 *  de messages arrivait sinon après la lecture qui la suit, et faisait redescendre la coche. */
const turns = new KeyedMutex();

/** `say` rend ce que les autres n'ont pas appris de cet accusé, ou `null` s'ils savent tout. */
export async function sayInTurn<Receipt extends Saying>(
  deps: Deps,
  receipt: Receipt,
  say: (receipt: Receipt) => Promise<ReceiptDebt | null>,
): Promise<void> {
  const since = receipt.written?.since ?? new Date();
  await turns.runExclusive(keyOf(receipt), async () => {
    const messageIds = await messagesToSay(deps, receipt);
    const said: Receipt = messageIds ? { ...receipt, messageIds, unchanged: false } : receipt;
    const debt = await say(said).catch((error: unknown) => {
      if (!said.unchanged) oweReceipt(receipt, 'failed', since);
      throw error;
    });
    if (said.unchanged) return;
    if (debt) return oweReceipt(receipt, debt, since);
    if (messageIds) OWED.delete(keyOf(receipt));
    const leavesSomeUnnamed = (receipt.written?.count ?? 0) > Math.max(1, said.messageIds?.length ?? 0);
    if (leavesSomeUnnamed && !owedReceipt(receipt)) OWED.set(keyOf(receipt), { debt: 'unnamed' });
  });
}
