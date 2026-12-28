/**
 * CE QUE LES AUTRES NE SAVENT PAS ENCORE D'UN ACCUSÉ DÉJÀ ÉCRIT (#26650).
 *
 * Un accusé qui ne change rien se tait, parce que le premier a parlé. Quand le premier n'a pas parlé, c'est retenu ici,
 * et le prochain accusé du même lecteur le dit :
 *
 * - `withheld` : le lecteur ne partageait pas cette trace, ou son réglage était illisible ;
 * - `failed` : la diffusion est tombée, ou l'écriture après avoir gravé ;
 * - `unnamed` : la diffusion n'a nommé que le dernier des messages gravés.
 *
 * Mémoire d'UN processus, bornée : un redémarrage ou un autre nœud l'oublie, et la coche revient alors à la prochaine
 * lecture entière du fil.
 */
import { BoundedTtlCache } from '../utils/bounded-cache.js';

export type ReceiptDebt = 'withheld' | 'failed' | 'unnamed';

/** Un lecteur, un fil, un genre d'accusé. */
export type AnnouncedReceipt = {
  readonly conversationId: string;
  readonly participantId: string;
  readonly type: 'read' | 'received';
};

const OWED_RECEIPTS_MAX = 10_000;

const OWED = new BoundedTtlCache<string, ReceiptDebt>({ maxSize: OWED_RECEIPTS_MAX });

const deliveryOf = (receipt: AnnouncedReceipt): AnnouncedReceipt => ({ ...receipt, type: 'received' });

const keyOf = ({ conversationId, participantId, type }: AnnouncedReceipt): string => `${conversationId}:${participantId}:${type}`;

export const owedReceipt = (receipt: AnnouncedReceipt): ReceiptDebt | undefined => OWED.get(keyOf(receipt));

/** Une lecture que personne n'a apprise doit aussi la remise : c'est elle que rouvrir le fil redit, comptes de lecture compris. */
export function oweReceipt(receipt: AnnouncedReceipt, debt: ReceiptDebt): void {
  OWED.set(keyOf(receipt), debt);
  if (debt !== 'unnamed') OWED.set(keyOf(deliveryOf(receipt)), debt);
}

/** Les autres savent. Une lecture dite porte aussi la remise. */
export function receiptSaid(receipt: AnnouncedReceipt): void {
  OWED.delete(keyOf(receipt));
  if (receipt.type === 'read') OWED.delete(keyOf(deliveryOf(receipt)));
}

/** Pour l'isolation des tests, comme `clearPrivacyPreferencesCache`. */
export const forgetOwedReceipts = (): void => OWED.clear();
