import '@/styles/kit-motion.css';
import '@/styles/list-search-bar.css';
import { useRef, type ReactNode, type Ref } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { LIST_CHROME_GLYPHS } from '@/components/glyphs-list-chrome';
import { GLOBAL_SEARCH_PARAM } from '@/components/list-search-mounts';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useLayerPresence } from '@/lib/view/layer-presence';
import { searchBarExpanded, searchPlateShare } from '@/lib/view/search-bar-reveal';
import { Link } from '@/routes/route-table';

/**
 * **LA BARRE DE RECHERCHE DE LA LISTE** — miroir de `ConversationListView+BottomBar.swift` (#21704).
 *
 * - Le focus se porte sur la BOÎTE (`field-box`, #5816) : elle rebondit à 1,02, se cerne de 2 px en couleur de
 *   marque et grossit la loupe à 1,15 (lignes 72-80 et 134-156 d'iOS) — `styles/list-search-bar.css`.
 * - L'effacement entre en pop, se touche sur 44 px, porte son nom et rend la main au champ (194-204).
 * - « Recherche globale » est toujours là, en fin de barre (115-127), et emporte la requête en cours.
 * - Au focus d'un champ vide, SES communautés montent au-dessus de la barre et en redescendent en fondu
 *   (53, 60) : la valeur est tenue le temps de la sortie (`useLayerPresence`).
 * - UNE plaque, UN verre (#25393) : au repos, une capsule de la moitié de la largeur, centrée ; au focus (ou tant
 *   qu'une requête filtre), toute la largeur, et les communautés paraissent DANS la plaque, au-dessus du champ —
 *   comme la plaque de saisie porte la réponse au-dessus de sa ligne.
 */
export type ListSearchBarProps = {
  readonly language: InterfaceLanguage;
  readonly query: string;
  readonly onQuery: (next: string) => void;
  readonly focused: boolean;
  readonly onFocusChange: (focused: boolean) => void;
  readonly away: boolean;
  readonly reduced: boolean;
  readonly barRef: Ref<HTMLDivElement>;
  /** La bande de SES communautés, rendue DANS la plaque au-dessus du champ ; `null` ⇒ aucune. */
  readonly communities: (() => ReactNode) | null;
};

const BAR_HIDDEN_SHIFT = 'translateY(calc(100% + 16px))';
const BAR_GLASS = 'glass-prominent glass-card';

export function ListSearchBar({ language, query, onQuery, focused, onFocusChange, away, reduced, barRef, communities }: ListSearchBarProps) {
  const field = useRef<HTMLInputElement | null>(null);
  const band = useLayerPresence(communities);
  const expanded = searchBarExpanded({ focused, query });
  const keepFocus = (event: { preventDefault: () => void }): void => event.preventDefault();

  const clear = (): void => {
    onQuery('');
    field.current?.focus();
  };

  return (
    <div
      ref={barRef}
      data-search-bar
      data-search-bar-away={away ? 'true' : 'false'}
      inert={away}
      className="pointer-events-auto absolute inset-x-0 bottom-0 px-4 pt-2 pb-safe"
      style={{
        transform: away ? BAR_HIDDEN_SHIFT : 'translateY(0)',
        opacity: away ? 0 : 1,
        transition: reduced ? 'none' : 'transform 250ms ease-out, opacity 250ms ease-out',
      }}
    >
      <div
        data-search-plate
        data-expanded={expanded ? 'true' : 'false'}
        className={`${BAR_GLASS} mx-auto`}
        style={{ width: `${searchPlateShare(expanded) * 100}%`, borderRadius: 22, border: '1px solid var(--color-edge)' }}
      >
        {band.value === null ? null : (
          <div data-search-communities-band data-leaving={band.leaving ? '' : undefined} inert={band.leaving || undefined}>
            {band.value()}
          </div>
        )}
        <div
          data-search-box
          data-focused={focused ? 'true' : 'false'}
          className="field-box flex items-center gap-2 py-0.5 ps-4 pe-1"
          style={{ borderRadius: 22 }}
        >
          <span data-search-loupe className="flex shrink-0" style={{ color: 'var(--color-ios-ink-2)' }}>
            <Glyph name="magnifyingGlass" size={16} />
          </span>
          <input
            ref={field}
            type="search"
            value={query}
            onInput={(event) => onQuery(event.currentTarget.value)}
            onChange={() => undefined}
            onFocus={() => onFocusChange(true)}
            onBlur={() => onFocusChange(false)}
            placeholder={translate(language, 'list.search.placeholder')}
            aria-label={translate(language, 'list.search.label')}
            className="w-0 min-w-0 flex-1 bg-transparent py-2 text-input outline-none placeholder:text-ios-ink-3 [&::-webkit-search-cancel-button]:appearance-none"
          />
          {query === '' ? null : (
            <button
              type="button"
              data-search-clear
              onPointerDown={keepFocus}
              onClick={clear}
              aria-label={translate(language, 'list.search.clear')}
              className="btn-press grid size-11 shrink-0 place-items-center rounded-full"
              style={{ color: 'var(--color-error)' }}
            >
              <Glyph name="x" size={14} />
            </button>
          )}
          <Link
            to="list"
            search={{ [GLOBAL_SEARCH_PARAM]: query }}
            data-search-global
            onPointerDown={keepFocus}
            aria-label={translate(language, 'list.search.global')}
            className="btn-press grid size-11 shrink-0 place-items-center rounded-full"
            style={{ color: 'var(--color-ios-ink)' }}
          >
            <GlyphSvg glyph={LIST_CHROME_GLYPHS.listMagnifyingGlass} size={20} />
          </Link>
        </div>
      </div>
    </div>
  );
}
