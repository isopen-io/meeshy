import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

/**
 * **LE RÉVEIL SUR LA PASTILLE** (#18740, TEL-04) — l'annonce que `sleep:updated` sert (`announcement.kind === 'woke'`)
 * quand le lecteur est en conversation avec l'émetteur, au plus une par nuit (la passerelle en décide) :
 * « Awa : réveil à 7:05 ». Le ton est NEUTRE : se réveiller n'est pas une alerte, et aucune notification ne part — on
 * ne réveille personne pour dire qu'un autre s'est réveillé. Une clé par personne : l'annonce de la même personne
 * remplace celle qui attend. La pastille ne range rien et ne persiste JAMAIS. Module LÉGER, sans catalogue.
 */

const keyOf = (userId: string): string => `sleep:${userId}`;

export function announceSleepOnPill({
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
  store.getState().announce({ id: `${keyOf(userId)}:${now}`, key: keyOf(userId), text, tone: 'good', icon: { kind: 'sleep', awake: true }, at: now });
}
