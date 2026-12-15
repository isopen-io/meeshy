import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { dedupeMapPublications } from '@meeshy/shared/types/map-publication';
import type { RelationLevel } from '@meeshy/shared/types/relation';

import { nearbyDensityQueryOptions, nearbyPublicationsQueryOptions, nearbyRequestFrame, type NearbyDeps } from '@/lib/api/nearby-publications';
import { appQueryClient } from '@/lib/api/query-client';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { matchesPublicationSearch } from '@/lib/map/map-search';
import { densityCellSize, formatDistance, loadsPublications, publicationsNearestFirst, viewRadiusKm, type MapPublication, type PublicationKind, type PublicationMode, type PublicationRow } from '@/lib/map/publications';
import { traceLabelPoint, type TraceSafeArea } from '@/lib/map/trace-label';
import { screenPoint, type GeoPoint, type MapView } from '@/lib/map/slippy';
import type { PersonTrace } from '@/lib/map/unified-map-people';
import { relationLevelTint } from '@/lib/relations/level-labels';
import { browserOwnLastPosition, type OwnLastPosition } from '@/lib/shared-locations/own-last-position';
import { initialsOf } from '@/lib/view/conversation';

import { Avatar } from './avatar';
import { GlyphSvg } from './glyph';
import { UNIFIED_MAP_GLYPHS } from './glyphs-unified-map';
import { MeeshyBadge } from './kit/meeshy-badge';
import { MeeshyMapPin } from './kit/meeshy-map-pin';
import { MeeshyMapTrace } from './kit/meeshy-map-trace';

/**
 * **LES COUCHES DE LA CARTE AU-DELÀ DES PERSONNES** (#21566, #21568) — les publications proches (densité, épingles,
 * liste) et ma position. L'état vit ici, la peinture dans `map-publications-layer.tsx` / `map-publications-list.tsx`.
 *
 * - Les deux requêtes partent sur la vue CALME (l'hôte la passe déjà apaisée) et sur un cadre quantifié : un glisser
 *   ne fait pas une requête par pixel. La page des publications part en mode liste à toute échelle (#21600), ailleurs
 *   sur une vue assez serrée pour les épingles une à une.
 * - La maille des cellules est celle du cadre DEMANDÉ (`cellDegrees`) : c'est sous elle que la passerelle les a servies.
 * - Ma position : celle que le navigateur connaît SANS rien demander (permission déjà accordée) ; sans elle, aucun
 *   point « moi » n'est fabriqué.
 */

export function useMapPublications({
  deps,
  calmView,
  mode,
  enabled,
  kinds,
  query = null,
  servedQuery = null,
}: {
  readonly deps: NearbyDeps;
  readonly calmView: MapView;
  readonly mode: PublicationMode;
  readonly enabled: boolean;
  /** Les types allumés : la liste ne garde que les leurs. */
  readonly kinds: ReadonlySet<PublicationKind>;
  readonly query?: string | null;
  readonly servedQuery?: string | null;
}) {
  const radiusKm = viewRadiusKm(calmView);
  const frame = nearbyRequestFrame(calmView.center, radiusKm);
  const loads = servedQuery !== null || loadsPublications(mode, radiusKm);
  const density = useQuery({ ...nearbyDensityQueryOptions(deps, frame), enabled, placeholderData: (previous) => previous }, appQueryClient);
  const page = useQuery({ ...nearbyPublicationsQueryOptions(deps, frame, servedQuery), enabled: enabled && loads, placeholderData: (previous) => previous }, appQueryClient);
  const publications = useMemo<readonly MapPublication[]>(() => {
    const served = loads ? dedupeMapPublications(page.data ?? []) : [];
    return query === null ? served : served.filter((publication) => matchesPublicationSearch(publication, query));
  }, [loads, page.data, query]);
  const searchPending = query !== null && (query !== servedQuery || page.isFetching);
  const rows = useMemo<readonly PublicationRow[]>(
    () => (mode === 'list' ? publicationsNearestFirst(publications.filter((publication) => kinds.has(publication.kind)), calmView.center) : []),
    [mode, publications, kinds, calmView.center.latitude, calmView.center.longitude],
  );
  const retry = (): void => {
    void density.refetch();
    if (loads) void page.refetch();
  };
  return { radiusKm, cellDegrees: densityCellSize(frame.radiusKm).degrees, cells: density.data ?? [], publications, rows, failed: density.isError || (loads && page.isError), retry, searchPending };
}

/** Ma dernière position connue, lue une fois par ouverture, sans jamais demander la permission. */
export function useOwnPosition(locate: () => Promise<OwnLastPosition | null> = browserOwnLastPosition): { readonly position: GeoPoint | null; readonly settled: boolean } {
  const [state, setState] = useState<{ readonly position: GeoPoint | null; readonly settled: boolean }>({ position: null, settled: false });
  useEffect(() => {
    let live = true;
    void locate().then(
      (known) => {
        if (live) setState({ position: known === null ? null : { latitude: known.fix.latitude, longitude: known.fix.longitude }, settled: true });
      },
      () => {
        if (live) setState({ position: null, settled: true });
      },
    );
    return () => {
      live = false;
    };
  }, [locate]);
  return state;
}

/**
 * Le trait de moi à la personne choisie (#22711, iso `UnifiedMapPeoplePins.traceLayer` d'iOS) : sous les épingles, de
 * mon point au sien tel que servi, sa distance dite dans la langue de l'APPLICATION. Muet au lecteur d'écran : la
 * fiche la dit déjà. Ne reçoit le toucher d'aucune épingle.
 */
const TRACE_LABEL_GAP = 12;
const TRACE_SIDE_INSET = 104;
const TRACE_TOP_INSET = 136;
const TRACE_VISIBLE_SHARE = 0.62;

const traceSafeArea = (view: MapView): TraceSafeArea => {
  const roomy = view.width > TRACE_SIDE_INSET * 2 && view.height * TRACE_VISIBLE_SHARE > TRACE_TOP_INSET;
  return roomy ? { left: TRACE_SIDE_INSET, top: TRACE_TOP_INSET, right: view.width - TRACE_SIDE_INSET, bottom: view.height * TRACE_VISIBLE_SHARE } : { left: 0, top: 0, right: view.width, bottom: view.height };
};

export function MapPersonTrace({ language, trace, view, circle }: { readonly language: InterfaceLanguage; readonly trace: PersonTrace; readonly view: MapView; readonly circle: RelationLevel | undefined }) {
  const distance = formatDistance(language, trace.meters);
  const label = translateCircles(language, 'map.zone.fromMe', { distance });
  const from = screenPoint(trace.from, view);
  const to = screenPoint(trace.to, view);
  const anchor = traceLabelPoint({ from, to, safe: traceSafeArea(view) });
  return (
    <span aria-hidden="true" data-unified-map-trace="" className="pointer-events-none absolute inset-0">
      <MeeshyMapTrace label={label} kind="link" tint={circle === undefined ? 'var(--color-brand)' : relationLevelTint(circle)} points={[from, to]} />
      {anchor === null ? null : (
        <span data-unified-map-trace-label="" className="absolute" style={{ left: anchor.x, top: anchor.y - TRACE_LABEL_GAP, transform: 'translate(-50%, -100%)' }}>
          <MeeshyBadge content={{ label: distance }} leading={{ glyph: <GlyphSvg glyph={UNIFIED_MAP_GLYPHS.navigationArrow} size={14} /> }} surface="glass" size={36} scheme="dark" />
        </span>
      )}
    </span>
  );
}

const SELF_PIN_SIZE = 48;
const SELF_AVATAR = 40;
const keepsItsTouch = (event: { stopPropagation(): void }): void => event.stopPropagation();

/** Mon épingle : toucher ma position ouvre ma fiche. */
export function MapSelfPin({
  language,
  position,
  view,
  me,
  selected,
  onPress,
}: {
  readonly language: InterfaceLanguage;
  readonly position: GeoPoint;
  readonly view: MapView;
  readonly me: { readonly name: string; readonly avatar: string | undefined };
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  const at = screenPoint(position, view);
  if (at.x < 0 || at.y < 0 || at.x > view.width || at.y > view.height) return null;
  return (
    <span
      data-map-self-pin=""
      onPointerDown={keepsItsTouch}
      className="absolute grid place-items-center"
      style={{ left: at.x - SELF_PIN_SIZE / 2, top: at.y - SELF_PIN_SIZE / 2, width: SELF_PIN_SIZE, height: SELF_PIN_SIZE, zIndex: 2 }}
    >
      <MeeshyMapPin label={translateCircles(language, 'map.self.pin.a11y')} kind="own" isSelected={selected} precision="exact" onPress={onPress}>
        <Avatar initials={initialsOf(me.name)} color="var(--color-brand)" size={SELF_AVATAR} name={me.name} presence="online" redundant {...(me.avatar === undefined ? {} : { src: me.avatar })} />
      </MeeshyMapPin>
    </span>
  );
}

