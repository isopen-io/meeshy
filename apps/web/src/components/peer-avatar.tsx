import { useLayoutEffect, type ComponentProps } from 'react';

import type { AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

import type { UserPresenceStatus } from '@/lib/api/types';

import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { usePersonAvatarSignals, type PersonAvatarSignals } from '@/lib/view/use-person-avatar-signals';
import { usePresenceOfUser } from '@/lib/view/use-presence';

import { Avatar } from './avatar';

/**
 * **L'AVATAR D'UNE PERSONNE CONNUE PAR SON IDENTIFIANT** (#10944) — l'auteur
 * d'un post, d'un commentaire, d'une notification, un destinataire, un membre :
 * la charge ne porte pas sa présence, la carte vivante (`presence-store.ts`)
 * est la seule que la passerelle a SERVIE à ce lecteur. Absente ⇒ aucun point.
 *
 * `presenceKey` est REQUIS, même `undefined` : soi, un groupe, une personne
 * sans compte n'ont pas de clé, et l'hôte le DIT plutôt que de l'oublier.
 *
 * **SON CONTOUR ÉQUIPÉ** (#10946) — `ringRef` est la référence SERVIE avec la
 * personne (`profileDecor.avatarRing`, #10945) ; elle se résout ICI, par le
 * catalogue (`useRingDesign` : embarqué au premier rendu, contrat officiel à
 * son arrivée). C'est le seul point où une référence devient un dessin : les
 * hôtes passent la personne, jamais le dessin. Un `ring` déjà résolu par
 * l'hôte prime. Sans contour, l'avatar d'avant, à l'octet.
 *
 * **CE QU'ELLE PORTE** (#25388, demande porteur du 2026-12-21) — son cercle,
 * sa batterie (ou son téléphone injoignable) et son humeur, tels que la
 * passerelle les a servis à ce lecteur (`usePersonAvatarSignals`, des
 * observateurs du cache : aucune requête par avatar). Ce que l'hôte pose
 * lui-même prime.
 *
 * `personKey` (par défaut `presenceKey`) dit à qui sont ces signaux quand
 * l'hôte retient la présence : le rail de stories peint l'humeur sur son
 * anneau (`withMood={false}`) et retire le point qu'elle masque, mais la
 * personne garde son cercle et sa batterie.
 *
 * Un RELAIS au sens de `check-avatar-src` : il répand ce que l'hôte lui donne,
 * la photo comprise, et ne choisit que la présence, le contour et ce que la
 * personne porte.
 */
export function PeerAvatar({
  presenceKey,
  personKey = presenceKey,
  withMood = true,
  ...props
}: ComponentProps<typeof RingedAvatar> & { readonly presenceKey: string | undefined; readonly personKey?: string | undefined; readonly withMood?: boolean }) {
  const presence = usePresenceOfUser(presenceKey);
  const signals = usePersonAvatarSignals(personKey, { mood: withMood });
  return <RingedAvatar {...signals} {...props} presence={presence} />;
}

/** Ce qu'un `PeerAvatar` lit de la personne : sa présence, ses signaux et son contour résolu. */
export type PeerAvatarArrival = PersonAvatarSignals & { readonly presence: UserPresenceStatus; readonly ring: AvatarRingDesign | null };

/**
 * **LES SIGNAUX D'UN `PeerAvatar`, SANS L'AVATAR** (#25659) — la sonde que `DeferredPeerAvatar` monte à l'arrivée de ce
 * chunk : elle lit ce que `PeerAvatar` lirait et le remonte à l'hôte, qui garde son `Avatar` monté. Elle ne remonte
 * qu'un changement de VALEUR : les signaux sont des objets reconstruits à chaque rendu.
 */
export function PeerAvatarSignals({
  presenceKey,
  personKey = presenceKey,
  withMood = true,
  ringRef,
  onArrival,
}: {
  readonly presenceKey: string | undefined;
  readonly personKey?: string | undefined;
  readonly withMood?: boolean;
  readonly ringRef?: ServedProfileDecorItem | null | undefined;
  readonly onArrival: (arrival: PeerAvatarArrival) => void;
}) {
  const presence = usePresenceOfUser(presenceKey);
  const signals = usePersonAvatarSignals(personKey, { mood: withMood });
  const ring = useRingDesign(ringRef ?? null);
  const worn = JSON.stringify(signals);
  useLayoutEffect(() => {
    onArrival({ ...(JSON.parse(worn) as PersonAvatarSignals), presence, ring });
  }, [worn, presence, ring, onArrival]);
  return null;
}

/**
 * **L'AVATAR QUI RÉSOUT SON CONTOUR** (#10946) — la moitié « contour » de
 * `PeerAvatar`, pour les hôtes qui tiennent déjà la présence (une rangée de
 * membres actifs, une pile de visages) et la passent eux-mêmes. La garde de
 * source (`avatar-ring-guard.test.ts`) exige que l'hôte DISE son contour —
 * `ringRef`, même `null`.
 */
export function RingedAvatar({ ringRef, ...props }: ComponentProps<typeof Avatar> & { readonly ringRef?: ServedProfileDecorItem | null | undefined }) {
  const resolved = useRingDesign(ringRef ?? null);
  const ring = props.ring ?? resolved;
  return <Avatar {...props} {...(ring === null ? {} : { ring })} />;
}
