import '@/styles/kit-motion.css';
import '@/styles/chip-motion.css';
import '@/styles/list-filter-chips.css';
import { useState, type CSSProperties } from 'react';

import { FILTER_HUES, filterLabel, LIST_FILTERS, type ListFilter, type ListSelection } from '@/lib/lens/filters';
import { rowMenuText } from '@/lib/i18n-row-menu-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **LES PUCES DE LA LISTE : QUATRE AU REPOS, LE RARE DERRIÈRE « PLUS »** (épure #18361, règle 6).
 *
 * Tous · Non lus · Personnel · Privée sont l'usage nominal ; Ouvertes, Globales, Channels, Favoris, Épinglés et
 * Archivées se rangent derrière « Plus » au lieu de déborder hors de l'écran. Rien n'est retiré : « Plus » les ouvre
 * dans l'ordre des puces, et une puce rangée qui est POSÉE reste à l'écran — jamais un filtre actif qu'on ne voit pas.
 *
 * La composition de la sélection (`toggleFilter`) reste l'affaire de l'hôte : ce composant ne fait que montrer.
 *
 * Une puce qu'on allume rebondit (`ConversationListView+FilterChips.swift:13-40`) : l'état actif est une couche
 * de fond qui paraît en opacité, et les puces que « Plus » révèle montent en décalé. Seuls `transform` et `opacity`
 * s'animent ; chaque puce étend sa cible verticale à 44 px.
 */
const AT_REST: readonly ListFilter[] = ['all', 'unread', 'personal', 'private'];

const chipClass = 'list-chip btn-press isolate rounded-chip px-3 py-1.5 text-title font-medium whitespace-nowrap';

const chipStyle = (active: boolean, hue: string | null): CSSProperties =>
  hue === null
    ? { backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink-2)', border: '0.5px solid var(--color-edge)' }
    : ({ '--list-chip-hue': hue, color: active ? 'var(--color-ios-ink)' : 'var(--color-ios-ink-2)' } as CSSProperties);

function ChipFill({ active }: { readonly active: boolean }) {
  return <span data-list-chip-fill="" aria-hidden="true" className="list-chip__fill" style={{ opacity: active ? 1 : 0 }} />;
}

export function ListFilterChips({
  selection,
  language,
  onToggle,
}: {
  readonly selection: ListSelection;
  readonly language: InterfaceLanguage;
  readonly onToggle: (filter: ListFilter) => void;
}) {
  const [opened, setOpened] = useState(false);
  const [popped, setPopped] = useState<ListFilter | null>(null);
  const resting = LIST_FILTERS.filter((filter) => AT_REST.includes(filter) || selection.includes(filter));
  const shown = opened ? LIST_FILTERS : resting;
  const revealed = shown.filter((filter) => !resting.includes(filter));
  const toggle = (filter: ListFilter, active: boolean) => {
    setPopped(active ? null : filter);
    onToggle(filter);
  };
  return (
    <ul className="flex gap-2 px-4 py-1.5">
      {shown.map((filter) => {
        const active = selection.includes(filter);
        const rank = revealed.indexOf(filter);
        return (
          <li
            key={filter}
            className={rank < 0 ? undefined : 'list-chip-rise'}
            style={rank < 0 ? undefined : ({ '--list-chip-rank': String(rank) } as CSSProperties)}
          >
            <button
              type="button"
              data-list-filter={filter}
              onClick={() => toggle(filter, active)}
              aria-pressed={active}
              {...(active && popped === filter ? { 'data-popped': '' } : {})}
              data-list-chip-hued=""
              className={chipClass}
              style={chipStyle(active, FILTER_HUES[filter])}
            >
              <ChipFill active={active} />
              {filterLabel(filter, language)}
            </button>
          </li>
        );
      })}
      <li>
        <button
          type="button"
          data-list-filters-more
          onClick={() => setOpened(!opened)}
          aria-expanded={opened}
          className={chipClass}
          style={chipStyle(false, null)}
        >
          {rowMenuText(language, 'listFilter.more')}
        </button>
      </li>
    </ul>
  );
}
