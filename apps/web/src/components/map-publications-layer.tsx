import '@/styles/map-publications.css';

import { memo } from 'react';
import type { NearbyDensityCell } from '@meeshy/shared/types/nearby-density';

import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { spreadPins } from '@/lib/map/fan';
import {
  DENSITY_REACH_IN_CELLS,
  densityHaloBackground,
  densityTint,
  densityPaint,
  densityPeak,
  showsDensity,
  showsPublicationPins,
  showsZonePins,
  zonePins,
  type MapPublication,
  type PublicationKind,
  type PublicationMode,
} from '@/lib/map/publications';
import { screenPoint, type MapView } from '@/lib/map/slippy';

import { Glyph } from './glyph';
import type { GlyphName } from './glyphs';

/**
 * **LA COUCHE DES PUBLICATIONS, SUR LA CARTE** (#21566, iso `UnifiedMapScreenLayers` d'iOS) — les zones de
 * densité en halos, et par-dessus, sur une vue serrée, les épingles des publications du cadre. En mode épingles,
 * jamais de nappe : une épingle par zone sur une vue large, qui porte le nombre de ses publications (#21599). Pure :
 * la vue, les cellules et les publications viennent de l'hôte ; toucher une épingle ouvre sa publication, toucher une
 * épingle de zone ouvre sa liste.
 *
 * Les halos sont muets et ne prennent aucun toucher : glisser la carte part d'eux, et le toucher bref de la carte
 * ouvre la zone dessous (l'hôte le résout, #21598). Une épingle garde son toucher (la carte capture le pointeur).
 */

const PIN_SPREAD = 30;
const KIND_GLYPH: Readonly<Record<PublicationKind, GlyphName>> = { POST: 'image', REEL: 'fillPlay', STORY: 'clock' };
const KIND_TOKEN: Readonly<Record<PublicationKind, string>> = {
  POST: 'var(--map-publication-post)',
  REEL: 'var(--map-publication-reel)',
  STORY: 'var(--map-publication-story)',
};

const keepsItsTouch = (event: { stopPropagation(): void }): void => event.stopPropagation();

export const authorNameOf = (publication: MapPublication): string => publication.post.author?.displayName ?? publication.post.author?.username ?? '';

export function kindLabel(language: InterfaceLanguage, kind: PublicationKind): string {
  const byKind = {
    POST: () => translateCircles(language, 'map.publications.kind.POST'),
    REEL: () => translateCircles(language, 'map.publications.kind.REEL'),
    STORY: () => translateCircles(language, 'map.publications.kind.STORY'),
  } as const satisfies Readonly<Record<PublicationKind, () => string>>;
  return byKind[kind]();
}

const isNear = (at: { readonly x: number; readonly y: number }, view: MapView, margin: number): boolean =>
  at.x >= -margin && at.y >= -margin && at.x <= view.width + margin && at.y <= view.height + margin;

function DensityHalos({ cells, view, cellDegrees }: { readonly cells: readonly NearbyDensityCell[]; readonly view: MapView; readonly cellDegrees: number }) {
  const peak = densityPeak(cells);
  const reach = cellDegrees * DENSITY_REACH_IN_CELLS;
  return (
    <>
      {cells.map((cell) => {
        const paint = densityPaint(cell, peak);
        if (paint === null) return null;
        const topLeft = screenPoint({ latitude: cell.cellLat + reach, longitude: cell.cellLng - reach }, view);
        const bottomRight = screenPoint({ latitude: cell.cellLat - reach, longitude: cell.cellLng + reach }, view);
        const width = bottomRight.x - topLeft.x;
        const height = bottomRight.y - topLeft.y;
        if (width <= 0 || height <= 0 || !isNear({ x: topLeft.x + width / 2, y: topLeft.y + height / 2 }, view, Math.max(width, height))) return null;
        return (
          <span
            key={`${cell.cellLat},${cell.cellLng}`}
            aria-hidden="true"
            data-map-density-cell={paint.kind}
            className="map-density-halo"
            style={{ left: topLeft.x, top: topLeft.y, width, height, background: densityHaloBackground(paint) }}
          />
        );
      })}
    </>
  );
}

const ZONE_PLURAL = { one: 'map.zone.pin.one', other: 'map.zone.pin.other' } as const;

export function zonePinLabel(language: InterfaceLanguage, count: number | null): string {
  if (count === null) return translateCircles(language, 'map.zone.pin.some');
  const form = new Intl.PluralRules(language).select(count) === 'one' ? 'one' : 'other';
  return translateCircles(language, ZONE_PLURAL[form], { count: String(count) });
}

function ZonePins({ language, cells, view, onZone }: { readonly language: InterfaceLanguage; readonly cells: readonly NearbyDensityCell[]; readonly view: MapView; readonly onZone: (cell: NearbyDensityCell) => void }) {
  return (
    <>
      {zonePins(cells).map(({ cell, count }) => {
        const at = screenPoint({ latitude: cell.cellLat, longitude: cell.cellLng }, view);
        if (!isNear(at, view, 0)) return null;
        const paint = densityPaint(cell, 0);
        return (
          <button
            key={`${cell.cellLat},${cell.cellLng}`}
            type="button"
            data-map-zone-pin={`${cell.cellLat},${cell.cellLng}`}
            aria-label={zonePinLabel(language, count)}
            onPointerDown={keepsItsTouch}
            onClick={() => onZone(cell)}
            className="map-publication-pin group focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ left: at.x, top: at.y }}
          >
            <span aria-hidden="true" className="map-zone-pin__dot transition-transform group-active:scale-90 motion-reduce:transition-none" style={paint === null ? undefined : { backgroundColor: densityTint(paint) }}>
              {count === null ? '' : String(count)}
            </span>
          </button>
        );
      })}
    </>
  );
}

export const MapPublicationsLayer = memo(function MapPublicationsLayer({
  language,
  view,
  radiusKm,
  cellDegrees,
  mode,
  cells,
  publications,
  onOpen,
  onZone,
}: {
  readonly language: InterfaceLanguage;
  readonly view: MapView;
  readonly radiusKm: number;
  /** La maille des cellules servies, en degrés : celle du cadre DEMANDÉ, pas celle de la vue. */
  readonly cellDegrees: number;
  readonly mode: PublicationMode;
  readonly cells: readonly NearbyDensityCell[];
  readonly publications: readonly MapPublication[];
  readonly onOpen: (publication: MapPublication) => void;
  readonly onZone: (cell: NearbyDensityCell) => void;
}) {
  const pins = showsPublicationPins(mode, radiusKm) ? publications : [];
  const placed = spreadPins(
    pins.map((publication) => ({ id: publication.id, ...screenPoint(publication.point, view) })).filter((pin) => isNear(pin, view, 0)),
    PIN_SPREAD,
  );
  return (
    <>
      {showsDensity(mode) ? <DensityHalos cells={cells} view={view} cellDegrees={cellDegrees} /> : null}
      {showsZonePins(mode, radiusKm) ? <ZonePins language={language} cells={cells} view={view} onZone={onZone} /> : null}
      {pins.map((publication) => {
        const at = placed.get(publication.id);
        if (at === undefined) return null;
        const kind = kindLabel(language, publication.kind);
        const name = authorNameOf(publication);
        return (
          <button
            key={publication.id}
            type="button"
            data-map-publication-pin={publication.id}
            data-kind={publication.kind}
            aria-label={name === '' ? kind : translateCircles(language, 'map.publications.pin.a11y', { kind, name })}
            onPointerDown={keepsItsTouch}
            onClick={() => onOpen(publication)}
            className="map-publication-pin group focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ left: at.x, top: at.y }}
          >
            <span aria-hidden="true" className="map-publication-pin__dot transition-transform group-active:scale-90 motion-reduce:transition-none" style={{ backgroundColor: KIND_TOKEN[publication.kind] }}>
              <Glyph name={KIND_GLYPH[publication.kind]} size={14} />
            </span>
          </button>
        );
      })}
    </>
  );
});
