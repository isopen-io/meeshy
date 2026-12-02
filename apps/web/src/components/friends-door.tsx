import { Glyph } from '@/components/glyph';
import { UnreadCornerBadge, unreadBadgeText } from '@/components/unread-badge';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { usePendingFriendRequestCount } from '@/lib/view/use-pending-friend-requests';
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
 */
export function friendsDoorLabel(language: InterfaceLanguage, pending: number): string {
  if (pending <= 0) return translate(language, 'friends.title');
  return translate(language, pending === 1 ? 'friends.door.requests.one' : 'friends.door.requests.other', { count: unreadBadgeText(pending) });
}

/**
 * `plain` : le glyphe nu, à la cote de ses voisins de l'en-tête du Feed (création, Réels) ; par défaut, le disque
 * teinté des portes de l'en-tête de la liste.
 */
export function FriendsDoor({ language, plain = false }: { readonly language: InterfaceLanguage; readonly plain?: boolean }) {
  const pending = usePendingFriendRequestCount();
  return (
    <Link
      to="discover"
      data-friends-door
      draggable={false}
      aria-label={friendsDoorLabel(language, pending)}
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
      <UnreadCornerBadge count={pending} ink="var(--color-on-status)" pose="door" />
    </Link>
  );
}
