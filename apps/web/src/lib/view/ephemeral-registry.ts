import { EPHEMERAL_UNRECEIVED_RETENTION_MS } from '@meeshy/shared/utils/ephemeral-countdown';
import { ephemeralDeadline, type EphemeralDeadline } from '@meeshy/shared/utils/ephemeral-deadline';

import type { Message } from '@/lib/api/types';

import { isAfterReadMessage } from './after-read';

/**
 * LE REGISTRE DES RÉCEPTIONS, EN LECTURE — ce que la restauration du cache lit avant la première peinture (#19693) ; ce
 * qui l'ÉCRIT vit dans `ephemeral-reception.ts`, que seuls les écrans de conversation chargent.
 *
 * LA RÉCEPTION LOCALE D'UN ÉPHÉMÈRE — l'autre moitié de la règle partagée
 * (`@meeshy/shared/utils/ephemeral-deadline`), celle qui ne peut PAS vivre
 * dans `packages/shared` parce qu'elle est un ÉTAT du client : l'instant où
 * CET appareil a vu le message pour la première fois.
 *
 * ## POURQUOI UN REGISTRE DE MODULE, ET PAS UN ÉTAT REACT
 *
 * Le contrat (#7451, point 2) dit « la PREMIÈRE réception, quel que soit le
 * chemin ». Sur le web, ces chemins sont deux — `message:new` (le direct) et
 * `GET …/messages` (le fil rouvert, la pagination) — et ils n'ont aucun
 * ancêtre React commun : le socket vit hors de l'arbre. Un `useState` porté
 * par le fil se réinitialiserait de surcroît à chaque changement de mode de
 * lecture, et RELANCERAIT le décompte — un message à 30 s resterait affiché
 * indéfiniment à qui bascule de Focal à Bulles toutes les 25 s.
 *
 * ## LA RÉCEPTION SURVIT AU RECHARGEMENT (#8900)
 *
 * Ce registre a longtemps vécu en MÉMOIRE seule, avec un raisonnement faux :
 * « l'échéance SERVIE reprend la main dès qu'elle existe ». Pour un éphémère
 * reçu par `message:new`, elle n'existe PAS — la diffusion en room ne porte
 * aucun `expiresAt` (voulu, `messageNewPayload.ts`) — et le cache persisté
 * le rend tel quel au rechargement. Chaque rechargement ré-horodatait donc la
 * réception, et le message revivait une durée ENTIÈRE. Les réceptions sont
 * désormais écrites dans le stockage local (`localStorage`, identifiants et
 * instants seulement — jamais un contenu), relues au premier accès et PURGÉES
 * au-delà de la rétention d'un éphémère. Un stockage refusé (navigation
 * privée, quota) laisse le registre tenir en mémoire, sans erreur.
 *
 * Les échéances servies par `message:countdown-started` restent en mémoire :
 * la passerelle les ressert par REST à chaque relecture du fil.
 *
 * BORNÉ (dimension 3) : `Map` garde l'ordre d'insertion, la plus ancienne
 * entrée sort au-delà du plafond. Un fil ouvert des heures ne peut donc pas
 * faire croître ce registre sans fin.
 */

/** De quoi couvrir plusieurs fils ouverts sans jamais croître indéfiniment. */
export const REGISTRY_CAPACITY = 1000;

const RECEPTIONS_KEY = 'meeshy.ephemeral-receptions';

/** Au-delà, aucun éphémère reçu n'est plus servi ni affiché — la réception ne sert plus rien. */
const RECEPTION_RETENTION_MS = EPHEMERAL_UNRECEIVED_RETENTION_MS;

export type ReceptionStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export const receptions = new Map<string, number>();
export const servedDeadlines = new Map<string, number>();
/** La plus TARDIVE des échéances servies — celle de l'EXPÉDITEUR (#8905). */
export const latestServedDeadlines = new Map<string, number>();

function browserReceptionStorage(): ReceptionStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

let storage: ReceptionStorage | null = null;
let loaded = false;

function readStored(from: ReceptionStorage, now: number): readonly (readonly [string, number])[] {
  try {
    const raw = from.getItem(RECEPTIONS_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return [];
    return Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]))
      .filter(([, at]) => now - at < RECEPTION_RETENTION_MS)
      .sort((a, b) => a[1] - b[1])
      .slice(-REGISTRY_CAPACITY);
  } catch {
    return [];
  }
}

export function writeReceptions(): void {
  if (storage === null) return;
  try {
    if (receptions.size === 0) storage.removeItem(RECEPTIONS_KEY);
    else storage.setItem(RECEPTIONS_KEY, JSON.stringify(Object.fromEntries(receptions)));
  } catch {
    /* Stockage refusé : le registre tient pour l'onglet, sans se souvenir. */
  }
}

export function loadFrom(from: ReceptionStorage | null, now: number): void {
  storage = from;
  loaded = true;
  receptions.clear();
  if (from === null) return;
  const kept = readStored(from, now);
  for (const [id, at] of kept) receptions.set(id, at);
  writeReceptions();
}

export function ensureLoaded(): void {
  if (!loaded) loadFrom(browserReceptionStorage(), Date.now());
}

/** Une échéance servie en millisecondes ; `NaN` quand il n'y en a pas — aucune comparaison ne la tient pour passée. */
function timeOfServed(value: number | string | Date | null | undefined): number {
  if (value === null || value === undefined) return Number.NaN;
  if (typeof value === 'number') return value;
  return (value instanceof Date ? value : new Date(value)).getTime();
}

/** La première réception locale de ce message, ou `null` (#7547 — l'entrée du composeur de la ligne). */
export function receptionOf(messageId: string): number | null {
  ensureLoaded();
  return receptions.get(messageId) ?? null;
}

/**
 * L'ÉCHÉANCE SERVIE à CE lecteur pour ce message, ou `null` — l'événement
 * `message:countdown-started` et l'`expiresAt` servi par REST, réunis selon le
 * côté (#7547, #8905). L'EXPÉDITEUR retient la plus TARDIVE des deux (`max
 * D(u)` ne fait que reculer, et c'est sa seule horloge) ; un DESTINATAIRE
 * garde l'événement quand il en a un, la valeur REST sinon.
 */
export function servedDeadlineFor(
  message: Pick<Message, 'id'> & { readonly expiresAt?: Message['expiresAt'] | string | null },
  isMine: boolean,
): number | null {
  const rest = timeOfServed(message.expiresAt);
  const restMs = Number.isFinite(rest) ? rest : null;
  if (!isMine) return servedDeadlines.get(message.id) ?? restMs;
  const latest = latestServedDeadlines.get(message.id) ?? null;
  if (latest === null) return restMs;
  return restMs === null ? latest : Math.max(latest, restMs);
}

export type EphemeralMessageFields = Pick<Message, 'id' | 'expiresAt' | 'ephemeralDuration'> & {
  readonly isViewOnce?: boolean;
  readonly effectFlags?: number;
};

export const hasDurationOf = (message: EphemeralMessageFields): boolean => {
  const duration = message.ephemeralDuration;
  return typeof duration === 'number' && Number.isFinite(duration) && duration > 0;
};

const isViewOnceWithoutDuration = (message: EphemeralMessageFields): boolean =>
  message.isViewOnce === true && !hasDurationOf(message);

/**
 * LA MÊME RÈGLE, EN LECTURE SEULE (#8900) — elle ne pose AUCUNE réception.
 * C'est ce que lisent les sites qui trient un fil ou un cache entier (le
 * retrait des rangées parties, la persistance) : un message qu'aucune rangée
 * n'a encore peint n'est pas « reçu » au sens du contrat, et le lire pour le
 * trier ne doit pas lancer son décompte.
 */
export function peekEphemeralDeadline(input: {
  readonly message: EphemeralMessageFields;
  readonly isMine: boolean;
  readonly now: number;
}): EphemeralDeadline {
  const { message, isMine, now } = input;
  const duration = message.ephemeralDuration;
  /* UNE VUE UNIQUE SANS DURÉE N'A PAS D'ÉCHÉANCE À MONTRER (#7580) : son
     `expiresAt` est la destruction SERVEUR programmée quand tous les
     destinataires l'ont ouverte (#7578), jamais un décompte pour le lecteur. */
  if (isViewOnceWithoutDuration(message)) return { state: 'none' };
  /* LA FLAMME-ŒIL NE DÉCOMPTE RIEN (#8304) : ni pastille ni chrono, chez
     l'expéditeur comme chez le lecteur — c'est la SORTIE de la conversation
     qui la retire, et son filigrane la désigne. Une échéance servie (la
     rétention d'un message jamais lu, #8302) ne se montre pas non plus.
     SAUF l'échéance PASSÉE d'un destinataire : c'est SA consommation, que la
     passerelle ressert une heure (#8556) — la rangée est partie, jumelle
     d'`ExpiredEphemeralRow.isGone` (iOS, #8352).
     #8630 — l'AUTEUR aussi : la passerelle ne lui sert d'échéance que quand
     ce que sa réponse cite est mort pour lui, et la réponse part avec. */
  if (isAfterReadMessage(message)) {
    const consumedAtMs = timeOfServed(servedDeadlines.get(message.id) ?? message.expiresAt);
    return consumedAtMs <= now ? { state: 'scheduled', expiresAtMs: consumedAtMs } : { state: 'none' };
  }

  return ephemeralDeadline({
    ...(duration === undefined ? {} : { ephemeralDuration: duration }),
    servedExpiresAt: servedDeadlineFor(message, isMine),
    receivedAtMs: receptionOf(message.id),
    isMine,
  });
}
