import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

/**
 * **L'HEURE LOCALE SUR LA PASTILLE** (#18739, TEL-03) — l'annonce que `local-time:updated` sert quand le lecteur est en
 * conversation avec l'émetteur (la passerelle en décide) : « Awa est maintenant à l'heure de Tokyo ». Le ton est
 * NEUTRE : changer de fuseau n'est pas une alerte, et aucune notification ne part. Une clé par personne : l'annonce
 * de la même personne remplace celle qui attend. La pastille ne range rien et ne persiste JAMAIS. Module LÉGER, sans
 * catalogue.
 */

const keyOf = (userId: string): string => `local-time:${userId}`;

export function announceLocalTimeOnPill({
  store = pillAnnouncementStore,
  userId,
  text,
  now,
}: {
  readonly store?: PillAnnouncementStoreApi;
  readonly userId: string;
  readonly text: string;
  readonly now: number;
}): void {
  store.getState().announce({ id: `${keyOf(userId)}:${now}`, key: keyOf(userId), text, tone: 'good', icon: { kind: 'clock' }, at: now });
}
