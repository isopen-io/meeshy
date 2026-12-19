import { Glyph } from '@/components/glyph';
import { MeeshyGlassButtonFace } from '@/components/kit/meeshy-glass-button';
import { SharedLocationsMap } from '@/components/shared-locations-map';
import { entryFocus, entrySelectedPersonId } from '@/lib/map/unified-map-rules';
import { mapOpeningOf } from '@/lib/shared-locations/map-person';
import { useOptionalRoute } from '@/lib/router';
import { translate } from '@/lib/i18n-catalog';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import { returnToOrigin } from '@/lib/view/header-back';
import { Link } from '@/routes/route-table';

/**
 * **LA CARTE UNIFIÉE** (#16984, #22651, iso `UnifiedMapScreen` d'iOS) — `/positions`, une carte PLEIN ÉCRAN : la
 * densité des publications dessous, les personnes qui me partagent leur position dessus, le chrome par-dessus. Son
 * adresse garde ses paramètres (`?person=`, `?share=1`) et gagne la porte du Feed (`?focus=publications`) et un lieu
 * (`?at=`) : `mapOpeningOf` les lit, `entryFocus` en tire la couche qui a le focus.
 *
 * L'en-tête n'a plus de bande : le retour est un disque de verre posé sur la carte, et le titre reste pour le lecteur
 * d'écran seul.
 */
export function SharedLocationsHeader({ title = '' }: { readonly title?: string }) {
  const language = currentInterfaceLanguage();
  return (
    <header className="contents">
      <Link
        to="discover"
        replace
        onClick={returnToOrigin}
        aria-label={translate(language, 'common.back')}
        className="btn-press grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ outlineColor: 'var(--color-ios-brand)' }}
      >
        <MeeshyGlassButtonFace size={44} glyph={<Glyph name="caretLeft" size={20} className="rtl:-scale-x-100" />} glyphTint="var(--color-ios-brand)" tone="theme" />
      </Link>
      <h1 className="sr-only">{title}</h1>
    </header>
  );
}

export default function SharedLocationsScreen() {
  const language = currentInterfaceLanguage();
  const ready = useCirclesCatalog(language);
  const search = useOptionalRoute()?.search ?? new URLSearchParams();
  const opening = mapOpeningOf(search);
  const person = entrySelectedPersonId(opening.entry);
  const sought = search.get('q');
  return (
    <main className="relative h-dvh w-full overflow-hidden" style={{ backgroundColor: 'var(--color-bg-sunken)' }}>
      <SharedLocationsMap
        key={search.toString()}
        language={language}
        openSharing={opening.opensSharing}
        initialFocus={entryFocus(opening.entry)}
        at={opening.at}
        back={<SharedLocationsHeader title={ready ? translateCircles(language, 'positions.title') : ''} />}
        {...(person === null ? {} : { focusUserId: person })}
        {...(sought === null ? {} : { initialSearch: sought })}
      />
    </main>
  );
}
