import { memo } from 'react';

import { resolveFeedText } from '@/lib/feed/text';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { formatDistance, type MapPublication, type PublicationRow } from '@/lib/map/publications';

import { authorNameOf, kindLabel } from './map-publications-layer';

/**
 * **LES PUBLICATIONS DU CADRE, EN LISTE** (#21566, iso `UnifiedMapZoneList` d'iOS) — en mode liste, les publications
 * proches du centre de la vue, de la plus proche à la plus lointaine, chacune ouvrable ; c'est aussi ce qu'un lecteur
 * d'écran parcourt à la place de la carte. Elle se charge à toute échelle (#21600) ; sans publication, elle ne se monte
 * pas (#21420 : aucun « rien ici »), et un échec se dit dans la bannière de sa couche. Le mode se choisit au bouton
 * flottant (`unified-map-chrome.tsx`). Le texte descend le Prisme du lecteur (`resolveFeedText`).
 */

/** Les lignes de publications, la plus proche d'abord : la liste du cadre et la feuille d'une zone les partagent. */
/** Une ligne : la publication et sa distance (`null` : aucune ne s'invente, la ligne la tait). */
type PublicationLine = MapPublication & { readonly distanceMeters: number | null };

export function PublicationRows<Row extends PublicationLine>({ language, rows, preferredLanguages, onOpen }: { readonly language: InterfaceLanguage; readonly rows: readonly Row[]; readonly preferredLanguages: readonly string[]; readonly onOpen: (row: Row) => void }) {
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
              className="grid min-h-[44px] w-full gap-0.5 rounded-card px-3 py-2 text-start transition-transform active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ backgroundColor: 'var(--color-panel)', border: '1px solid var(--color-border)' }}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-body font-semibold" style={{ color: 'var(--color-ink)' }}>
                  {author === '' ? kindLabel(language, row.kind) : author}
                </span>
                {row.distanceMeters === null ? null : (
                  <span className="shrink-0 text-caption" style={{ color: 'var(--color-ink-muted)' }}>
                    {formatDistance(language, row.distanceMeters)}
                  </span>
                )}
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
  preferredLanguages,
  onOpen,
}: {
  readonly language: InterfaceLanguage;
  readonly rows: readonly PublicationRow[];
  readonly preferredLanguages: readonly string[];
  readonly onOpen: (row: PublicationRow) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <section className="grid max-h-[40dvh] gap-2 overflow-y-auto rounded-card p-3" data-map-publications-list="" style={{ backgroundColor: 'var(--color-ios-surface)', border: '1px solid var(--color-border)' }}>
      <h2 className="text-title font-bold">{translateCircles(language, 'map.publications.list.title')}</h2>
      <PublicationRows language={language} rows={rows} preferredLanguages={preferredLanguages} onOpen={onOpen} />
    </section>
  );
});
