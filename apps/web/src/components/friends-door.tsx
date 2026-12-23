import '@/styles/friends-door.css';
import { friendsAttentionCount } from '@meeshy/shared/utils/friends-attention';

import { Glyph } from '@/components/glyph';
import { MeeshyGlassButtonFace } from '@/components/kit/meeshy-glass-button';
import { UnreadCornerBadge, unreadBadgeText } from '@/components/unread-badge';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { FriendsDoorLevel } from '@/lib/relations/friends-door-signals';
import { relationLevelIcon, relationLevelLabel } from '@/lib/relations/level-labels';
import type { IntervalClock } from '@/lib/view/interval-clock';
import { useFriendsAttention } from '@/lib/view/use-friends-attention';
import { useFriendsDoorLevel, useFriendsDoorSignals } from '@/lib/view/use-friends-door-signals';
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
 * réponse entre dans le chiffre, et le nom la dit à la suite des demandes.
 *
 * **Et les nouveaux amis suggérés** (#26118) : les personnes proposées depuis la dernière ouverture de la vue Amis
 * entrent dans le chiffre ; l'ouvrir les en retire.
 *
 * **Et le cercle qui m'attend** (#22738, `friendsDoorSignals`) : au coin opposé du chiffre, l'icône centrale du
 * niveau — Sang, Proche, Ami, Connaissance, du plus élevé au plus bas. Plusieurs niveaux : l'icône change toutes
 * les trois secondes. Aucun : aucune pastille. Le nom du lien dit les niveaux. Aucune flamme ne monte sur le
 * bouton : la flamme est l'icône du Proche, et les séries restent dans les lignes d'amis.
 */
export type FriendsDoorReasons = { readonly duoInvitation?: boolean; readonly newSuggestions?: number; readonly levels?: readonly FriendsDoorLevel[] };

/** Le nom du lien : « Amis », puis les demandes, puis l'invitation en duo, les nouveaux amis suggérés, et les cercles qui attendent. */
export function friendsDoorLabel(language: InterfaceLanguage, pending: number, reasons: FriendsDoorReasons = {}): string {
  const requests =
    pending <= 0
      ? translate(language, 'friends.title')
      : translate(language, pending === 1 ? 'friends.door.requests.one' : 'friends.door.requests.other', { count: unreadBadgeText(pending) });
  const invited = reasons.duoInvitation === true ? translate(language, 'friends.door.duo.invited') : '';
  const suggested = reasons.newSuggestions ?? 0;
  const suggestions = suggested <= 0 ? '' : translate(language, 'friends.door.new', { count: unreadBadgeText(suggested) });
  const levels = reasons.levels ?? [];
  const circles =
    levels.length === 0
      ? ''
      : translate(language, 'friends.door.circles', {
          levels: new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(levels.map((level) => relationLevelLabel(language, level))),
        });
  return `${requests}${invited}${suggestions}${circles}`;
}

/** L'icône du niveau qui m'attend : décorative — le nom du lien la dit. Remontée à chaque changement, elle rejoue son entrée. */
function LevelCornerBadge({ level }: { readonly level: FriendsDoorLevel }) {
  return (
    <span data-friends-level={level} aria-hidden="true" className="friends-door-level">
      <span key={level} className="friends-door-level__icon">
        {relationLevelIcon(level)}
      </span>
    </span>
  );
}

/**
 * `plain` : le glyphe nu, à la cote de ses voisins de l'en-tête du Feed (création, Réels) ; par défaut, le disque
 * de verre du kit des portes de l'en-tête de la liste. `clock` : l'horloge de la rotation, celle de l'application
 * par défaut.
 */
export function FriendsDoor({ language, plain = false, clock }: { readonly language: InterfaceLanguage; readonly plain?: boolean; readonly clock?: IntervalClock }) {
  const attention = useFriendsAttention();
  const levels = useFriendsDoorSignals();
  const level = useFriendsDoorLevel(levels, clock);
  const pending = friendsAttentionCount(attention);
  return (
    <Link
      to="discover"
      data-friends-door
      draggable={false}
      aria-label={friendsDoorLabel(language, attention.requests, { duoInvitation: attention.duoInvitation, newSuggestions: attention.newSuggestions, levels })}
      className="btn-press relative grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
    >
      {plain ? (
        <Glyph name="users" size={22} />
      ) : (
        <MeeshyGlassButtonFace size={40} glyph={<Glyph name="users" size={16} />} glyphTint="var(--color-ios-brand)" tone="theme" tint="card" />
      )}
      <UnreadCornerBadge count={pending} ink="var(--color-on-status)" pose="door" />
      {level === null ? null : <LevelCornerBadge level={level} />}
    </Link>
  );
}
