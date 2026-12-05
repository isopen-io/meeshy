import { Glyph, GlyphSvg } from '@/components/glyph';
import { ROW_MENU_GLYPHS } from '@/components/glyphs-row-menu';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { PeerAvatar } from '@/components/peer-avatar';
import type { PersonSummary } from '@/lib/api/friend-requests';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { initialsOf, participantAvatarOf } from '@/lib/view/conversation';
import { colorForName } from '@meeshy/shared/utils/conversation-colors';

/**
 * UNE RANGÉE, DEUX SENS. `selected` ABSENT ⇒ mode direct, la rangée OUVRE une
 * conversation et ne se déclare rien. `selected` présent ⇒ mode groupe, la
 * rangée est une case à cocher et le DIT (`aria-pressed`) : sans cela, un
 * lecteur d'écran entendrait « bouton », toucherait, et n'apprendrait jamais
 * que quelqu'un vient d'être ajouté.
 *
 * Le nom et le `@pseudo` se lisent sur deux lignes (`NewConversationView.swift:590-599`) :
 * la recherche compare aussi le pseudo, et deux homonymes se distinguent. Une
 * personne BLOQUÉE est rendue à moitié, désactivée, et le dit à droite
 * (`NewConversationView.swift:619-635`) : l'appui ne part jamais jusqu'au refus serveur.
 */
export function PersonRow(props: {
  readonly person: PersonSummary;
  readonly disabled: boolean;
  readonly opening: boolean;
  readonly blocked: boolean;
  readonly selected?: boolean;
  readonly onPick: (participantId: string) => void;
}) {
  const language = currentInterfaceLanguage();
  const name = props.person.displayName ?? props.person.username;
  const handle = props.person.displayName === null ? null : `@${props.person.username}`;
  const blockedText = props.blocked ? translate(language, 'discover.connection.blocked') : null;
  const accessibleName = [name, handle, blockedText].filter((part): part is string => part !== null).join(', ');
  /* LA PHOTO (#6975) — `PersonSummary.avatar` est servi, et la surface
     VOISINE la passait déjà (`discover-parts.tsx:222`) : deux listes de
     personnes, la même donnée, un visage d'un côté et des initiales de
     l'autre. */
  const photo = participantAvatarOf(props.person);
  const choosing = props.selected !== undefined && !props.blocked;
  return (
    <li>
      <button
        type="button"
        disabled={props.disabled || props.blocked}
        data-person={props.person.id}
        aria-label={accessibleName}
        {...(choosing ? { 'aria-pressed': props.selected } : {})}
        {...(props.opening ? { 'aria-busy': true } : {})}
        onClick={() => props.onPick(props.person.id)}
        className={`flex w-full items-center gap-3 px-4 py-3 text-start ${props.opening ? '' : 'disabled:opacity-50'}`}
        style={{ minHeight: 44 }}
      >
        <PeerAvatar
          presenceKey={props.person.id}
          ringRef={props.person.ring}
          initials={initialsOf(name)}
          color={colorForName(name)}
          size={40}
          {...(photo === undefined ? {} : { src: photo })}
        />
        <span className="grid min-w-0 flex-1">
          <span data-person-name className="truncate text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
            {name}
          </span>
          {handle === null ? null : (
            <span data-person-handle className="truncate text-caption" style={{ color: 'var(--color-ios-ink-3)' }}>
              {handle}
            </span>
          )}
        </span>
        {blockedText === null ? null : (
          <span className="flex shrink-0 items-center gap-1 text-caption font-semibold" style={{ color: 'var(--color-error)' }}>
            <GlyphSvg glyph={ROW_MENU_GLYPHS.handPalm} size={14} />
            <span data-person-blocked>{blockedText}</span>
          </span>
        )}
        {choosing ? (
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-full"
            style={{
              border: props.selected === true ? 'none' : '1px solid color-mix(in srgb, var(--color-ios-ink-3) 50%, transparent)',
              color: 'var(--color-ios-on-brand)',
            }}
          >
            {props.selected === true ? (
              <span data-person-check className="new-person-check grid size-6 place-items-center rounded-full" style={{ backgroundColor: 'var(--color-ios-brand)' }}>
                <Glyph name="check" size={12} />
              </span>
            ) : null}
          </span>
        ) : null}
        {props.opening ? (
          <span data-person-opening aria-hidden="true" className="grid size-6 shrink-0 place-items-center">
            <span className="new-person-spinner" />
          </span>
        ) : null}
      </button>
    </li>
  );
}

const SKELETON_ROWS = [0, 1, 2, 3, 4, 5] as const;

/**
 * L'ATTENTE À FROID DES AMIS — six rangées à la géométrie de `PersonRow` (cercle de 40, deux lignes),
 * comme `NewConversationView.swift:505-536` : la liste remplace ses squelettes sans que le contenu saute.
 * Seul le conteneur parle, une fois, par le libellé de chargement.
 */
export function FriendsSkeleton() {
  return (
    <ul aria-busy="true" aria-label={translate(currentInterfaceLanguage(), 'newConversation.friends.loading')}>
      {SKELETON_ROWS.map((index) => (
        <li key={index} data-person-skeleton className="flex items-center gap-3 px-4 py-3" style={{ minHeight: 44 }}>
          <MeeshySkeleton shape={{ kind: 'circle', diameter: 40 }} />
          <span className="grid flex-1 gap-1.5">
            <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.5, height: 15 }} />
            <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.3, height: 11 }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
