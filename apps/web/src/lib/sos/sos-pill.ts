import { pillAnnouncementStore, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';

import type { SosPillKind } from './sos-live';

/**
 * **LE SOS SUR LA PASTILLE** (#14148, SEC-01) — l'annonce que `sos:started` et `sos:ended` (`ended`) servent, quel
 * que soit l'écran : « Awa a lancé un SOS », puis « Awa a terminé son SOS ». Une clé par personne : l'annonce de la
 * même personne remplace celle qui attend. La pastille ne range rien et ne persiste JAMAIS ; la carte du SOS
 * (`sos-host.tsx`) reste à l'écran tant que le SOS est servi. Module LÉGER, sans catalogue.
 */

const keyOf = (userId: string): string => `sos:${userId}`;

export function announceSosOnPill({
  store = pillAnnouncementStore,
  userId,
  text,
  kind,
  now,
}: {
  readonly store?: PillAnnouncementStoreApi;
  readonly userId: string;
  readonly text: string;
  readonly kind: SosPillKind;
  readonly now: number;
}): void {
  store.getState().announce({
    id: `${keyOf(userId)}:${kind}:${now}`,
    key: keyOf(userId),
    text,
    tone: kind === 'started' ? 'alert' : 'good',
    icon: { kind: 'sos', ended: kind === 'ended' },
    at: now,
  });
}
