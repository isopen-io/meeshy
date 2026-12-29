import type { UploadOutcome } from './upload-pending';

/**
 * ANNULER UN ENVOI EN VOL DEPUIS LE CONTENU (#25141) — le téléversement d'un
 * message porte un `AbortSignal`, relayé jusqu'au transport (`XMLHttpRequest`
 * pour le multipart, TUS pour les gros fichiers). Annuler n'est pas échouer : la
 * rangée passe en « non envoyé » avec réessai (`SEND_CANCELLED`, une cause LOCALE
 * que la file durable ne rejoue pas seule — `outbox-durability.ts`), et les
 * pièces déjà montées restent (`mounted-pieces.ts`).
 *
 * Seul le temps où la pièce se PRÉPARE et où ses octets PARTENT s'annule : dès l'accusé du téléversement,
 * la requête du message est lancée et sa confirmation peut arriver — la règle de
 * `discardSend` (un envoi en vol ne s'abandonne pas) y reprend ses droits.
 */
export const SEND_CANCELLED = 'SEND_CANCELLED';

const live = new Map<string, AbortController>();

export const isUploading = (clientMessageId: string): boolean => live.has(clientMessageId);

export function abortSend(clientMessageId: string): boolean {
  const controller = live.get(clientMessageId);
  if (controller === undefined) return false;
  controller.abort();
  return true;
}

/** Attend un travail qu'aucun transport ne sait interrompre (la compression) : l'annulation rend `null` aussitôt. */
export function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | null> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve(null);
    signal.addEventListener('abort', () => resolve(null), { once: true });
    work.then(resolve, reject);
  });
}

export async function cancellableUpload(
  clientMessageId: string,
  run: (signal: AbortSignal) => Promise<UploadOutcome>,
): Promise<UploadOutcome> {
  const controller = new AbortController();
  live.set(clientMessageId, controller);
  try {
    const outcome = await run(controller.signal);
    if (!outcome.ok && controller.signal.aborted) {
      return { ok: false, failure: { ok: false, status: 0, error: 'Envoi annulé', code: SEND_CANCELLED } };
    }
    return outcome;
  } finally {
    if (live.get(clientMessageId) === controller) live.delete(clientMessageId);
  }
}
