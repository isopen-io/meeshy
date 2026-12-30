import { memo, useId } from 'react';
import type { NearbyDensityCell } from '@meeshy/shared/types/nearby-density';

import { resolveFeedText } from '@/lib/feed/text';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { dominantKind, formatDistance, zoneKinds, type MapPublication, type PublicationKind, type PublicationRow, type ZonePin } from '@/lib/map/publications';
import type { GeoPoint } from '@/lib/map/slippy';
import { zoneHeadline } from '@/lib/map/unified-map-zone';
import { sharedLocationDistanceMeters } from '@/lib/shared-locations/shared-location-sending';

import { authorNameOf, headlineText, kindLabel, zonePinLabel } from './map-publications-layer';

/**
 * **LES PUBLICATIONS DU CADRE, EN LISTE** (#21566, iso `UnifiedMapZoneList` d'iOS) — en mode liste, les publications
 * proches du centre de la vue, de la plus proche à la plus lointaine, chacune ouvrable ; c'est aussi ce qu'un lecteur
 * d'écran parcourt à la place de la carte. Elle se charge à toute échelle (#21600) ; sans publication, elle ne se monte
 * pas (#21420 : aucun « rien ici »), et un échec se dit dans la bannière de sa couche. Le mode se choisit au bouton
 * flottant (`unified-map-chrome.tsx`). Le texte descend le Prisme du lecteur (`resolveFeedText`).
 */

const ROW_CLASS = 'grid min-h-[44px] w-full gap-0.5 rounded-card px-3 py-2 text-start transition-transform active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2';
const ROW_STYLE = { backgroundColor: 'var(--color-panel)', border: '1px solid var(--color-border)' } as const;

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
              className={ROW_CLASS}
              style={ROW_STYLE}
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

const KINDS_KEY = { POST: 'map.kinds.POST', REEL: 'map.kinds.REEL', STORY: 'map.kinds.STORY', STATUS: 'map.kinds.STATUS' } as const satisfies Readonly<Record<PublicationKind, string>>;

/** Ce qu'une zone rassemble : son type dominant, ou les types qu'elle mêle ; rien pour une zone servie sans types. */
function zoneContents(language: InterfaceLanguage, cell: NearbyDensityCell, enabled: ReadonlySet<PublicationKind>): string | null {
  const kinds = zoneKinds(cell, enabled);
  if (kinds.length === 0) return null;
  if (dominantKind(cell, enabled) !== null) return headlineText(language, zoneHeadline(cell, enabled));
  return new Intl.ListFormat(language, { type: 'conjunction' }).format(kinds.map((kind) => translateCircles(language, KINDS_KEY[kind])));
}

function ZoneRows({ language, zones, enabled, me, onOpen }: { readonly language: InterfaceLanguage; readonly zones: readonly ZonePin[]; readonly enabled: ReadonlySet<PublicationKind>; readonly me: GeoPoint | null; readonly onOpen: (cell: NearbyDensityCell) => void }) {
  return (
    <ul className="grid gap-1">
      {zones.map(({ cell, count }) => {
        const away = me === null ? null : translateCircles(language, 'map.zone.fromMe', { distance: formatDistance(language, sharedLocationDistanceMeters(me, { latitude: cell.cellLat, longitude: cell.cellLng })) });
        const detail = [zoneContents(language, cell, enabled), away].filter((part) => part !== null).join(' · ');
        return (
          <li key={`${cell.cellLat},${cell.cellLng}`}>
            <button type="button" data-map-zone-row={`${cell.cellLat},${cell.cellLng}`} onClick={() => onOpen(cell)} className={ROW_CLASS} style={ROW_STYLE}>
              <span className="text-body font-semibold" style={{ color: 'var(--color-ink)' }}>
                {zonePinLabel(language, count)}
              </span>
              {detail === '' ? null : (
                <span className="text-caption" style={{ color: 'var(--color-ink-muted)' }}>
                  {detail}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Les zones peintes d'abord (#21626, iso `UnifiedMapZoneList` d'iOS) : un halo est muet, sa ligne le dit et l'ouvre au
 * clavier comme au lecteur d'écran. Puis les publications.
 */
export const MapFrameList = memo(function MapFrameList({
  language,
  zones,
  rows,
  enabled,
  me,
  preferredLanguages,
  onZone,
  onOpen,
}: {
  readonly language: InterfaceLanguage;
  readonly zones: readonly ZonePin[];
  readonly rows: readonly PublicationRow[];
  /** Les types allumés par les puces : une zone ne nomme que les leurs. */
  readonly enabled: ReadonlySet<PublicationKind>;
  /** Ma position : sans elle, aucune distance ne s'invente. */
  readonly me: GeoPoint | null;
  readonly preferredLanguages: readonly string[];
  readonly onZone: (cell: NearbyDensityCell) => void;
  readonly onOpen: (row: PublicationRow) => void;
}) {
  const id = useId();
  if (zones.length === 0 && rows.length === 0) return null;
  return (
    <div className="grid max-h-[40dvh] gap-3 overflow-y-auto rounded-card p-3" style={{ backgroundColor: 'var(--color-ios-surface)', border: '1px solid var(--color-border)' }}>
      {zones.length === 0 ? null : (
        <section aria-labelledby={`${id}-zones`} data-map-zone-list="" className="grid gap-2">
          <h2 id={`${id}-zones`} className="text-title font-bold">
            {translateCircles(language, 'map.zone.list.title')}
          </h2>
          <ZoneRows language={language} zones={zones} enabled={enabled} me={me} onOpen={onZone} />
        </section>
      )}
      {rows.length === 0 ? null : (
        <section aria-labelledby={`${id}-rows`} data-map-publications-list="" className="grid gap-2">
          <h2 id={`${id}-rows`} className="text-title font-bold">
            {translateCircles(language, 'map.publications.list.title')}
          </h2>
          <PublicationRows language={language} rows={rows} preferredLanguages={preferredLanguages} onOpen={onOpen} />
        </section>
      )}
    </div>
  );
});
