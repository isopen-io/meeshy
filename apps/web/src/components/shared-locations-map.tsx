import { useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useStore } from 'zustand/react';
import { createStore } from 'zustand/vanilla';

import { apiDeps } from '@/lib/api/deps';
import { staleWhileLive } from '@/lib/api/return-rereads';
import { publicProfileQueryOptions, type PublicProfileView } from '@/lib/api/public-profile';
import { appQueryClient } from '@/lib/api/query-client';
import { loadOwnSharedLocation, requestSharedLocation, SHARED_LOCATIONS_QUERY_KEY, sharedLocationsQueryOptions, type SharedLocationDeps } from '@/lib/api/shared-locations';
import { profileCircleQueryOptions } from '@/lib/api/profile-circle';
import { sessionStore } from '@/lib/api/session';
import { watchRealtime, type WatchRealtime } from '@/lib/api/watch-realtime';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { bboxQuery, fitView, geoAt, panView, viewBbox, zoomView, type GeoPoint, type MapView } from '@/lib/map/slippy';
import { useOnline } from '@/lib/net/online';
import { knownPersonByIdInConversations, servedPresenceSnapshotByIdInConversations } from '@/lib/profile/known-people-cache';
import { relationActionsOf } from '@/lib/profile/relation-face';
import { rowOffered } from '@/routes/user-profile-relation-rows';
import { navigate } from '@/lib/router';
import { relationLinksQueryOptions } from '@/lib/api/relations';
import type { NearbyDeps } from '@/lib/api/nearby-publications';
import { statusMoodsQueryOptions } from '@/lib/api/stories';
import { loadPlaceParts } from '@/lib/api/place-names';
import { partsFromPublications, type PlaceNamer } from '@/lib/map/place-titler';
import { publicationHref, showsDensity, viewRadiusKm, zoneAt, zonePins, type MapPublication, type MapZone } from '@/lib/map/publications';
import { chromeMounted, mapSituation } from '@/lib/map/unified-map-chrome-law';
import { mapSearchQuery, mapSearchResults, matchesPersonSearch, publicationSearchCaption } from '@/lib/map/map-search';
import { resolveFeedText } from '@/lib/feed/text';
import { groupTap } from '@/lib/map/unified-map-grouping';
import { modeOfKey } from '@/lib/map/unified-map-keys';
import { createMapPreferences, type MapPreferencesStore } from '@/lib/map/unified-map-preferences';
import { ZONE_PANEL_WIDTH, zonePlacement } from '@/lib/map/unified-map-zone';
import { layerOpacities, mapNotices, railExpanded, railNeighbor, railOrder, viewersCount, type RailDirection, type UnifiedMapFocus, type UnifiedMapTouch } from '@/lib/map/unified-map-rules';
import { personTrace, railEntries } from '@/lib/map/unified-map-people';
import { sharedLocationDistanceMeters } from '@/lib/shared-locations/shared-location-sending';
import type { OwnLastPosition } from '@/lib/shared-locations/own-last-position';
import { selfViewersOf, shareCandidates, SHARE_CANDIDATE_FLOOR, type ShareCandidate, type SharingPerson } from '@/lib/shared-locations/share-candidates';
import { EMPTY_ROSTER } from '@/lib/shared-locations/shared-location-roster';
import { sharedLocationSharingCenter } from '@/lib/shared-locations/shared-location-sharing-live';
import type { SharedLocationSharingCenter, SharedLocationSharingState } from '@/lib/shared-locations/shared-location-sharing';
import { RELATION_LEVELS } from '@meeshy/shared/types/relation';
import { createBrowserLocationEngine, type LocationEngine } from '@/lib/view/use-location-request';
import { moodsByAuthor } from '@/lib/view/story-tray';
import { useAuthorStoryRings } from '@/lib/view/use-author-story-rings';
import { useDisplayLanguages } from '@/lib/view/use-display-languages';
import { sharedLocationsStore, type SharedLocationsStoreApi } from '@/lib/shared-locations/shared-locations-live';
import { SHARED_LOCATIONS_WORLD as WORLD, useSharedLocationsUpkeep } from '@/lib/shared-locations/use-shared-locations-upkeep';
import { initialsOf } from '@/lib/view/conversation';

import { SharedLocationsMapView, type SharedLocationPerson } from './shared-locations-map-view';
import { bboxOfQuery, DEFAULT_SIZE, focusOn, personOfProfile, timeFormatter, useCalm, useMeasuredSize } from './shared-locations-map-support';
import { useSharedLocationsMapTalkie } from './shared-locations-map-talkie';
import { MapPublicationsLayer } from './map-publications-layer';
import { MapFrameList } from './map-publications-list';
import { MapSelfCard, type ViewerFace } from './map-self-card';
import { MapSelfSettingsSheet, MapShareSheet } from './map-share-sheet';
import { MapZoneSheet } from './map-zone-sheet';
import { MapPersonTrace, MapSelfPin, useMapPublications, useOwnPosition } from './shared-locations-map-layers';
import { UnifiedMapFloatingButtons, UnifiedMapTopChrome } from './unified-map-chrome';
import { useMapPlaceTitle } from './unified-map-place-title';
import { useUnifiedMapChoices } from './use-unified-map-choices';
import { useUnifiedMapSearch } from './use-unified-map-search';
import type { MapSearchRow } from './unified-map-search';
import { ThreadHeaderNotice, useTransientNotice } from './thread-header-notice';
import { UnifiedMapCardRow } from './unified-map-card-row';
import { cardHandlers, requestNotice, UnifiedMapBringFlow, UnifiedMapHostedCard } from './unified-map-people';
import { UnifiedMapRail } from './unified-map-rail';
import { rowText } from './shared-locations-map-view';

/**
 * **LA CARTE UNIFIÉE, SON HÔTE** (#16984, #22651, iso `UnifiedMapStageView` d'iOS) — l'état de la carte plein écran et
 * le branchement de la vue pure (`shared-locations-map-view.tsx`) et de son chrome (`unified-map-chrome.tsx`).
 *
 * - **Une carte, deux couches toujours visibles** : la densité des publications dessous, les personnes dessus. Aucun
 *   interrupteur : ce qu'on touche choisit le focus (`focusAfter`), et la couche sans focus s'atténue sans disparaître
 *   (`layerOpacities` — la densité reste pleine sans ami localisé). Le bouton d'affichage passe côté publications.
 * - **Aucun état vide** (#21420) : ni « personne », ni « rien ici » ; ce qui n'existe pas ne se monte pas. Les
 *   bannières disent seulement ce qui EMPÊCHE (hors ligne, couche en échec avec Réessayer, position refusée).
 * - **Cache d'abord** : le magasin (`shared-locations-live.ts`) se peint au premier rendu ; le rattrapage
 *   `GET /relations/locations?bbox=` ne fait que le compléter, jamais de spinner sur un magasin non vide.
 * - **Par emprise** : le premier rattrapage de chaque ouverture couvre le MONDE ; ensuite, seule la zone visible est
 *   demandée, avec 300 ms de calme. Chaque rattrapage fait foi dans SON emprise (`merge` avec sa portée).
 * - **Le direct** : `location:share-changed|ended` via la socket vivante ; le terme, un minuteur sur la prochaine
 *   `expiresAt` (`useSharedLocationsUpkeep`).
 * - **Les noms, les visages et la présence** viennent des caches de l'onglet, puis de la fiche publique de qui n'y
 *   figure pas (au plus quarante) — rien n'est inventé, une personne inconnue est « Quelqu'un ».
 * - **Le talkie** (#19888) : un émetteur pour toute la carte, emprunté par l'appui long sur un Proche ou un Sang.
 * - **Les publications** (#21566, #21598–#21600) : la densité en halos, les épingles du cadre sur une vue serrée, la
 *   liste du cadre ; les puces de type filtrent les trois. Toucher une zone ouvre la liste de ses publications — en
 *   panneau à droite quand la scène est assez large (`zonePlacement`, #22714), la carte lui cédant sa largeur.
 * - **Au clavier** (#22715) : 1, 2 et 3 choisissent l'affichage (annoncés sur la carte), le rail et les fiches se
 *   parcourent aux flèches ; tirées vers le bas, les fiches rendent la carte.
 * - **Moi** (#21567–#21569) : toucher ma position ouvre ma fiche ; « Ma position » (bouton flottant) est le SEUL geste
 *   qui demande l'accès, et un refus se dit dans une bannière, la carte marchant sans elle. Ouverte depuis mon profil
 *   (`?share=1`), la carte vient sur moi et la feuille de partage s'ouvre.
 */

const PROFILE_FETCH_CAP = 40;
/** Ma position, vue de près : le quartier se lit autour de moi (≤ 5 km, les publications proches paraissent). */
const SELF_ZOOM = 14;
/** Un lieu de publication (`?at=`) se regarde à la même échelle. */
const PLACE_ZOOM = 14;

/** Qui la feuille de partage propose : tout le monde (ceux qui me voient, sinon la carte, sinon mes cercles) ou une personne. */
type ShareSheetRequest = { readonly kind: 'all' } | { readonly kind: 'one'; readonly userId: string } | { readonly kind: 'person'; readonly userId: string };

/** Hors session : aucun partage, un magasin immobile. */
const NO_SHARING = createStore<SharedLocationSharingState>(() => ({ roster: EMPTY_ROSTER, busy: false }));
const REQUEST_CALM_MS = 300;
/** Les touches d'affichage, annoncées sur la carte (`aria-keyshortcuts`). */
const MODE_KEYS = '1 2 3';
const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
const DEFAULT_VIEW: Pick<MapView, 'center' | 'zoom'> = { center: { latitude: 20, longitude: 0 }, zoom: 2 };

export function SharedLocationsMap({
  language,
  store = sharedLocationsStore,
  deps = apiDeps,
  watch = watchRealtime,
  initialView,
  focusUserId,
  initialFocus,
  at,
  back = null,
  viewerId,
  sharing,
  talkieOptions,
  openSharing = false,
  locate,
  locationEngine,
  preferences,
  aroundDeps = apiDeps,
  open = navigate,
  initialSearch,
  placeNamer,
}: {
  readonly language: InterfaceLanguage;
  readonly store?: SharedLocationsStoreApi;
  readonly deps?: SharedLocationDeps;
  readonly watch?: WatchRealtime;
  readonly initialView?: Pick<MapView, 'center' | 'zoom'>;
  /** La personne sur qui la carte s'ouvre (« Voir sur la carte » de sa fiche) : centrée, choisie, sa feuille ouverte. */
  readonly focusUserId?: string;
  /** La couche qui a le focus à l'ouverture (`entryFocus`) : les amis depuis Chats ou une personne, les publications depuis Feed ou un lieu. */
  readonly initialFocus?: UnifiedMapFocus;
  /** Un lieu (`?at=`) : la carte s'y pose. */
  readonly at?: GeoPoint | null;
  /** Le retour, posé en tête du chrome par l'écran. */
  readonly back?: ReactNode;
  /** Le compte ouvert (par défaut celui de la session) : le verdict de la paire est par lecteur. */
  readonly viewerId?: string | null;
  /** Mon partage (par défaut celui du compte ouvert) ; `null` : aucun. */
  readonly sharing?: SharedLocationSharingCenter | null;
  /** Le micro, l'encodeur et le copieur du talkie (#19888) ; ceux du navigateur par défaut. */
  readonly talkieOptions?: Omit<Parameters<typeof useSharedLocationsMapTalkie>[0], 'language' | 'watch'>;
  /** Ouverte depuis « Ma position » de mon profil : centrée sur moi, la feuille de partage ouverte d'entrée. */
  readonly openSharing?: boolean;
  /** Ma dernière position connue, sans rien demander ; celle du navigateur par défaut. */
  readonly locate?: () => Promise<OwnLastPosition | null>;
  /** Le bouton « Ma position » DEMANDE l'accès : le moteur du navigateur par défaut. */
  readonly locationEngine?: LocationEngine;
  /** Ce que la carte retient (affichage, fond) ; le stockage du navigateur par défaut. */
  readonly preferences?: MapPreferencesStore;
  /** Le port des publications proches, de mes liens et des humeurs ; celui de l'app par défaut. */
  readonly aroundDeps?: NearbyDeps;
  /** Ouvre une publication ; le routeur par défaut. */
  readonly open?: (url: string) => void;
  readonly initialSearch?: string;
  /** Qui nomme le centre de la carte (#24074) ; par défaut le port des noms de lieu, puis la ville d'origine des publications du cadre. */
  readonly placeNamer?: PlaceNamer;
}) {
  const ready = useCirclesCatalog(language);
  const online = useOnline();
  const measured = useMeasuredSize();
  const stage = measured.size ?? DEFAULT_SIZE;
  const [zone, setZone] = useState<MapZone | null>(null);
  /* Où s'ouvre une zone (#22714) se rejoue à chaque mesure de la scène ; en panneau, la carte lui cède sa droite. */
  const zoneLayout = zonePlacement(stage.width);
  const size = zone !== null && zoneLayout === 'panel' ? { width: Math.max(0, stage.width - ZONE_PANEL_WIDTH), height: stage.height } : stage;
  const byUser = useStore(store, (state) => state.byUser);
  const locations = useMemo(() => Object.values(byUser), [byUser]);
  const focused = focusUserId === undefined ? undefined : byUser[focusUserId];
  const [view, setView] = useState<Pick<MapView, 'center' | 'zoom'>>(
    () => initialView ?? (focused !== undefined ? focusOn(focused) : at != null ? { center: at, zoom: PLACE_ZOOM } : locations.length === 0 ? DEFAULT_VIEW : fitView(locations, size)),
  );
  const placed = useRef(initialView !== undefined || at != null || locations.length > 0);
  const [selected, setSelected] = useState<string | null>(focusUserId ?? null);
  const [endedIds, setEndedIds] = useState<readonly string[]>([]);
  const [bringTarget, setBringTarget] = useState<string | null>(null);
  const [notice, announce] = useTransientNotice();
  const [caughtUp, setCaughtUp] = useState(false);
  const [preferenceStore] = useState<MapPreferencesStore>(() => preferences ?? createMapPreferences());
  const choices = useUnifiedMapChoices({ initialFocus: initialFocus ?? (at != null ? 'publications' : 'friends'), preferences: preferenceStore });
  const [engine] = useState<LocationEngine>(() => locationEngine ?? createBrowserLocationEngine());
  const [located, setLocated] = useState<GeoPoint | null>(null);
  const [locationRefused, setLocationRefused] = useState(false);
  const sessionViewer = useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user.id : null));
  const viewer = viewerId === undefined ? sessionViewer : viewerId;
  /* « Partager la mienne » : le verdict de la PAIRE, servi par la passerelle — jamais supposé de ce que l'autre me partage
     (les cercles sont dirigés). Sans verdict lisible, rien n'est offert ; un partage déjà en cours reste modifiable. */
  const circle = useQuery(
    { ...profileCircleQueryOptions({ ...deps, handle: selected ?? '', viewerId: viewer ?? '' }), enabled: selected !== null && viewer !== null },
    appQueryClient,
  );
  const shareOffered = rowOffered(relationActionsOf(circle.data ?? null), 'location', false);

  useEffect(() => {
    if (placed.current || locations.length === 0) return;
    placed.current = true;
    setView(focused !== undefined ? focusOn(focused) : fitView(locations, size));
  }, [locations, size.width, size.height]);

  useSharedLocationsUpkeep({ store, watch });
  const mapTalkie = useSharedLocationsMapTalkie({ language, watch, ...talkieOptions });

  const calmCenter = useCalm(`${view.center.latitude.toFixed(5)},${view.center.longitude.toFixed(5)},${view.zoom}`, REQUEST_CALM_MS);
  const calmView = useMemo<MapView>(() => {
    const [latitude = 0, longitude = 0, zoom = view.zoom] = calmCenter.split(',').map(Number);
    return { center: { latitude, longitude }, zoom, ...size };
  }, [calmCenter, size.width, size.height]);
  const search = useUnifiedMapSearch(initialSearch);
  const nearby = useMapPublications({ deps: aroundDeps, calmView, mode: choices.mode, enabled: online, kinds: choices.kinds, query: search.query, servedQuery: search.servedQuery });
  const liveRadiusKm = viewRadiusKm({ ...view, ...size });
  const framed = useRef({ publications: nearby.publications, radiusKm: liveRadiusKm });
  framed.current = { publications: nearby.publications, radiusKm: liveRadiusKm };
  const [namer] = useState<PlaceNamer>(() => placeNamer ?? (async (at) => (await loadPlaceParts(aroundDeps, at)) ?? partsFromPublications({ ...framed.current, center: at })));
  const placeTitle = useMapPlaceTitle({ namer, center: view.center, radiusKm: liveRadiusKm });
  const displayLanguages = useDisplayLanguages();
  const own = useOwnPosition(locate);
  const myPosition = located ?? own.position;
  const me = useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user : null));
  const center = sharing === undefined ? sharedLocationSharingCenter() : sharing;
  const roster = useStore(center?.store ?? NO_SHARING, (state) => state.roster);
  const [selfOpen, setSelfOpen] = useState(false);
  const [shareSheet, setShareSheet] = useState<ShareSheetRequest | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const links =useQuery({ ...relationLinksQueryOptions(aroundDeps), enabled: viewer !== null }, appQueryClient);
  /* Ce qui part AVEC ma position (batterie, point choisi) : la relecture de mon partage, à la demande de ma fiche. */
  const ownShare = useQuery({ queryKey: [...SHARED_LOCATIONS_QUERY_KEY, 'mine'] as const, queryFn: () => loadOwnSharedLocation(deps), staleTime: 30_000, enabled: viewer !== null && selfOpen }, appQueryClient);
  const moods = useQuery({ ...statusMoodsQueryOptions(aroundDeps), staleTime: staleWhileLive(appQueryClient, 60_000), enabled: viewer !== null }, appQueryClient);
  /* L'anneau de story des plaques (#25271) : lu dans le plateau déjà servi, jamais demandé d'ici. */
  const storyRingOf = useAuthorStoryRings({ id: me?.id, isAnonymous: viewer === null }, { client: appQueryClient, cacheOnly: true });
  const circleLinks = useMemo(() => (links.data ?? []).filter((link) => RELATION_LEVELS.indexOf(link.effectiveLevel) >= RELATION_LEVELS.indexOf(SHARE_CANDIDATE_FLOOR)), [links.data]);
  const opened = useRef(false);
  useEffect(() => {
    if (!openSharing || opened.current || !own.settled) return;
    opened.current = true;
    if (own.position !== null) {
      placed.current = true;
      setView({ center: own.position, zoom: SELF_ZOOM });
      setSelfOpen(true);
      setSelected(null);
    }
    setShareSheet({ kind: 'all' });
  }, [openSharing, own.settled, own.position]);

  const calmQuery = useCalm(bboxQuery(viewBbox({ ...view, ...size })), REQUEST_CALM_MS);
  const bbox = caughtUp ? bboxOfQuery(calmQuery) : WORLD;
  const caught = useQuery({ ...sharedLocationsQueryOptions(deps, bbox, { includeEnded: !caughtUp }), staleTime: 15_000, refetchOnMount: 'always' }, appQueryClient);
  useEffect(() => {
    if (caught.data === undefined) return;
    store.getState().merge(caught.data.items, { bbox: caught.data.bbox, requestedAt: caught.data.requestedAt });
    if (bboxQuery(caught.data.bbox) === bboxQuery(WORLD)) setEndedIds(caught.data.ended.map((item) => item.userId));
    /* Un monde servi par le cache d'une visite précédente ne suffit pas : on attend celui de CETTE ouverture. */
    if (caught.isFetchedAfterMount && bboxQuery(caught.data.bbox) === bboxQuery(WORLD)) setCaughtUp(true);
  }, [caught.data, caught.isFetchedAfterMount, store]);

  const status = caught.isError ? 'failed' : caughtUp || caught.data !== undefined ? 'ready' : 'loading';
  const unnamed = useMemo(
    () =>
      [...new Set([...locations.map((location) => location.userId), ...Object.keys(roster.entries), ...circleLinks.map((link) => link.userId)])]
        .filter((id) => knownPersonByIdInConversations(appQueryClient, id) === null)
        .slice(0, PROFILE_FETCH_CAP),
    [locations, roster.entries, circleLinks],
  );
  const profiles = useQueries({ queries: unnamed.map((id) => ({ ...publicProfileQueryOptions({ ...deps, handle: id }), enabled: online })) }, appQueryClient);
  const profileOf = (userId: string): PublicProfileView | undefined => profiles[unnamed.indexOf(userId)]?.data;

  if (!ready) return <div ref={measured.ref} className="relative h-full w-full" aria-busy="true" />;
  const mapView: MapView = { ...view, ...size };
  const personOf = (userId: string): SharedLocationPerson => {
    const known = knownPersonByIdInConversations(appQueryClient, userId);
    const profile = known === null ? profileOf(userId) : undefined;
    if (profile !== undefined) return personOfProfile(profile, Date.now());
    const name = known?.displayName ?? known?.username ?? null;
    const served = servedPresenceSnapshotByIdInConversations(appQueryClient, userId);
    const seen = served?.lastActiveAt ?? null;
    return { name, initials: initialsOf(name ?? '?'), avatar: known?.avatar ?? undefined, ...(known === null ? {} : { handle: known.username }), presence: served?.status, ...(seen === null ? {} : { lastActiveAt: seen }) };
  };
  const someone = translateCircles(language, 'positions.someone');
  const sharingPersonOf = (userId: string): SharingPerson | null => {
    const person = personOf(userId);
    return person.name === null ? null : { name: person.name, avatar: person.avatar, ...(person.handle === undefined ? {} : { handle: person.handle }) };
  };
  const levelOf = (userId: string) => links.data?.find((link) => link.userId.toLowerCase() === userId.toLowerCase())?.effectiveLevel ?? byUser[userId]?.circle;
  const viewers = selfViewersOf({ roster, now: Date.now(), nameOf: sharingPersonOf, circleOf: levelOf });
  const moodOf = moodsByAuthor(moods.data ?? []);
  const faceOf = (userId: string): ViewerFace => {
    const person = personOf(userId);
    const mood = moodOf.get(userId);
    return { avatar: person.avatar, presence: person.presence, mood: mood === undefined || mood === '' ? undefined : mood, ring: profileOf(userId)?.profile.decor?.avatarRing ?? null };
  };
  const asCandidate = ({ userId, name, avatar, circle }: { readonly userId: string; readonly name: string | null; readonly avatar: string | undefined; readonly circle?: ShareCandidate['circle'] }): ShareCandidate => ({
    userId,
    name: name ?? someone,
    avatar,
    ...(personOf(userId).handle === undefined ? {} : { handle: personOf(userId).handle }),
    ...(circle === undefined ? {} : { circle }),
  });
  const candidatesOf = (request: ShareSheetRequest): readonly ShareCandidate[] => {
    if (request.kind === 'one') return viewers.filter((row) => row.userId === request.userId).map(asCandidate);
    if (request.kind === 'person') {
      const person = personOf(request.userId);
      const circleOfPerson = levelOf(request.userId);
      return [asCandidate({ userId: request.userId, name: person.name, avatar: person.avatar, ...(circleOfPerson === undefined ? {} : { circle: circleOfPerson }) })];
    }
    const seeingMe = viewers.map(asCandidate);
    const onMap = locations.flatMap((location) => {
      const person = sharingPersonOf(location.userId);
      return person === null ? [] : [{ userId: location.userId, ...person, ...(location.circle === undefined ? {} : { circle: location.circle }) }];
    });
    const directory = new Map(circleLinks.flatMap((link) => {
      const person = sharingPersonOf(link.userId);
      return person === null ? [] : [[link.userId, person] as const];
    }));
    return shareCandidates({ recipients: seeingMe.length > 0 ? seeingMe : onMap, links: circleLinks, directory });
  };
  const openSelf = (): void => {
    setSelfOpen(true);
    setSelected(null);
    if (myPosition !== null) setView((current) => ({ ...current, center: myPosition }));
  };
  const deselect = (): void => setSelected(null);
  /** Choisir une personne (épingle, rail, fiche arrêtée, ↑/↓) : sa fiche monte, le focus passe côté amis, la carte vient sur elle. */
  const choose = (userId: string, touch: UnifiedMapTouch): void => {
    choices.touched(touch);
    setSelected(userId);
    setSelfOpen(false);
    const location = byUser[userId];
    if (location !== undefined) setView((current) => ({ ...current, center: { latitude: location.latitude, longitude: location.longitude } }));
  };
  const searchQuery = search.query;
  const shownLocations = searchQuery === null ? locations : locations.filter((location) => matchesPersonSearch({ name: personOf(location.userId).name, handle: personOf(location.userId).handle }, searchQuery));
  const hiddenBySearch = selected !== null && byUser[selected] !== undefined && !shownLocations.some((location) => location.userId === selected);
  const found =
    searchQuery === null
      ? []
      : mapSearchResults({
          query: searchQuery,
          people: shownLocations.map((location) => {
            const person = personOf(location.userId);
            return { id: location.userId, name: person.name, handle: person.handle, avatar: person.avatar, point: { latitude: location.latitude, longitude: location.longitude } };
          }),
          publications: nearby.publications.filter((publication) => choices.kinds.has(publication.kind)),
        });
  const searchRows = found.map((result): MapSearchRow => {
    if (result.kind === 'person') return { kind: 'person', id: result.id, name: result.person.name ?? someone, avatar: result.person.avatar, presence: personOf(result.id).presence, ring: profileOf(result.id)?.profile.decor?.avatarRing ?? null };
    const post = result.publication.post;
    const text = resolveFeedText({ preferredLanguages: displayLanguages, originalLanguage: post.originalLanguage, translations: post.translations, content: post.content ?? '' }).text;
    return { kind: 'publication', id: result.id, type: result.publication.kind, caption: publicationSearchCaption({ text, publication: result.publication }) };
  });
  const typeSearch = (text: string): void => {
    search.setText(text);
    const typed = mapSearchQuery(text);
    if (selected === null || typed === null) return;
    const person = personOf(selected);
    if (!matchesPersonSearch({ name: person.name, handle: person.handle }, typed)) setSelected(null);
  };
  const pickFound = (row: MapSearchRow): void => {
    if (row.kind === 'person') return choose(row.id, 'person');
    const target = nearby.publications.find((publication) => publication.id === row.id);
    if (target === undefined) return;
    choices.touched('publication');
    setSelected(null);
    placed.current = true;
    setView((current) => ({ center: target.point, zoom: Math.max(current.zoom, PLACE_ZOOM) }));
  };
  const rail = railOrder({
    people: shownLocations.map((location) => ({ id: location.userId, circle: levelOf(location.userId), distanceMeters: myPosition === null ? null : sharedLocationDistanceMeters(myPosition, location) })),
    names: Object.fromEntries(shownLocations.map((location) => [location.userId, personOf(location.userId).name ?? location.userId])),
  });
  /** Toucher la pastille d'un groupe (#22713) : la carte se rapproche jusqu'à les montrer tous, ou ouvre la première personne d'un groupe qui tient en un point. */
  const openGroup = (ids: readonly string[]): void => {
    const members = ids.flatMap((id) => {
      const location = byUser[id];
      return location === undefined ? [] : [{ id, point: { latitude: location.latitude, longitude: location.longitude } }];
    });
    if (members.length === 0) return;
    const tap = groupTap(members);
    if (tap.kind === 'select') return choose(tap.id, 'person');
    placed.current = true;
    setView(fitView(members.map((member) => member.point), size));
  };
  const step = (direction: RailDirection): void => {
    const neighbor = railNeighbor({ selected, rail, direction });
    if (neighbor !== null) choose(neighbor, 'rail');
  };
  const reask = (userId: string): void => {
    void requestSharedLocation({ deps, userId, kind: 'reask' }).then((outcome) => announce(requestNotice(language, outcome, personOf(userId).name ?? someone)));
  };
  const entries = railEntries({ rail, ended: endedIds, selected });
  const personLocated = selected !== null && byUser[selected] !== undefined && !hiddenBySearch;
  const locateMe = (): void => {
    void engine.locate().then((outcome) => {
      if (!outcome.ok) {
        if (outcome.reason === 'denied') setLocationRefused(true);
        return;
      }
      const point = { latitude: outcome.place.latitude, longitude: outcome.place.longitude };
      setLocated(point);
      setLocationRefused(false);
      placed.current = true;
      setView({ center: point, zoom: SELF_ZOOM });
    });
  };
  /** 1, 2 et 3 choisissent l'affichage (#22715, iso ⌘1 à ⌘3 d'iOS) ; jamais dans un champ, jamais avec un modificateur. */
  const chooseModeByKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || isEditable(event.target)) return;
    const mode = modeOfKey(event.key);
    if (mode === null) return;
    event.preventDefault();
    choices.chooseMode(mode);
  };
  const openPublication = (publication: MapPublication): void => {
    choices.touched('publication');
    open(publicationHref(publication));
  };
  const openZone = (zoneToOpen: MapZone): void => {
    choices.touched('denseZone');
    setZone(zoneToOpen);
  };
  const opacities = layerOpacities({ focus: choices.focus, locatedPeople: locations.length });
  const notices = mapNotices({ offline: !online, peopleFailed: status === 'failed', publicationsFailed: nearby.failed, locationRefused });
  /* Sous une recherche, la carte ne peint aucune zone : la liste non plus. */
  const listedZones = choices.mode === 'list' && searchQuery === null ? zonePins(nearby.cells, choices.kinds) : [];
  const showsList = choices.mode === 'list' && nearby.rows.length + listedZones.length > 0;
  /* Les fiches se montrent dans les mêmes cas que `bottom` ci-dessous les pose : le trait les accompagne (#22711). */
  const showsCards = !selfOpen && personLocated && (choices.focus === 'friends' || !showsList);
  const trace = showsCards && selected !== null ? personTrace({ person: byUser[selected] ?? null, me: myPosition }) : null;
  const situation = mapSituation({ showsCards, showsSelfCard: selfOpen, zoneOpen: zone !== null, searching: search.open });
  const cards = personLocated ? (
    <UnifiedMapCardRow
      rail={rail}
      selectedId={selected}
      width={size.width}
      onSettle={(userId) => choose(userId, 'rail')}
      onDismiss={deselect}
      renderCard={(userId) => {
        const location = byUser[userId];
        if (location === undefined) return null;
        const person = personOf(userId);
        const name = person.name ?? someone;
        return (
          <UnifiedMapHostedCard
            language={language}
            location={location}
            name={name}
            avatar={person.avatar}
            circle={levelOf(userId)}
            me={myPosition}
            offline={!online}
            shareOffered={userId === selected && shareOffered}
            ringRef={profileOf(userId)?.profile.decor?.avatarRing ?? null}
            presence={person.presence}
            lastActiveAt={person.lastActiveAt}
            mood={moodOf.get(userId)}
            storyRing={storyRingOf(userId)}
            handle={person.handle}
            now={Date.now()}
            talking={mapTalkie.talkingTo === userId}
            bringDeps={deps}
            handlers={cardHandlers({
              language,
              location,
              name,
              avatar: person.avatar,
              deps,
              talkie: mapTalkie.talkie,
              announce,
              onBring: () => setBringTarget(userId),
              onShareMine: () => setShareSheet({ kind: 'person', userId }),
              onAuthorizeLocation: locateMe,
              onStep: step,
              onDismiss: deselect,
            })}
          />
        );
      }}
    />
  ) : null;
  const bottom = selfOpen ? (
    <MapSelfCard
      language={language}
      viewers={viewers}
      faceOf={faceOf}
      located={myPosition !== null}
      sharesBattery={ownShare.data?.shareBattery === true}
      fixedPoint={ownShare.data?.source === 'manual'}
      onViewer={(userId) => setShareSheet({ kind: 'one', userId })}
      onManage={() => setShareSheet({ kind: 'all' })}
      onStopAll={() => viewers.forEach((viewer) => void center?.stopSharing(viewer.userId))}
      onEnableLocation={locateMe}
      onSettings={() => setSettingsOpen(true)}
      onClose={() => setSelfOpen(false)}
    />
  ) : personLocated && choices.focus === 'friends' ? (
    cards
  ) : showsList ? (
    <MapFrameList language={language} zones={listedZones} rows={nearby.rows} enabled={choices.kinds} me={myPosition} preferredLanguages={displayLanguages} onZone={(cell) => openZone({ cell, degrees: nearby.cellDegrees })} onOpen={openPublication} />
  ) : (
    cards
  );
  return (
    <div ref={measured.ref} className="relative flex h-full w-full" onKeyDown={chooseModeByKey}>
      <div className="relative h-full min-w-0 flex-1">
        <SharedLocationsMapView
          language={language}
          locations={shownLocations}
          view={mapView}
          personOf={personOf}
          formatTime={timeFormatter(language)}
          status={status}
          onZoom={(delta) => setView((current) => zoomView({ ...current, ...size }, delta))}
          onPan={(dx, dy) => setView((current) => panView({ ...current, ...size }, dx, dy))}
          selectedUserId={selected}
          offline={!online}
          now={Date.now()}
          talkie={mapTalkie.talkie}
          onSelect={(userId) => choose(userId, 'person')}
          onGroup={openGroup}
          keyShortcuts={MODE_KEYS}
          rail={
            entries.length > 1 && chromeMounted('rail', situation) ? (
              <UnifiedMapRail
                language={language}
                expanded={railExpanded(choices.focus)}
                entries={entries}
                faceOf={(userId) => {
                  const person = personOf(userId);
                  const location = byUser[userId];
                  return {
                    name: person.name ?? someone,
                    avatar: person.avatar,
                    presence: person.presence,
                    ringRef: profileOf(userId)?.profile.decor?.avatarRing ?? null,
                    ...(location === undefined ? {} : { spoken: rowText({ language, location, person, formatTime: timeFormatter(language) }) }),
                  };
                }}
                me={{ name: me?.displayName ?? me?.username ?? translateCircles(language, 'map.self.title'), avatar: me?.avatar ?? undefined, presence: undefined }}
                onMe={openSelf}
                onPerson={(userId) => choose(userId, 'rail')}
                onEnded={reask}
                onExpand={() => choices.touched('rail')}
              />
            ) : null
          }
          peopleOpacity={opacities.people}
          mapStyle={choices.style}
          layers={
            <>
              <MapPublicationsLayer
                language={language}
                view={mapView}
                radiusKm={nearby.radiusKm}
                cellDegrees={nearby.cellDegrees}
                mode={choices.mode}
                cells={nearby.cells}
                publications={nearby.publications}
                enabled={choices.kinds}
                densityOpacity={opacities.density}
                searching={searchQuery !== null}
                onOpen={openPublication}
                onZone={(cell) => openZone({ cell, degrees: nearby.cellDegrees })}
              />
              {trace === null || selected === null ? null : <MapPersonTrace language={language} trace={trace} view={mapView} circle={levelOf(selected)} />}
            </>
          }
          onTap={(point) => {
            const cell = searchQuery === null && showsDensity(choices.mode) ? zoneAt(geoAt(point, mapView), nearby.cells, nearby.cellDegrees, choices.kinds) : null;
            if (cell !== null) {
              openZone({ cell, degrees: nearby.cellDegrees });
              return;
            }
            choices.touched('emptyMap');
            deselect();
          }}
          overlays={
            myPosition === null ? null : (
              <MapSelfPin
                language={language}
                position={myPosition}
                view={mapView}
                me={{ name: me?.displayName ?? me?.username ?? translateCircles(language, 'map.self.title'), avatar: me?.avatar ?? undefined }}
                selected={selfOpen}
                onPress={openSelf}
              />
            )
          }
          top={
            <UnifiedMapTopChrome
              language={language}
              back={back}
              viewers={viewersCount(viewers.length)}
              onViewers={() => setShareSheet({ kind: 'all' })}
              enabledKinds={choices.kinds}
              onToggleKind={choices.toggleKind}
              notices={notices}
              onRetry={(layer) => (layer === 'people' ? void caught.refetch() : nearby.retry())}
              situation={situation}
              title={placeTitle}
              search={{ open: search.open, text: search.text, searching: searchQuery !== null, pending: nearby.searchPending, rows: searchRows, onOpen: search.openSearch, onClose: search.close, onText: typeSearch, onPick: pickFound }}
            />
          }
          side={
            <UnifiedMapFloatingButtons
              language={language}
              mode={choices.mode}
              style={choices.style}
              locationRefused={locationRefused}
              onCycleMode={choices.cycleMode}
              onCycleStyle={choices.cycleStyle}
              onLocate={locateMe}
              situation={situation}
            />
          }
          detail={bottom}
        />
        {mapTalkie.banner((userId) => personOf(userId).name ?? someone)}
        {notice === null ? null : <ThreadHeaderNotice text={notice} marker="map" />}
      </div>
      {shareSheet === null ? null : <MapShareSheet language={language} candidates={candidatesOf(shareSheet)} faceOf={faceOf} {...(sharing === undefined ? {} : { sharing })} onClose={() => setShareSheet(null)} />}
      {zone === null ? null : (
        <MapZoneSheet
          language={language}
          zone={zone}
          placement={zoneLayout}
          deps={aroundDeps}
          preferredLanguages={displayLanguages}
          enabled={choices.kinds}
          me={myPosition}
          people={locations.map((location) => {
            const person = personOf(location.userId);
            return {
              id: location.userId,
              name: person.name ?? someone,
              avatar: person.avatar,
              circle: levelOf(location.userId),
              precision: location.precision,
              point: { latitude: location.latitude, longitude: location.longitude },
              ringRef: profileOf(location.userId)?.profile.decor?.avatarRing ?? null,
              presence: person.presence,
            };
          })}
          onOpen={(row) => {
            setZone(null);
            openPublication(row);
          }}
          onPickPerson={(userId) => {
            setZone(null);
            choose(userId, 'person');
          }}
          onClose={() => setZone(null)}
        />
      )}
      {settingsOpen ? <MapSelfSettingsSheet language={language} onClose={() => setSettingsOpen(false)} /> : null}
      {bringTarget === null ? null : <UnifiedMapBringFlow language={language} personId={bringTarget} name={personOf(bringTarget).name ?? someone} deps={deps} onNotice={announce} onDone={() => setBringTarget(null)} />}
    </div>
  );
}
