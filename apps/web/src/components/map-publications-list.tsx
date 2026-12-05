import { memo } from 'react';

import { resolveFeedText } from '@/lib/feed/text';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { formatDistance, PUBLICATION_MODES, type PublicationMode, type PublicationRow } from '@/lib/map/publications';

import { authorNameOf, kindLabel } from './map-publications-layer';

/**
 * **LES PUBLICATIONS DU CADRE, EN LISTE, ET LE CHOIX DU MODE** (#21566, iso `UnifiedMapZoneList` d'iOS) — en mode
 * liste, les publications proches du centre de la vue, de la plus proche à la plus lointaine, chacune ouvrable ;
 * c'est aussi ce qu'un lecteur d'écran parcourt à la place de la carte. Elle se charge à toute échelle (#21600) :
 * jamais de liste vide parce que la vue est large. Le texte descend le Prisme du lecteur (`resolveFeedText`).
 */

type ModeKey = 'map.publications.mode.density' | 'map.publications.mode.pins' | 'map.publications.mode.list';
const MODE_KEY = { density: 'map.publications.mode.density', pins: 'map.publications.mode.pins', list: 'map.publications.mode.list' } as const satisfies Readonly<Record<PublicationMode, ModeKey>>;

export const MapPublicationModeSwitch = memo(function MapPublicationModeSwitch({
  language,
  mode,
  onChange,
}: {
  readonly language: InterfaceLanguage;
  readonly mode: PublicationMode;
  readonly onChange: (mode: PublicationMode) => void;
}) {
  return (
    <div role="radiogroup" aria-label={translateCircles(language, 'map.publications.mode.label')} data-map-publication-mode={mode} className="flex gap-1 rounded-card p-1" style={{ backgroundColor: 'var(--color-panel)', border: '1px solid var(--color-border)' }}>
      {PUBLICATION_MODES.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === mode}
          data-map-publication-mode-option={option}
          onClick={() => onChange(option)}
          className="min-h-[44px] flex-1 rounded-chip px-3 text-caption font-semibold transition-[color,background-color,transform] active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2"
          style={option === mode ? { backgroundColor: 'var(--color-brand)', color: 'var(--color-ios-on-brand)' } : { color: 'var(--color-ink)' }}
        >
          {translateCircles(language, MODE_KEY[option])}
        </button>
      ))}
    </div>
  );
});

/** Les lignes de publications, la plus proche d'abord : la liste du cadre et la feuille d'une zone les partagent. */
export function PublicationRows({ language, rows, preferredLanguages, onOpen }: { readonly language: InterfaceLanguage; readonly rows: readonly PublicationRow[]; readonly preferredLanguages: readonly string[]; readonly onOpen: (row: PublicationRow) => void }) {
  return (
    <ul className="grid gap-1">
      {rows.map((row) => {
        const text = resolveFeedText({ preferredLanguages, originalLanguage: row.post.originalLanguage, translations: row.post.translations, content: row.post.content ?? '' }).text;
        const author = authorNameOf(row);
        return (
          <li key={row.id}>
            <button
              type="button"
              data-map-publication-row={row.id}
              onClick={() => onOpen(row)}
              className="grid min-h-[44px] w-full gap-0.5 rounded-card px-3 py-2 text-start transition-transform active:scale-[0.99] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ backgroundColor: 'var(--color-panel)', border: '1px solid var(--color-border)' }}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-body font-semibold" style={{ color: 'var(--color-ink)' }}>
                  {author === '' ? kindLabel(language, row.kind) : author}
                </span>
                <span className="shrink-0 text-caption" style={{ color: 'var(--color-ink-muted)' }}>
                  {formatDistance(language, row.distanceMeters)}
                </span>
              </span>
              <span className="flex items-baseline gap-2">
                <span data-map-publication-kind={row.kind} className="shrink-0 text-caption font-semibold" style={{ color: 'var(--color-ink-muted)' }}>
                  {kindLabel(language, row.kind)}
                </span>
                {text === '' ? null : (
                  <span className="line-clamp-2 min-w-0 text-caption" style={{ color: 'var(--color-ink)' }}>
                    {text}
                  </span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export const MapPublicationsList = memo(function MapPublicationsList({
  language,
  rows,
  settled,
  failed,
  preferredLanguages,
  onOpen,
}: {
  readonly language: InterfaceLanguage;
  readonly rows: readonly PublicationRow[];
  /** La page du cadre est arrivée : avant, une liste vide ne se dit pas vide. */
  readonly settled: boolean;
  readonly failed: boolean;
  readonly preferredLanguages: readonly string[];
  readonly onOpen: (row: PublicationRow) => void;
}) {
  if (failed && rows.length === 0) {
    return (
      <p role="alert" className="text-body" style={{ color: 'var(--color-ink)' }}>
        {translateCircles(language, 'map.publications.failed')}
      </p>
    );
  }
  return (
    <section className="grid gap-2" data-map-publications-list="">
      <h2 className="text-title font-bold">{translateCircles(language, 'map.publications.list.title')}</h2>
      {rows.length === 0 && !settled ? null : rows.length === 0 ? (
        <p data-map-publications-empty="" className="text-body" style={{ color: 'var(--color-ink-muted)' }}>
          {translateCircles(language, 'map.publications.list.empty')}
        </p>
      ) : (
        <PublicationRows language={language} rows={rows} preferredLanguages={preferredLanguages} onOpen={onOpen} />
      )}
    </section>
  );
});
