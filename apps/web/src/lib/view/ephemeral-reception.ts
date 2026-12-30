import type { EphemeralDeadline } from '@meeshy/shared/utils/ephemeral-deadline';

import { isAfterReadMessage } from './after-read';
import {
  ensureLoaded,
  hasDurationOf,
  latestServedDeadlines,
  loadFrom,
  peekEphemeralDeadline,
  receptions,
  REGISTRY_CAPACITY,
  servedDeadlines,
  writeReceptions,
  type EphemeralMessageFields,
  type ReceptionStorage,
} from './ephemeral-registry';

export { peekEphemeralDeadline, receptionOf, servedDeadlineFor, type EphemeralMessageFields, type ReceptionStorage } from './ephemeral-registry';

/**
 * CE QUI ÉCRIT LE REGISTRE DES RÉCEPTIONS — noter, servir, oublier. La règle et sa lecture vivent dans
 * `ephemeral-registry.ts` : la première peinture ne paie qu'elles (#19693).
 */

/**
 * LE STOCKAGE DU REGISTRE — relu SUR-LE-CHAMP, comme un rechargement de page :
 * la mémoire est vidée puis reconstruite depuis `from`, purgée de ce qui a
 * passé la rétention à `now`. `null` ⇒ mémoire seule. Sans appel, le premier
 * accès lit `localStorage`.
 */
export function configureEphemeralReceptionStorage(from: ReceptionStorage | null, now: number): void {
  loadFrom(from, now);
}

function remember(registry: Map<string, number>, key: string, value: number): void {
  registry.set(key, value);
  if (registry.size <= REGISTRY_CAPACITY) return;
  const oldest = registry.keys().next();
  if (!oldest.done) registry.delete(oldest.value);
}

/**
 * LA PREMIÈRE VUE GAGNE — idempotent par construction : un `message:new`
 * suivi d'un rechargement du fil ne redate rien. C'est ce qui fait de cette
 * fonction un point d'entrée sûr pour TOUS les chemins de réception.
 */
export function noteEphemeralReception(messageId: string, atMs: number): void {
  ensureLoaded();
  if (receptions.has(messageId)) return;
  remember(receptions, messageId, atMs);
  writeReceptions();
}

/**
 * L'ÉCHÉANCE SERVIE par `message:countdown-started` (#7451, point 5), tenue
 * sous ses DEUX lectures — l'événement ne dit pas à qui il s'adresse :
 *
 * - pour un DESTINATAIRE, `D(u)` : la plus PROCHE gagne. Deux appareils d'un
 *   même lecteur peuvent recevoir l'événement dans un ordre quelconque, et un
 *   événement en retard ne doit pas rallonger la vie d'un message ;
 * - pour l'EXPÉDITEUR, `max D(u)` (#8905) : la plus TARDIVE gagne. Elle recule
 *   à chaque destinataire qui reçoit après les autres, et c'est elle, seule,
 *   qui fait décompter un envoi.
 */
export function noteServedDeadline(messageId: string, expiresAt: string | Date): void {
  const ms = expiresAt instanceof Date ? expiresAt.getTime() : new Date(expiresAt).getTime();
  if (!Number.isFinite(ms)) return;
  const closest = servedDeadlines.get(messageId);
  if (closest === undefined || ms < closest) remember(servedDeadlines, messageId, ms);
  const latest = latestServedDeadlines.get(messageId);
  if (latest === undefined || ms > latest) remember(latestServedDeadlines, messageId, ms);
}

/** Le message n'existe plus — ni son horodatage de réception, ni son échéance. */
export function forgetEphemeral(messageId: string): void {
  ensureLoaded();
  const held = receptions.delete(messageId);
  servedDeadlines.delete(messageId);
  latestServedDeadlines.delete(messageId);
  if (held) writeReceptions();
}

/** Les témoins repartent d'un registre vide — jamais le produit. */
export function resetEphemeralReception(): void {
  ensureLoaded();
  receptions.clear();
  servedDeadlines.clear();
  latestServedDeadlines.clear();
  writeReceptions();
}

/**
 * LA RÈGLE, APPLIQUÉE À CE MESSAGE POUR CE LECTEUR — site UNIQUE d'appel de
 * `ephemeralDeadline()` dans le chantier.
 *
 * **L'HORODATAGE SE POSE ICI, PENDANT LE RENDU, ET C'EST DÉLIBÉRÉ.** La
 * première fois qu'un client PEINT un message est sa réception au sens du
 * contrat, quel que soit le chemin qui l'a apporté — et le poser dans un effet
 * ferait voir « en attente de réception » une image durant, à un destinataire
 * dont le décompte a déjà commencé. L'écriture est idempotente (première vue
 * gagne) : un double rendu, une virtualisation qui remonte la rangée ou un
 * changement de mode rendent tous la MÊME échéance.
 *
 * L'horodatage ne se pose QUE pour un destinataire d'un message à durée :
 * l'expéditeur n'a pas de réception (sa propre horloge dirait « envoi +
 * durée », le calcul que la directive retire), et un message sans durée n'a
 * rien à décompter.
 */
export function resolveEphemeralDeadline(input: {
  readonly message: EphemeralMessageFields;
  readonly isMine: boolean;
  readonly now: number;
}): EphemeralDeadline {
  const { message, isMine, now } = input;
  if (!isMine && hasDurationOf(message) && !isAfterReadMessage(message)) {
    noteEphemeralReception(message.id, now);
  }
  return peekEphemeralDeadline(input);
}

/** Deux échéances disent-elles la MÊME chose ? Elles se recalculent à chaque rendu : leur référence ne dit rien (#5789). */
export function sameDeadline(a: EphemeralDeadline, b: EphemeralDeadline): boolean {
  if (a.state === 'scheduled') return b.state === 'scheduled' && a.expiresAtMs === b.expiresAtMs;
  if (a.state === 'awaiting-reception') return b.state === 'awaiting-reception' && a.durationSeconds === b.durationSeconds;
  return b.state === 'none';
}

/**
 * `deadlineReached` A ÉTÉ RETIRÉE AU LOT #7468 — elle répondait « la rangée se
 * peint-elle encore ? » par OUI ou NON, et il y a désormais TROIS réponses :
 * visible, en destruction, partie. La question vit dans `destructionPhaseOf`
 * (`lib/view/ephemeral-destruction.ts`), qui la tranche seule ; garder ici une
 * seconde lecture de l'échéance aurait fait repartir la rangée sans effet au
 * premier appelant qui l'aurait préférée.
 */
