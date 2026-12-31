import { useContext } from 'react';

import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { avatarMenuEntries } from '@/lib/view/avatar-menu';
import type { UserPresenceStatus } from '@/lib/api/types';
import { initialsOf } from '@/lib/view/conversation';
import type { ActiveMember } from '@/lib/view/top-active-members';
import type { StoryRingOf } from '@/lib/view/use-author-story-rings';
import { AuthorMoodsContext } from '@/lib/view/use-author-moods';
import { AuthorRingsContext } from '@/lib/profile-decor/author-ring';
import { ActivePeersContext, FocusedPeersContext, HerePeersContext } from '@/lib/view/use-conversation-viewing';

import { RingedAvatar } from './peer-avatar';
import { AvatarMenuTrigger } from './avatar-menu';

/**
 * **LA PILE DES PARTICIPANTS LES PLUS ACTIFS** (#7830) — dans l'en-tête d'un
 * groupe, jusqu'à trois avatars chevauchés, chacun avec son anneau de story.
 * La sélection est la loi `topActiveMembers` (`lib/view/top-active-members.ts`).
 *
 * LES GESTES, RÈGLE COMMUNE AU WEB ET À iOS (#7831, l'issue jumelle) : le
 * TOUCHER ouvre la story quand elle n'a pas encore été vue, sinon le profil
 * (`identityTarget`) ; l'APPUI LONG ouvre le menu
 * d'avatar (#7828), dans l'ordre de la loi : Voir la story (vue ou non) ·
 * Voir le profil · Détails de la conversation. Jamais « Écrire » : cette
 * pile ne porte aucune porte `onWrite`.
 *
 * Le chevauchement ne rogne pas les cibles : chaque lien d'avatar garde sa
 * boîte de 44 px (`.avatar-profile-link`, marges négatives), le premier
 * avatar passe au-dessus du suivant comme il est peint.
 */
const SIZE = 28;
const OVERLAP = 8;

export function ActiveMembersStack({
  members,
  accent,
  storyRingOf,
  onOpenDetails,
  presenceOf,
}: {
  readonly members: readonly ActiveMember[];
  /** La présence SERVIE de chaque membre (#9031) — vert, orange, gris ; « ici » (indigo) prime. */
  readonly presenceOf?: ((memberId: string) => UserPresenceStatus) | undefined;
  readonly accent: string;
  readonly storyRingOf?: StoryRingOf | undefined;
  readonly onOpenDetails?: (() => void) | undefined;
}) {
  const rings = useContext(AuthorRingsContext);
  const herePeers = useContext(HerePeersContext);
  const activePeers = useContext(ActivePeersContext);
  const focusedPeers = useContext(FocusedPeersContext);
  const moodOf = useContext(AuthorMoodsContext);
  if (members.length === 0) return null;
  /* UN VISAGE DÉCORÉ N'EST RECOUVERT PAR AUCUN VOISIN (#20532) : ses badges, posés hors du cadre, tomberaient sur lui. */
  const framed = (index: number): boolean => rings.has(members[index]?.id ?? '');
  const label = translate(currentInterfaceLanguage(), 'thread.header.active_members');

  return (
    <ul aria-label={label} className="flex shrink-0 items-center" data-active-members>
      {members.map((member, index) => {
        const ring = storyRingOf?.(member.id);
        const mood = moodOf(member.id);
        const moodPostId = moodOf.postOf?.(member.id);
        const entries = avatarMenuEntries({ username: member.username, storyRing: ring, details: onOpenDetails !== undefined, hasWriteDoor: false });
        return (
          <li
            key={member.id}
            data-active-member={member.id}
            className="relative grid place-items-center"
            style={{ marginInlineStart: index === 0 || framed(index) || framed(index - 1) ? 0 : -OVERLAP, zIndex: members.length - index }}
          >
            <AvatarMenuTrigger entries={entries} name={member.name} onOpenDetails={onOpenDetails}>
              <RingedAvatar
                ringRef={rings.get(member.id)}
                initials={initialsOf(member.name)}
                color={accent}
                size={SIZE}
                name={member.name}
                here={herePeers.includes(member.id)}
                hereActive={activePeers.includes(member.id)}
                hereFocused={focusedPeers.includes(member.id)}
                {...(presenceOf === undefined ? {} : { presence: presenceOf(member.id) })}
                {...(member.avatar === undefined ? {} : { src: member.avatar })}
                {...(member.username === undefined ? {} : { profileUsername: member.username })}
                {...(ring === undefined ? {} : { storyRing: ring })}
                {...(mood === undefined ? {} : { mood, ...(moodPostId === undefined ? {} : { moodPostId }) })}
              />
            </AvatarMenuTrigger>
          </li>
        );
      })}
    </ul>
  );
}
