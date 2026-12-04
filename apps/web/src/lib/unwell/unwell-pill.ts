import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

/**
 * **« JE NE ME SENS PAS BIEN » SUR LA PASTILLE** (#18749, SAN-02) — l'annonce que `unwell:declared` sert
 * (`announcement`) quand le lecteur est en conversation avec l'émetteur : « Awa ne se sent pas bien ». Le ton est un
 * AVERTISSEMENT : un proche demande de l'attention, ce n'est pas une urgence détectée. Rien pour la levée. Une clé par
 * personne : l'annonce de la même personne remplace celle qui attend. La pastille ne range rien et ne persiste JAMAIS ;
 * ce n'est jamais un message de conversation. Le push neutre part de son côté. Module LÉGER, sans catalogue.
 */

const keyOf = (userId: string): string => `unwell:${userId}`;

export function announceUnwellOnPill({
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
  store.getState().announce({ id: `${keyOf(userId)}:${now}`, key: keyOf(userId), text, tone: 'warn', icon: { kind: 'unwell' }, at: now });
}
