import '@/styles/map-publications.css';

import { memo } from 'react';
import { dedupeMapPublications } from '@meeshy/shared/types/map-publication';
import type { NearbyDensityCell } from '@meeshy/shared/types/nearby-density';

import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { spreadPins } from '@/lib/map/fan';
import {
  ALL_PUBLICATION_KINDS,
  DENSITY_REACH_IN_CELLS,
  densityHaloBackground,
  densityTint,
  densityPaint,
  densityPeak,
  ORIGIN_ZONE_DEGREES,
  originZones,
  placePublications,
  showsDensity,
  showsPublicationPins,
  showsZonePins,
  zonePins,
  type MapPublication,
  type OriginZone,
  type PublicationKind,
  type PublicationMode,
} from '@/lib/map/publications';
import { screenPoint, type MapView } from '@/lib/map/slippy';
import type { ZoneHeadline } from '@/lib/map/unified-map-zone';

import { Glyph } from './glyph';
import type { GlyphName } from './glyphs';

/**
 * **LA COUCHE DES PUBLICATIONS, SUR LA CARTE** (#21566, iso `UnifiedMapScreenLayers` d'iOS) — les zones de
 * densité en halos, et par-dessus, sur une vue serrée, les épingles des publications du cadre. En mode épingles,
 * jamais de nappe : une épingle par zone sur une vue large, qui porte le nombre de ses publications (#21599). Pure :
 * la vue, les cellules et les publications viennent de l'hôte ; toucher une épingle ouvre sa publication, toucher une
 * épingle de zone ouvre sa liste.
 *
 * Une publication plantée à sa VILLE d'origine (`geoSource: ORIGIN`, spec 2026-12-06) ne se dessine jamais en
 * épingle : une ZONE diffuse de la taille de sa maille (~10 km), libellée du nom de la ville, regroupe les
 * publications de la même ville ; la toucher ouvre la plus récente. Le LIEU (`PLACE`) garde son épingle précise.
 *
 * Une épingle se nomme par son TYPE, jamais par son auteur (planche, P4) : la carte dit ce qu'il y a ici, pas qui.
 *
 * Les halos sont muets et ne prennent aucun toucher : glisser la carte part d'eux, et le toucher bref de la carte
 * ouvre la zone dessous (l'hôte le résout, #21598). Une épingle garde son toucher (la carte capture le pointeur).
 */

const PIN_SPREAD = 30;
export const PUBLICATION_KIND_GLYPH: Readonly<Record<PublicationKind, GlyphName>> = { POST: 'image', REEL: 'fillPlay', STORY: 'clock', STATUS: 'smiley' };
const KIND_TOKEN: Readonly<Record<PublicationKind, string>> = {
  POST: 'var(--map-publication-post)',
  REEL: 'var(--map-publication-reel)',
  STORY: 'var(--map-publication-story)',
  STATUS: 'var(--map-publication-status)',
};

const keepsItsTouch = (event: { stopPropagation(): void }): void => event.stopPropagation();

export const authorNameOf = (publication: MapPublication): string => publication.post.author?.displayName ?? publication.post.author?.username ?? '';

export function kindLabel(language: InterfaceLanguage, kind: PublicationKind): string {
  const byKind = {
    POST: () => translateCircles(language, 'map.publications.kind.POST'),
    REEL: () => translateCircles(language, 'map.publications.kind.REEL'),
    STORY: () => translateCircles(language, 'map.publications.kind.STORY'),
    STATUS: () => translateCircles(language, 'map.publications.kind.STATUS'),
  } as const satisfies Readonly<Record<PublicationKind, () => string>>;
  return byKind[kind]();
}

const isNear = (at: { readonly x: number; readonly y: number }, view: MapView, margin: number): boolean =>
  at.x >= -margin && at.y >= -margin && at.x <= view.width + margin && at.y <= view.height + margin;

function DensityHalos({
  cells,
  view,
  cellDegrees,
  enabled,
  opacity,
}: {
  readonly cells: readonly NearbyDensityCell[];
  readonly view: MapView;
  readonly cellDegrees: number;
  readonly enabled: ReadonlySet<PublicationKind>;
  readonly opacity: number;
}) {
  const peak = densityPeak(cells, enabled);
  const reach = cellDegrees * DENSITY_REACH_IN_CELLS;
  return (
    <span aria-hidden="true" data-map-density-opacity={String(opacity)} className="pointer-events-none absolute inset-0" style={{ opacity }}>
      {cells.map((cell) => {
        const paint = densityPaint(cell, peak, enabled);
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
    </span>
  );
}

const ORIGIN_ZONE_MIN_PX = 44;
const ORIGIN_ZONE_MAX_PX = 240;

/** Le diamètre à l'écran d'une maille de ville : borné, pour rester touchable et ne pas couvrir la carte. */
const originZoneDiameter = (zone: OriginZone, view: MapView): number => {
  const half = ORIGIN_ZONE_DEGREES / 2;
  const north = screenPoint({ latitude: zone.point.latitude + half, longitude: zone.point.longitude }, view);
  const south = screenPoint({ latitude: zone.point.latitude - half, longitude: zone.point.longitude }, view);
  return Math.min(ORIGIN_ZONE_MAX_PX, Math.max(ORIGIN_ZONE_MIN_PX, Math.abs(south.y - north.y)));
};

function originZoneLabel(language: InterfaceLanguage, zone: OriginZone): string {
  const first = zone.publications[0];
  const what = zone.publications.length > 1 || first === undefined ? zonePinLabel(language, zone.publications.length) : kindLabel(language, first.kind);
  return zone.city === null ? what : `${what}, ${zone.city}`;
}

function OriginZones({ language, zones, view, onOpen }: { readonly language: InterfaceLanguage; readonly zones: readonly OriginZone[]; readonly view: MapView; readonly onOpen: (publication: MapPublication) => void }) {
  return (
    <>
      {zones.map((zone) => {
        const first = zone.publications[0];
        const at = screenPoint(zone.point, view);
        const diameter = originZoneDiameter(zone, view);
        if (first === undefined || !isNear(at, view, diameter / 2)) return null;
        return (
          <button
            key={zone.key}
            type="button"
            data-map-origin-zone={zone.key}
            data-geo-source="ORIGIN"
            data-kind={first.kind}
            aria-label={originZoneLabel(language, zone)}
            onPointerDown={keepsItsTouch}
            onClick={() => onOpen(first)}
            className="map-origin-zone btn-press focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ left: at.x, top: at.y, width: diameter, height: diameter }}
          >
            <span aria-hidden="true" className="map-origin-zone__halo" style={{ background: `radial-gradient(circle, color-mix(in srgb, ${KIND_TOKEN[first.kind]} 38%, transparent) 0%, color-mix(in srgb, ${KIND_TOKEN[first.kind]} 14%, transparent) 60%, transparent 100%)` }} />
            {zone.city === null ? null : (
              <span aria-hidden="true" data-map-origin-city="" className="map-origin-zone__label">
                {zone.city}
              </span>
            )}
          </button>
        );
      })}
    </>
  );
}

const HEADLINE_KEY = { POST: 'map.zone.headline.POST', REEL: 'map.zone.headline.REEL', STORY: 'map.zone.headline.STORY', STATUS: 'map.zone.headline.STATUS' } as const satisfies Readonly<Record<PublicationKind, string>>;

/** « surtout des réels », ou une zone mêlée : dit pareil par la feuille d'une zone et par sa ligne en liste. */
export function headlineText(language: InterfaceLanguage, headline: ZoneHeadline): string {
  return translateCircles(language, headline.kind === 'mixed' ? 'map.zone.headline.mixed' : HEADLINE_KEY[headline.of]);
}

const ZONE_PLURAL = { one: 'map.zone.pin.one', other: 'map.zone.pin.other' } as const;

export function zonePinLabel(language: InterfaceLanguage, count: number | null): string {
  if (count === null) return translateCircles(language, 'map.zone.pin.some');
  const form = new Intl.PluralRules(language).select(count) === 'one' ? 'one' : 'other';
  return translateCircles(language, ZONE_PLURAL[form], { count: String(count) });
}

function ZonePins({
  language,
  cells,
  view,
  enabled,
  onZone,
}: {
  readonly language: InterfaceLanguage;
  readonly cells: readonly NearbyDensityCell[];
  readonly view: MapView;
  readonly enabled: ReadonlySet<PublicationKind>;
  readonly onZone: (cell: NearbyDensityCell) => void;
}) {
  return (
    <>
      {zonePins(cells, enabled).map(({ cell, count }) => {
        const at = screenPoint({ latitude: cell.cellLat, longitude: cell.cellLng }, view);
        if (!isNear(at, view, 0)) return null;
        const paint = densityPaint(cell, 0, enabled);
        return (
          <button
            key={`${cell.cellLat},${cell.cellLng}`}
            type="button"
            data-map-zone-pin={`${cell.cellLat},${cell.cellLng}`}
            aria-label={zonePinLabel(language, count)}
            onPointerDown={keepsItsTouch}
            onClick={() => onZone(cell)}
            className="map-publication-pin btn-press focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ left: at.x, top: at.y }}
          >
            <span aria-hidden="true" className="map-zone-pin__dot" style={paint === null ? undefined : { backgroundColor: densityTint(paint) }}>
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
  enabled = ALL_PUBLICATION_KINDS,
  densityOpacity = 1,
  searching = false,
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
  /** Les types allumés par les puces (#22651) : un type éteint quitte la nappe, les épingles et les zones. */
  readonly enabled?: ReadonlySet<PublicationKind>;
  /** La nappe s'atténue côté amis, derrière des amis localisés (`layerOpacities`). */
  readonly densityOpacity?: number;
  readonly searching?: boolean;
}) {
  const shown = searching || showsPublicationPins(mode, radiusKm) ? dedupeMapPublications(publications).filter((publication) => enabled.has(publication.kind)) : [];
  const pins = placePublications(shown);
  const zones = originZones(shown);
  const placed = spreadPins(
    pins.map((publication) => ({ id: publication.id, ...screenPoint(publication.point, view) })).filter((pin) => isNear(pin, view, 0)),
    PIN_SPREAD,
  );
  return (
    <>
      {!searching && showsDensity(mode) ? <DensityHalos cells={cells} view={view} cellDegrees={cellDegrees} enabled={enabled} opacity={densityOpacity} /> : null}
      {!searching && showsZonePins(mode, radiusKm) ? <ZonePins language={language} cells={cells} view={view} enabled={enabled} onZone={onZone} /> : null}
      <OriginZones language={language} zones={zones} view={view} onOpen={onOpen} />
      {pins.map((publication) => {
        const at = placed.get(publication.id);
        if (at === undefined) return null;
        const kind = kindLabel(language, publication.kind);
        return (
          <button
            key={publication.id}
            type="button"
            data-map-publication-pin={publication.id}
            data-geo-source="PLACE"
            data-kind={publication.kind}
            aria-label={kind}
            onPointerDown={keepsItsTouch}
            onClick={() => onOpen(publication)}
            className="map-publication-pin btn-press focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ left: at.x, top: at.y }}
          >
            <span aria-hidden="true" className="map-publication-pin__dot" style={{ backgroundColor: KIND_TOKEN[publication.kind] }}>
              <Glyph name={PUBLICATION_KIND_GLYPH[publication.kind]} size={14} />
            </span>
          </button>
        );
      })}
    </>
  );
});
