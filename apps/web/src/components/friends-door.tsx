import { friendsAttentionCount, type FriendsAttention } from '@meeshy/shared/utils/friends-attention';

import { Glyph } from '@/components/glyph';
import { UnreadCornerBadge, unreadBadgeText } from '@/components/unread-badge';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useFriendsAttention } from '@/lib/view/use-friends-attention';
import { Link } from '@/routes/route-table';

/**
 * **LA PORTE « AMIS » DES EN-TÊTES** (#21315) — elle ouvre la vue Amis
 * (`/discover`) depuis Chats et depuis le Feed, et porte la pastille des
 * demandes reçues que le barreau « Découvrir » de l'échelle portait (#6321).
 *
 * Le compte vient du panier `received` (`use-pending-friend-requests.ts`) :
 * accepter ou refuser le fait baisser au geste. La pastille est décorative ;
 * c'est le NOM du lien qui dit le compte, une fois (« Amis, 3 demandes
 * reçues », « 99+ » au-delà d'une page).
 *
 * **Elle porte aussi le jeu entre amis** (#21586, `use-friends-attention.ts`) : l'invitation en duo qui attend ma
 * réponse entre dans le chiffre ; le duo en cours dont ma part reste à faire pose une flamme SANS chiffre. Le nom
 * dit chacun, à la suite des demandes.
 */
export type FriendsDoorGame = Pick<FriendsAttention, 'duoInvitation' | 'play'>;

const NO_GAME: FriendsDoorGame = { duoInvitation: false, play: false };

/** Le nom du lien : « Amis », puis les demandes, puis le duo. */
export function friendsDoorLabel(language: InterfaceLanguage, pending: number, game: FriendsDoorGame = NO_GAME): string {
  const requests =
    pending <= 0
      ? translate(language, 'friends.title')
      : translate(language, pending === 1 ? 'friends.door.requests.one' : 'friends.door.requests.other', { count: unreadBadgeText(pending) });
  const invited = game.duoInvitation ? translate(language, 'friends.door.duo.invited') : '';
  const play = game.play ? translate(language, 'friends.door.duo.play') : '';
  return `${requests}${invited}${play}`;
}

/**
 * La flamme du jeu entre amis : au coin opposé du chiffre, sans chiffre, décorative — le nom du lien la dit.
 */
const PLAY_BADGE_SIZE = 16;

function PlayCornerBadge() {
  return (
    <span
      data-friends-play
      aria-hidden="true"
      className="pointer-events-none absolute grid place-items-center rounded-chip"
      style={{
        top: '50%',
        left: '50%',
        width: PLAY_BADGE_SIZE,
        height: PLAY_BADGE_SIZE,
        transform: 'translate(calc(-50% + 16px), calc(-50% + 14px))',
        backgroundColor: 'var(--color-warning)',
        color: 'var(--color-on-status)',
      }}
    >
      <Glyph name="flameFill" size={10} />
    </span>
  );
}

/**
 * `plain` : le glyphe nu, à la cote de ses voisins de l'en-tête du Feed (création, Réels) ; par défaut, le disque
 * teinté des portes de l'en-tête de la liste.
 */
export function FriendsDoor({ language, plain = false }: { readonly language: InterfaceLanguage; readonly plain?: boolean }) {
  const attention = useFriendsAttention();
  return (
    <Link
      to="discover"
      data-friends-door
      draggable={false}
      aria-label={friendsDoorLabel(language, attention.requests, attention)}
      className="btn-press relative grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
    >
      {plain ? (
        <Glyph name="users" size={22} />
      ) : (
        <span
          className="grid size-8 place-items-center rounded-chip"
          style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-brand) 14%, transparent)' }}
        >
          <Glyph name="users" size={16} />
        </span>
      )}
      <UnreadCornerBadge count={friendsAttentionCount(attention)} ink="var(--color-on-status)" pose="door" />
      {attention.play ? <PlayCornerBadge /> : null}
    </Link>
  );
}
