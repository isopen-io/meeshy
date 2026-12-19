import type { FriendSuggestion } from '@meeshy/shared/types/friend-suggestions';
import { entityBannerHeight } from '@/lib/view/entity-banner';

import { FriendGlass, PersonMarks } from '@/components/friend-glass';
import { Glyph } from '@/components/glyph';
import { RingedAvatar } from '@/components/peer-avatar';
import { primaryReasonOf, personOfSuggestion } from '@/lib/api/friend-suggestions';
import { personAccentOf } from '@/lib/discover/person-look';
import { personNameOf, type Relationship } from '@/lib/discover/view';
import { suggestionReasonLabel } from '@/lib/discover/suggestion-reason';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { ConnectionAction, type ConnectionHandlers } from '@/routes/discover-parts';
import { Link } from '@/routes/route-table';

/**
 * **LA BANDE DES SUGGESTIONS D'AMIS** (#21316) — sous les actions de démarrage
 * de la liste : une carte par personne proposée aujourd'hui, puis « Voir
 * tout », qui ouvre la vue Amis.
 *
 * **Défilement NATIF** : une liste en rangée qui défile sur son axe en ligne,
 * aimantée par `scroll-snap` (`proximity` : la bande ne retient personne) et
 * bornée par `overscroll-behavior-x` (arriver au bout ne lance pas le retour
 * arrière du navigateur). Aucun script ne déplace rien : la tabulation fait
 * défiler la carte focalisée dans le champ, et un lecteur d'écran lit une
 * liste nommée dont chaque entrée porte un lien (le profil) et deux boutons.
 *
 * **Le geste de la carte est celui de la recherche** (`ConnectionAction`) :
 * « Ajouter » devient « En attente » à l'instant où la demande entre dans le
 * panier des envoyées, et redevient « Ajouter » si l'envoi échoue.
 *
 * **La carte est en VERRE, à la couleur de la personne** (#21354,
 * `FriendGlass`) : son accent servi — sinon celui de son profil —, sa bannière
 * en en-tête, sa photo dans son contour équipé, le drapeau de son pays quand il
 * est servi, ses langues en puces, puis sa raison la plus forte. Aucune
 * présence : le contrat n'en sert pas.
 */
export const SUGGESTION_CARD_WIDTH = 160;
/** L'en-tête d'une petite carte : le 3:1 de la bannière à la largeur de la carte (`strip`). */
export const SUGGESTION_BANNER_HEIGHT = entityBannerHeight('strip', SUGGESTION_CARD_WIDTH);

const INK = 'var(--color-ios-ink)';
const INK_2 = 'var(--friend-ink-2, var(--color-ios-ink-2))';
const BRAND = 'var(--color-ios-brand)';
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2';
/** Le verre rogne ce qui déborde : l'anneau de focus d'un contrôle au bord de la carte se trace à l'intérieur. */
const INSET_FOCUS = 'focus-visible:outline-2 focus-visible:-outline-offset-2';
const CARD_STYLE = { width: SUGGESTION_CARD_WIDTH, scrollSnapAlign: 'start' } as const;

export type SuggestionRow = { readonly suggestion: FriendSuggestion; readonly relationship: Relationship };

function SuggestionCard({
  language,
  row,
  handlers,
  onDismiss,
}: {
  readonly language: InterfaceLanguage;
  readonly row: SuggestionRow;
  readonly handlers: ConnectionHandlers;
  readonly onDismiss: (suggestion: FriendSuggestion) => void;
}) {
  const { suggestion, relationship } = row;
  const person = personOfSuggestion(suggestion);
  const name = personNameOf(person, translate(language, 'discover.unknown'));
  const reason = primaryReasonOf(suggestion.reasons);
  const accent = personAccentOf({ id: suggestion.id, name, served: suggestion.accentColor });
  const identity = (
    <>
      <span aria-hidden="true" className="grid place-items-center" style={{ height: 58 }}>
        <RingedAvatar initials={initialsOf(name)} color={accent} size={56} name={name} ringRef={suggestion.profileDecor.avatarRing} {...(person.avatar === null ? {} : { src: person.avatar })} />
      </span>
      <span data-suggestion-name className="w-full truncate text-center text-body font-semibold" style={{ color: INK }}>
        {name}
      </span>
      {/* La ligne des marques garde sa place même vide : les gestes de deux cartes voisines restent alignés. */}
      <span className="grid w-full" style={{ minHeight: 18 }}>
        <PersonMarks language={language} languages={suggestion.languages} countryCode={suggestion.countryCode} className="justify-center" />
      </span>
      {reason === null ? null : (
        <span data-suggestion-reason={reason.kind} className="line-clamp-2 w-full text-center text-caption" style={{ color: INK_2, minHeight: '2lh' }}>
          {suggestionReasonLabel(language, reason)}
        </span>
      )}
    </>
  );
  return (
    <FriendGlass
      accent={accent}
      banner={{ photo: suggestion.bannerUrl, decor: suggestion.profileDecor, height: SUGGESTION_BANNER_HEIGHT }}
      data-suggestion={suggestion.id}
      data-relationship={relationship.kind}
      className="grid shrink-0 content-start justify-items-center rounded-hero px-2 pt-2"
      style={CARD_STYLE}
    >
      {suggestion.username === '' ? (
        <span className="grid w-full justify-items-center gap-0.5">{identity}</span>
      ) : (
        <Link
          to="userProfile"
          params={{ username: suggestion.username }}
          draggable={false}
          data-suggestion-profile
          className={`btn-press grid w-full justify-items-center gap-0.5 rounded-hero ${INSET_FOCUS}`}
          style={{ outlineColor: BRAND }}
        >
          {identity}
        </Link>
      )}
      {/* La cible de 44 du geste remonte de 6 sur la marge de la raison : sa capsule de 30 ne bouge pas d'un pixel de plus. */}
      <span className="-mt-1.5 grid">
        <ConnectionAction language={language} person={person} name={name} relationship={relationship} handlers={handlers} />
      </span>
      <button
        type="button"
        data-suggestion-dismiss
        aria-label={translate(language, 'friends.suggestions.dismissLabel', { name })}
        onClick={() => onDismiss(suggestion)}
        className={`btn-press absolute top-0 end-0 grid size-11 place-items-center rounded-full ${INSET_FOCUS}`}
        style={{ outlineColor: BRAND }}
      >
        <span className="friend-glass__disc">
          <Glyph name="x" size={12} />
        </span>
      </button>
    </FriendGlass>
  );
}

export function FriendSuggestionsStrip({
  language,
  rows,
  handlers,
  onDismiss,
}: {
  readonly language: InterfaceLanguage;
  readonly rows: readonly SuggestionRow[];
  readonly handlers: ConnectionHandlers;
  readonly onDismiss: (suggestion: FriendSuggestion) => void;
}) {
  if (rows.length === 0) return null;
  const title = translate(language, 'friends.section.suggestions');
  return (
    <section data-friend-suggestions aria-label={title} className="grid gap-2 pt-3">
      <h2 className="px-4 text-caption font-semibold uppercase" style={{ color: INK_2 }}>
        {title}
      </h2>
      <ul
        data-friend-suggestions-track
        className="scrollbar-none flex gap-2 overflow-x-auto px-4 pb-2"
        style={{ scrollSnapType: 'x proximity', scrollPaddingInline: 16, overscrollBehaviorX: 'contain', touchAction: 'pan-x pan-y' }}
      >
        {rows.map((row) => (
          <SuggestionCard key={row.suggestion.id} language={language} row={row} handlers={handlers} onDismiss={onDismiss} />
        ))}
        <li className="grid shrink-0" style={{ width: SUGGESTION_CARD_WIDTH, scrollSnapAlign: 'start' }}>
          <Link
            to="discover"
            draggable={false}
            data-suggestions-see-all
            className={`btn-press grid h-full place-content-center justify-items-center gap-2 rounded-hero px-2 py-3 text-body font-semibold ${FOCUS}`}
            style={{ color: BRAND, border: '1px solid var(--color-edge)', outlineColor: BRAND, minHeight: 44 }}
          >
            <span className="grid size-11 place-items-center rounded-full" style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-brand) 14%, transparent)' }}>
              <Glyph name="users" size={20} />
            </span>
            {translate(language, 'friends.suggestions.seeAll')}
          </Link>
        </li>
      </ul>
    </section>
  );
}
