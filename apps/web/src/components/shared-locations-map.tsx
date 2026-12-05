import { useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand/react';
import { createStore } from 'zustand/vanilla';
import { getUserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { apiDeps } from '@/lib/api/deps';
import { publicProfileQueryOptions, type PublicProfileView } from '@/lib/api/public-profile';
import { appQueryClient } from '@/lib/api/query-client';
import { sharedLocationsQueryOptions, type SharedLocation, type SharedLocationDeps } from '@/lib/api/shared-locations';
import { profileCircleQueryOptions } from '@/lib/api/profile-circle';
import { sessionStore } from '@/lib/api/session';
import { watchRealtime, type WatchRealtime } from '@/lib/api/watch-realtime';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { bboxQuery, fitView, geoAt, panView, viewBbox, zoomView, type GeoBbox, type MapSize, type MapView } from '@/lib/map/slippy';
import { useOnline } from '@/lib/net/online';
import { knownPersonByIdInConversations, servedPresenceByIdInConversations } from '@/lib/profile/known-people-cache';
import { relationActionsOf } from '@/lib/profile/relation-face';
import { rowOffered } from '@/routes/user-profile-relation-rows';
import { navigate } from '@/lib/router';
import { relationLinksQueryOptions } from '@/lib/api/relations';
import type { NearbyDeps } from '@/lib/api/nearby-publications';
import { statusMoodsQueryOptions } from '@/lib/api/stories';
import { publicationHref, showsDensity, zoneAt, type MapPublication, type MapZone } from '@/lib/map/publications';
import type { OwnLastPosition } from '@/lib/shared-locations/own-last-position';
import { selfViewersOf, shareCandidates, SHARE_CANDIDATE_FLOOR, type ShareCandidate, type SharingPerson } from '@/lib/shared-locations/share-candidates';
import { EMPTY_ROSTER } from '@/lib/shared-locations/shared-location-roster';
import { sharedLocationSharingCenter } from '@/lib/shared-locations/shared-location-sharing-live';
import type { SharedLocationSharingCenter, SharedLocationSharingState } from '@/lib/shared-locations/shared-location-sharing';
import { RELATION_LEVELS } from '@meeshy/shared/types/relation';
import { moodsByAuthor } from '@/lib/view/story-tray';
import { useReaderLanguages } from '@/lib/view/use-reader';
import { sharedLocationsStore, type SharedLocationsStoreApi } from '@/lib/shared-locations/shared-locations-live';
import { SHARED_LOCATIONS_WORLD as WORLD, useSharedLocationsUpkeep } from '@/lib/shared-locations/use-shared-locations-upkeep';
import { initialsOf } from '@/lib/view/conversation';

import { SharedLocationCard } from './shared-location-card';
import { SharedLocationsMapView, type SharedLocationPerson } from './shared-locations-map-view';
import { useSharedLocationsMapTalkie } from './shared-locations-map-talkie';
import { MapPublicationsLayer } from './map-publications-layer';
import { MapPublicationModeSwitch, MapPublicationsList } from './map-publications-list';
import { MapSelfCard, type ViewerFace } from './map-self-card';
import { MapSelfSettingsSheet, MapShareSheet } from './map-share-sheet';
import { MapZoneSheet } from './map-zone-sheet';
import { MapSelfPin, useMapPublications, useOwnPosition, usePublicationMode } from './shared-locations-map-layers';

/**
 * **LA CARTE DES POSITIONS PARTAGÉES, SON HÔTE** (#16984) — l'état de la vue et le
 * branchement de la vue pure (`shared-locations-map-view.tsx`).
 *
 * - **Cache d'abord** : le magasin (`shared-locations-live.ts`) se peint au premier
 *   rendu ; le rattrapage `GET /relations/locations?bbox=` ne fait que le compléter,
 *   jamais de spinner sur un magasin non vide.
 * - **Par emprise** : le premier rattrapage de chaque ouverture couvre le MONDE (un lien
 *   qui partage loin de la vue initiale est trouvé, et une fin manquée pendant que la
 *   carte était fermée est effacée partout) ; ensuite, seule la zone visible est
 *   demandée, avec 300 ms de calme (un glisser ne fait pas une requête par pixel).
 *   Chaque rattrapage fait foi dans SON emprise (`merge` avec sa portée).
 * - **Les états** : un premier rattrapage en cours ne dit pas « personne », un échec le
 *   dit et propose de réessayer.
 * - **Le direct** : `location:share-changed|ended` via la socket vivante, chargée à la
 *   demande (`watchRealtime`).
 * - **Le terme** : le serveur n'émet rien à l'échéance, un seul minuteur armé sur la
 *   prochaine `expiresAt` retire ce qui est échu.
 * - **Les noms, les visages et la présence** viennent des caches de l'onglet (liste des
 *   conversations), puis de la fiche publique de qui n'y figure pas (au plus quarante,
 *   comme l'onglet « Cercles ») — chacun tel que le serveur l'a servi, présence comprise
 *   (loi d'amitié) : rien n'est inventé, une personne inconnue est « Quelqu'un ».
 * - **Les feuilles se rangent** (#19888, iso iOS #19885) : la liste se range et revient ; la fiche fermée d'une personne
 *   qui partage encore se rappelle par un bouton qui la nomme.
 * - **Le talkie** (#19888) : un émetteur pour toute la carte, emprunté par l'appui long sur un Proche ou un Sang.
 * - **Les publications** (#21566, #21598–#21600) : la densité en halos, par-dessus, sur une vue serrée (≤ 5 km), les
 *   épingles du cadre ; toucher une zone ouvre la liste de ses publications. Le mode épingles ne peint jamais de
 *   nappe (une épingle par zone au-delà de 5 km) ; le mode liste lit le cadre à toute échelle. Toucher l'une l'ouvre.
 * - **Moi** (#21567, #21568, #21569) : toucher ma position ouvre ma fiche (« Qui me voit », la roue des réglages de
 *   ce qui part avec elle, par-dessus la carte) ; ouverte depuis mon profil (`?share=1`), la carte vient sur moi et
 *   la feuille de partage s'ouvre, mes cercles d'Ami au Sang quand personne ne me voit encore.
 */

const PROFILE_FETCH_CAP = 40;

const personOfProfile = (view: PublicProfileView, now: number): SharedLocationPerson => {
  const name = view.profile.displayName ?? view.profile.username;
  const presence =
    view.presence === null
      ? undefined
      : getUserPresenceStatus({ isOnline: view.presence.isOnline, ...(view.presence.lastActiveAt === null ? {} : { lastActiveAt: view.presence.lastActiveAt }) }, now);
  return { name, initials: initialsOf(name), avatar: view.profile.avatar ?? undefined, presence };
};

const DEFAULT_SIZE: MapSize = { width: 360, height: 480 };
/** Ma position, vue de près : le quartier se lit autour de moi (≤ 5 km, les publications proches paraissent). */
const SELF_ZOOM = 14;

/** Qui la feuille de partage propose : tout le monde (ceux qui me voient, sinon la carte, sinon mes cercles) ou une personne. */
type ShareSheetRequest = { readonly kind: 'all' } | { readonly kind: 'one'; readonly userId: string };

/** Hors session : aucun partage, un magasin immobile. */
const NO_SHARING = createStore<SharedLocationSharingState>(() => ({ roster: EMPTY_ROSTER, busy: false }));
const REQUEST_CALM_MS = 300;
const DEFAULT_VIEW: Pick<MapView, 'center' | 'zoom'> = { center: { latitude: 20, longitude: 0 }, zoom: 2 };

const bboxOfQuery = (query: string): GeoBbox => {
  const [minLongitude = -180, minLatitude = -90, maxLongitude = 180, maxLatitude = 90] = query.split(',').map(Number);
  return { minLongitude, minLatitude, maxLongitude, maxLatitude };
};

function useMeasuredWidth(ref: { readonly current: HTMLElement | null }): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (node === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setWidth(Math.round(node.clientWidth) || null));
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** Une valeur PRIMITIVE : un objet neuf à chaque rendu relancerait le minuteur sans fin. */
function useCalm<T extends string | number>(value: T, ms: number): T {
  const [calm, setCalm] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setCalm(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return calm;
}

/** Le zoom suit la précision accordée : l'endroit exact se voit de près, une ville de plus haut. */
const FOCUS_ZOOM = { exact: 15, neighborhood: 13, city: 10 } as const satisfies Readonly<Record<SharedLocation['precision'], number>>;
const focusOn = (location: SharedLocation): Pick<MapView, 'center' | 'zoom'> => ({ center: { latitude: location.latitude, longitude: location.longitude }, zoom: FOCUS_ZOOM[location.precision] });

const timeFormatter = (language: InterfaceLanguage) => {
  const format = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' });
  return (iso: string): string => format.format(new Date(iso));
};

export function SharedLocationsMap({
  language,
  store = sharedLocationsStore,
  deps = apiDeps,
  watch = watchRealtime,
  initialView,
  focusUserId,
  viewerId,
  sharing,
  talkieOptions,
  openSharing = false,
  locate,
  aroundDeps = apiDeps,
  open = navigate,
}: {
  readonly language: InterfaceLanguage;
  readonly store?: SharedLocationsStoreApi;
  readonly deps?: SharedLocationDeps;
  readonly watch?: WatchRealtime;
  readonly initialView?: Pick<MapView, 'center' | 'zoom'>;
  /** La personne sur qui la carte s'ouvre (« Voir sur la carte » de sa fiche) : centrée, choisie, sa feuille ouverte. */
  readonly focusUserId?: string;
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
  /** Le port des publications proches, de mes liens et des humeurs ; celui de l'app par défaut. */
  readonly aroundDeps?: NearbyDeps;
  /** Ouvre une publication ; le routeur par défaut. */
  readonly open?: (url: string) => void;
}) {
  const ready = useCirclesCatalog(language);
  const online = useOnline();
  const frame = useRef<HTMLDivElement>(null);
  const measured = useMeasuredWidth(frame);
  const size: MapSize = { width: Math.min(measured ?? DEFAULT_SIZE.width, 720), height: DEFAULT_SIZE.height };
  const byUser = useStore(store, (state) => state.byUser);
  const locations = useMemo(() => Object.values(byUser), [byUser]);
  const focused = focusUserId === undefined ? undefined : byUser[focusUserId];
  const [view, setView] = useState<Pick<MapView, 'center' | 'zoom'>>(() => initialView ?? (focused !== undefined ? focusOn(focused) : locations.length === 0 ? DEFAULT_VIEW : fitView(locations, size)));
  const placed = useRef(initialView !== undefined || locations.length > 0);
  const [selected, setSelected] = useState<string | null>(focusUserId ?? null);
  const [cardOpen, setCardOpen] = useState(focusUserId !== undefined);
  const [listFolded, setListFolded] = useState(false);
  const [caughtUp, setCaughtUp] = useState(false);
  const sessionViewer = useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user.id : null));
  const viewer = viewerId === undefined ? sessionViewer : viewerId;
  /* « Partager la mienne » : le verdict de la PAIRE, servi par la passerelle — jamais supposé de ce que l'autre me partage
     (les cercles sont dirigés). Sans verdict lisible, rien n'est offert ; un partage déjà en cours reste modifiable. */
  const circle = useQuery(
    { ...profileCircleQueryOptions({ ...deps, handle: selected ?? '', viewerId: viewer ?? '' }), enabled: selected !== null && viewer !== null && cardOpen },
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

  const [mode, setMode] = usePublicationMode();
  const calmCenter = useCalm(`${view.center.latitude.toFixed(5)},${view.center.longitude.toFixed(5)},${view.zoom}`, REQUEST_CALM_MS);
  const calmView = useMemo<MapView>(() => {
    const [latitude = 0, longitude = 0, zoom = view.zoom] = calmCenter.split(',').map(Number);
    return { center: { latitude, longitude }, zoom, ...size };
  }, [calmCenter, size.width, size.height]);
  const nearby = useMapPublications({ deps: aroundDeps, calmView, mode, enabled: online });
  const { languages: readerLanguages } = useReaderLanguages();
  const own = useOwnPosition(locate);
  const me = useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user : null));
  const center = sharing === undefined ? sharedLocationSharingCenter() : sharing;
  const roster = useStore(center?.store ?? NO_SHARING, (state) => state.roster);
  const [selfOpen, setSelfOpen] = useState(false);
  const [shareSheet, setShareSheet] = useState<ShareSheetRequest | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [zone, setZone] = useState<MapZone | null>(null);
  const links = useQuery({ ...relationLinksQueryOptions(aroundDeps), enabled: viewer !== null }, appQueryClient);
  const moods = useQuery({ ...statusMoodsQueryOptions(aroundDeps), staleTime: 60_000, enabled: viewer !== null }, appQueryClient);
  const circleLinks = useMemo(() => (links.data ?? []).filter((link) => RELATION_LEVELS.indexOf(link.effectiveLevel) >= RELATION_LEVELS.indexOf(SHARE_CANDIDATE_FLOOR)), [links.data]);
  const opened = useRef(false);
  useEffect(() => {
    if (!openSharing || opened.current || !own.settled) return;
    opened.current = true;
    if (own.position !== null) {
      placed.current = true;
      setView({ center: own.position, zoom: SELF_ZOOM });
      setSelfOpen(true);
      setCardOpen(false);
    }
    setShareSheet({ kind: 'all' });
  }, [openSharing, own.settled, own.position]);

  const calmQuery = useCalm(bboxQuery(viewBbox({ ...view, ...size })), REQUEST_CALM_MS);
  const bbox = caughtUp ? bboxOfQuery(calmQuery) : WORLD;
  const caught = useQuery({ ...sharedLocationsQueryOptions(deps, bbox), staleTime: 15_000, refetchOnMount: 'always' }, appQueryClient);
  useEffect(() => {
    if (caught.data === undefined) return;
    store.getState().merge(caught.data.items, { bbox: caught.data.bbox, requestedAt: caught.data.requestedAt });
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

  if (!ready) return <div ref={frame} aria-busy="true" />;
  const personOf = (userId: string): SharedLocationPerson => {
    const known = knownPersonByIdInConversations(appQueryClient, userId);
    const profile = known === null ? profileOf(userId) : undefined;
    if (profile !== undefined) return personOfProfile(profile, Date.now());
    const name = known?.displayName ?? known?.username ?? null;
    const presence = servedPresenceByIdInConversations(appQueryClient, userId);
    return { name, initials: initialsOf(name ?? '?'), avatar: known?.avatar ?? undefined, presence };
  };
  const someone = translateCircles(language, 'positions.someone');
  const sharingPersonOf = (userId: string): SharingPerson | null => {
    const person = personOf(userId);
    return person.name === null ? null : { name: person.name, avatar: person.avatar };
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
    ...(circle === undefined ? {} : { circle }),
  });
  const candidatesOf = (request: ShareSheetRequest): readonly ShareCandidate[] => {
    if (request.kind === 'one') return viewers.filter((row) => row.userId === request.userId).map(asCandidate);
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
    setCardOpen(false);
    if (own.position !== null) setView((current) => ({ ...current, center: own.position ?? current.center }));
  };
  const openPublication = (publication: MapPublication): void => open(publicationHref(publication));
  const personDetail =
    selected !== null && !cardOpen && byUser[selected] !== undefined ? (
      <button
        type="button"
        data-shared-location-recall={selected}
        onClick={() => setCardOpen(true)}
        className="min-h-[44px] justify-self-start rounded-card px-4 font-semibold transition-transform active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ backgroundColor: 'var(--color-panel)', color: 'var(--color-brand)', border: '1px solid var(--color-border)' }}
      >
        {translateCircles(language, 'positions.card.show', { name: personOf(selected).name ?? someone })}
      </button>
    ) : selected !== null && cardOpen && (status === 'ready' || byUser[selected] !== undefined) ? (
      <SharedLocationCard
        language={language}
        userId={selected}
        name={personOf(selected).name ?? someone}
        location={byUser[selected]}
        shareOffered={shareOffered}
        {...(sharing === undefined ? {} : { sharing })}
        onClose={() => setCardOpen(false)}
      />
    ) : null;
  return (
    <div ref={frame}>
      <SharedLocationsMapView
        language={language}
        locations={locations}
        view={{ ...view, ...size }}
        personOf={personOf}
        formatTime={timeFormatter(language)}
        online={online}
        status={status}
        onRetry={() => void caught.refetch()}
        onZoom={(delta) => setView((current) => zoomView({ ...current, ...size }, delta))}
        onPan={(dx, dy) => setView((current) => panView({ ...current, ...size }, dx, dy))}
        selectedUserId={selected}
        talkie={mapTalkie.talkie}
        onSelect={(userId) => {
          setSelected(userId);
          setCardOpen(true);
          setSelfOpen(false);
        }}
        listFolded={listFolded}
        onToggleList={() => setListFolded((folded) => !folded)}
        layers={
          <MapPublicationsLayer
            language={language}
            view={{ ...view, ...size }}
            radiusKm={nearby.radiusKm}
            cellDegrees={nearby.cellDegrees}
            mode={mode}
            cells={nearby.cells}
            publications={nearby.publications}
            onOpen={openPublication}
            onZone={(cell) => setZone({ cell, degrees: nearby.cellDegrees })}
          />
        }
        onTap={(at) => {
          if (!showsDensity(mode)) return;
          const cell = zoneAt(geoAt(at, { ...view, ...size }), nearby.cells, nearby.cellDegrees);
          if (cell !== null) setZone({ cell, degrees: nearby.cellDegrees });
        }}
        overlays={
          own.position === null ? null : (
            <MapSelfPin
              language={language}
              position={own.position}
              view={{ ...view, ...size }}
              me={{ name: me?.displayName ?? me?.username ?? translateCircles(language, 'map.self.title'), avatar: me?.avatar ?? undefined }}
              selected={selfOpen}
              onPress={openSelf}
            />
          )
        }
        detail={
          <>
            <MapPublicationModeSwitch language={language} mode={mode} onChange={setMode} />
            {selfOpen ? (
              <MapSelfCard
                language={language}
                viewers={viewers}
                faceOf={faceOf}
                onViewer={(userId) => setShareSheet({ kind: 'one', userId })}
                onManage={() => setShareSheet({ kind: 'all' })}
                onSettings={() => setSettingsOpen(true)}
                onClose={() => setSelfOpen(false)}
              />
            ) : (
              personDetail
            )}
            {mode === 'list' ? (
              <MapPublicationsList language={language} rows={nearby.rows} settled={nearby.settled} failed={nearby.failed} preferredLanguages={readerLanguages} onOpen={openPublication} />
            ) : null}
          </>
        }
      />
      {mapTalkie.banner((userId) => personOf(userId).name ?? someone)}
      {shareSheet === null ? null : <MapShareSheet language={language} candidates={candidatesOf(shareSheet)} faceOf={faceOf} {...(sharing === undefined ? {} : { sharing })} onClose={() => setShareSheet(null)} />}
      {zone === null ? null : <MapZoneSheet language={language} zone={zone} deps={aroundDeps} preferredLanguages={readerLanguages} onOpen={openPublication} onClose={() => setZone(null)} />}
      {settingsOpen ? <MapSelfSettingsSheet language={language} onClose={() => setSettingsOpen(false)} /> : null}
    </div>
  );
}
