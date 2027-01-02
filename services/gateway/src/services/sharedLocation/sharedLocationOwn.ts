/**
 * Les lectures propres du partage temporaire de position (#18389, #19463) : ce
 * qu'un compte relit de son propre partage et ce qu'un lecteur servi détient
 * encore. Rien de la loi, rien d'émission — seulement le magasin et la liste
 * des destinataires. Feuille du relais : il réexporte ces lectures, sans
 * retour vers lui.
 */
import type { SharedLocationOwnSnapshot, SharedLocationPrecision } from '@meeshy/shared/types/shared-location';
import { readSharedLocation, sharedLocationSeenAmong, type SharedLocationCache } from './sharedLocationStore';
import { deadlineOf, liveRecipients } from './sharedLocationRecipients';

export type SharedLocationBbox = {
  readonly minLongitude: number;
  readonly minLatitude: number;
  readonly maxLongitude: number;
  readonly maxLatitude: number;
};

/** Le point servi est-il dans l'emprise ? Absente : toute la carte. */
export const withinBbox = (item: { readonly latitude: number; readonly longitude: number }, bbox: SharedLocationBbox | undefined): boolean =>
  !bbox ||
  (item.latitude >= bbox.minLatitude &&
    item.latitude <= bbox.maxLatitude &&
    item.longitude >= bbox.minLongitude &&
    item.longitude <= bbox.maxLongitude);

type OwnDeps = { readonly cache: SharedLocationCache; readonly now: () => number };

/**
 * MON partage, tel que mes appareils le relisent (#18389) : la passerelle ne connaît qu'un
 * partage par compte, et c'est lui qui fait foi. La liste CHOISIE, sans verdict de loi (le
 * filtrer par cercle ou blocage trahirait qu'un destinataire a bloqué), sans les personnes
 * échues, et sans rien de la position : chaque appareil a la sienne.
 */
export async function ownSharedLocationFor(deps: OwnDeps, emitterId: string): Promise<SharedLocationOwnSnapshot> {
  const state = await readSharedLocation(deps.cache, emitterId, deps.now());
  if (!state) return { recipients: [], expiresAt: null };
  const recipients = liveRecipients(state, deps.now())
    .map((recipient) => ({ userId: recipient.userId.toLowerCase(), precision: recipient.precision, expiresAt: deadlineOf(state, recipient.userId) }))
    .sort((a, b) => a.userId.localeCompare(b.userId));
  if (recipients.length === 0) return { recipients, expiresAt: null };
  const startedAt = state.startedAt === undefined ? {} : { startedAt: state.startedAt };
  return { recipients, expiresAt: state.expiresAt, shareBattery: state.shareBattery === true, ...startedAt, source: state.source ?? 'device' };
}

/**
 * L'échéance et la précision de `readerId` dans le partage COURANT de `emitterId`, s'il en est un
 * lecteur SERVI (noté avant l'envoi, retiré à sa fin) ; sinon `null` (#19463, #24881). Ce que le
 * lecteur sait déjà.
 */
export async function servedSharedLocationReader(
  deps: OwnDeps,
  emitterId: string,
  readerId: string,
): Promise<{ readonly expiresAt: string; readonly precision: SharedLocationPrecision } | null> {
  const now = deps.now();
  const state = await readSharedLocation(deps.cache, emitterId, now);
  const recipient = state ? liveRecipients(state, now).find((entry) => entry.userId.toLowerCase() === readerId.toLowerCase()) : undefined;
  if (!state || !recipient) return null;
  const served = await sharedLocationSeenAmong(deps.cache, emitterId, state.sessionId, [readerId.toLowerCase()]);
  return served.length > 0 ? { expiresAt: deadlineOf(state, readerId), precision: recipient.precision } : null;
}
