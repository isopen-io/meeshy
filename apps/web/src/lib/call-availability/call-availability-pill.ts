import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

/**
 * **« DISPO POUR UN APPEL » SUR LA PASTILLE** (#18743, TEL-07) — l'annonce que `call-availability:updated` sert
 * (`announcement`) quand le lecteur est en conversation avec l'émetteur : « Awa est dispo pour un appel ». Le ton est
 * POSITIF : une invitation, jamais une alerte. Rien pour l'extinction. Une clé par personne : l'annonce de la même personne
 * remplace celle qui attend. La pastille ne range rien et ne persiste JAMAIS ; ce n'est jamais un message de conversation.
 * Module LÉGER, sans catalogue.
 */

const keyOf = (userId: string): string => `call-availability:${userId}`;

export function announceCallAvailabilityOnPill({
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
  store.getState().announce({ id: `${keyOf(userId)}:${now}`, key: keyOf(userId), text, tone: 'good', icon: { kind: 'callAvailability' }, at: now });
}
