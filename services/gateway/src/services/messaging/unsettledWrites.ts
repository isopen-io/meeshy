/**
 * **UNE LIGNE NON RÉGLÉE N'EST PAS UN MESSAGE ENVOYÉ** (#26064).
 *
 * Quand le régime est illisible (ou de bout en bout) après l'écriture, la ligne
 * s'efface. Si l'effacement échoue lui aussi — la base ne répond plus —, elle
 * reste en base sous sa clé d'idempotence, et un rejeu la prendrait pour un
 * message parti : l'expéditeur lirait « envoyé », personne n'aurait rien reçu.
 *
 * Ce registre la retient : l'effacement se retente seul jusqu'à aboutir, et tout
 * rejeu qui la rencontre le retente d'abord, puis reste REJOUABLE.
 *
 * Il vit dans CE processus : la base étant injoignable, aucune marque durable ne
 * peut s'écrire. Un redémarrage avant l'effacement, ou un rejeu servi par une
 * autre passerelle dans l'intervalle, sortent de cette garantie.
 */
import { enhancedLogger } from '../../utils/logger-enhanced';
import { guardedTimeout } from '../../utils/guarded-timer';

const logger = enhancedLogger.child({ module: 'unsettledWrites' });

export type Erasure = () => Promise<boolean>;

const RETRY_DELAYS_MS = [1_000, 5_000, 30_000, 60_000] as const;

const unsettled = new Map<string, Erasure>();

async function eraseHeld(messageId: string): Promise<boolean> {
  const erase = unsettled.get(messageId);
  if (!erase) return true;
  const erased = await erase().catch(() => false);
  if (erased) unsettled.delete(messageId);
  return erased;
}

function retryLater(messageId: string, attempt: number): void {
  guardedTimeout({
    name: 'unsettled-write-erasure',
    run: async () => {
      if (!(await eraseHeld(messageId))) retryLater(messageId, attempt + 1);
    },
    afterMs: RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)],
    logger,
  }).unref();
}

/** Retient une ligne dont l'effacement vient d'échouer, et le retente jusqu'à ce qu'il aboutisse. */
export function holdUnsettledWrite(messageId: string, erase: Erasure): void {
  if (unsettled.has(messageId)) return;
  unsettled.set(messageId, erase);
  retryLater(messageId, 0);
}

/** `true` : cette ligne attendait d'être effacée (l'effacement vient d'être retenté) — jamais un message envoyé. */
export async function wasUnsettledWrite(messageId: string): Promise<boolean> {
  if (!unsettled.has(messageId)) return false;
  await eraseHeld(messageId);
  return true;
}
