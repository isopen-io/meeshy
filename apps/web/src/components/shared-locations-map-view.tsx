import '@/styles/unified-map.css';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { QueryClient } from '@tanstack/react-query';

import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { translateCircles } from '@/lib/i18n-circles-catalog';
import { relationLevelIcon, relationLevelLabel, relationLevelTint } from '@/lib/relations/level-labels';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { SharedLocation } from '@/lib/api/shared-locations';
import { spreadPins, type ScreenPoint } from '@/lib/map/fan';
import { metersToPixels, screenPoint, tilesCovering, TILE_SIZE, type MapView } from '@/lib/map/slippy';
import { ESRI_ATTRIBUTION, tileUrlOf } from '@/lib/map/tiles';
import { CHROME_FADE_IN_MS, CHROME_FADE_OUT_MS, MAP_DENSITY } from '@/lib/map/unified-map-chrome-law';
import type { MapStyle } from '@/lib/map/unified-map-rules';
import { groupPins, type PinGroup } from '@/lib/map/unified-map-grouping';
import { ageStamp, spokenPin } from '@/lib/map/unified-map-pins';
import { circleOpens } from '@/lib/map/unified-map-rules';
import { appQueryClient } from '@/lib/api/query-client';
import { arrivalWords, shownArrival } from '@/lib/shared-locations/arrival';
import { pinLifeLabel, usePinLife } from '@/lib/shared-locations/pin-life';
import { whereStampText } from '@/lib/shared-locations/where-stamp';
import { usePhoneUnreachableLasting } from '@/lib/phone-reachability/use-phone-reachability';
import { useUnwellState } from '@/lib/unwell/use-unwell';
import { createLongHold, type HoldSchedule, type LongHold } from '@/lib/talkie/talkie-long-hold';
import type { TalkiePressMode } from '@/lib/talkie/talkie-sender';
import { talkieOfferedAt } from '@/routes/user-profile-talkie';

import { Avatar } from './avatar';
import { GlyphSvg, type GlyphShape } from './glyph';
import { UNIFIED_MAP_GLYPHS } from './glyphs-unified-map';
import { CALL_VIEW_GLYPHS } from './glyphs-call-view';
import { MeeshyAvatarMorph } from './kit/meeshy-avatar-morph';
import { MeeshyGlassButton } from './kit/meeshy-glass-button';
import { MeeshyGlassGroup } from './kit/meeshy-glass-tone';
import { MeeshyMapPin, MeeshyPinCluster } from './kit/meeshy-map-pin';
import { InactivityGlyph } from './inactivity-glyph';
import { PhoneCallGlyph } from './phone-call-glyph';

/**
 * **LA CARTE DES POSITIONS PARTAGÉES, SA VUE** (#16984) — le web REÇOIT les positions de
 * mes liens (dès Ami), il n'émet pas : un navigateur ne suit pas une position en arrière-
 * plan (spec cercles § 1.5), et la page le dit au lieu de proposer un bouton qui mentirait.
 * Référence : la carte des posts d'iOS (`FeedPostsMapView.swift`), réutilisée pour les
 * positions des proches ; le web n'avait AUCUNE carte (tuiles OpenStreetMap, comme
 * Android `TileMapView.kt` — aucun SDK, aucune clé).
 *
 * - **Rien n'est fabriqué hors de la charge servie** : l'épingle est posée sur la position
 *   TRONQUÉE que le serveur a rendue, le cercle de flou a le rayon SERVI, l'anneau de
 *   présence n'existe que si une présence a été servie.
 * - **Le cercle se voit et s'entend** (#17013) : l'épingle prend la couleur et l'icône du
 *   cercle que le SERVEUR a jugé pour moi (`circle`), et le lecteur d'écran le nomme. Sans
 *   cercle servi (serveur antérieur), l'épingle reste neutre : aucun client ne le recalcule.
 * - **Accessible** : la carte est un `application` focalisable (flèches = glisser, + / − =
 *   zoom) ; le RAIL (`unified-map-rail.tsx`, #22652) dit les mêmes personnes, pour qui n'a pas la carte.
 * - **Plein écran** (#22651) : la carte couvre la scène ; le chrome (`top`), les boutons flottants (`side`), le rail
 *   et le bas (`detail` : fiches, liste, ma fiche) se posent PAR-DESSUS elle. Rien ne dit « personne » (#21420). Les épingles d'amis prennent l'opacité de leur couche ; le fond suit `mapStyle`.
 * - **Personne ne cache personne** (#19883) : des épingles qui se recouvrent (toutes au même
 *   centre à la précision « ville ») s'ouvrent en éventail autour du point servi ; le flou
 *   reste centré sur ce point, et chaque épingle garde le cercle de SA personne.
 * - **Chaque épingle dit ce que vit la personne** (#19888, iso iOS #19885) : son écoute, sa batterie, son téléphone
 *   injoignable, « En appel » et l'alerte d'inactivité, lus dans leur cache tels que servis à ce lecteur, et dits
 *   dans le nom de l'épingle. Rien de servi : l'épingle d'avant.
 * - **Appui long sur un Proche ou un Sang ⇒ talkie** (#19888, iso `TalkieLongHoldModifier` iOS #19885) : un toucher
 *   choisit toujours la personne ; tenu au-delà de 350 ms, l'appui ouvre la voix, qui part tant que le doigt (ou
 *   Espace) reste posé, et le relâcher ne choisit personne. Le cercle est celui que le SERVEUR a jugé pour moi ; sous
 *   Proche, sans cercle servi ou sans talkie tenu par l'hôte, l'épingle d'avant. Le serveur rejuge à chaque appui.
 * - **Au-delà de 30 personnes à l'écran, les voisines se regroupent** (#22713, `unified-map-grouping.ts`) : une pastille
 *   comptée par case de 72 px ; la personne choisie reste une épingle ; l'hôte décide de ce que fait le toucher.
 * - **Hors ligne, chaque épingle se date** (#22712, iso `LocationMapPinsLayer.lastKnownStamp` d'iOS) : elle n'est
 *   plus que la dernière position connue, grisée, son âge sous elle (« il y a 12 min »), et son nom le dit. En ligne,
 *   une position qui n'est plus en direct porte aussi son âge (#25271, `ageStamp`).
 * - **Le malaise d'un Sang coiffe son avatar** (#25271, iso `LocationMapPinUnwellMark`) : le cœur d'alerte, seulement
 *   servi, seulement sous un cercle qui l'ouvre, seulement tant qu'il vit ; muet, la plaque le dit en entier.
 * - **Pure** : l'état (vue, positions, noms) est tenu par `shared-locations-map.tsx` ; la vie des personnes, par
 *   les caches de leurs signaux, que la carte observe sans jamais rien demander.
 */

export type SharedLocationPerson = {
  readonly name: string | null;
  readonly initials: string;
  readonly avatar: string | undefined;
  /** L'identifiant (`username`), quand l'annuaire le connaît. */
  readonly handle?: string;
  /** Servie ou absente : jamais déduite d'ici. */
  readonly presence: UserPresenceStatus | undefined;
  /** La date de sa dernière activité, telle que servie (#25271) ; absente quand le serveur la retient (#13928). */
  readonly lastActiveAt?: string;
};

export type SharedLocationsMapViewProps = {
  readonly language: InterfaceLanguage;
  readonly locations: readonly SharedLocation[];
  readonly view: MapView;
  readonly personOf: (userId: string) => SharedLocationPerson;
  readonly formatTime: (iso: string) => string;
  /** `loading` : le premier rattrapage n'a pas répondu (rien ne dit « personne ») ; `failed` : il a échoué (le chrome le dit). */
  readonly status: 'loading' | 'failed' | 'ready';
  readonly onZoom: (delta: 1 | -1) => void;
  readonly onPan: (dx: number, dy: number) => void;
  /** La personne choisie (la fiche qui a ouvert la carte, ou l'épingle touchée) ; absente, aucune. */
  readonly selectedUserId?: string | null;
  /** Sans lui, l'épingle est une image nommée ; avec lui, un bouton qui choisit la personne. */
  readonly onSelect?: (userId: string) => void;
  /** Ce qui se dit de la personne choisie, posé SOUS la carte et non par-dessus : la carte reste manipulable. */
  readonly detail?: ReactNode;
  /** Le cache des signaux de vie (batterie, téléphone, appel, inactivité) ; celui de l'app par défaut. */
  readonly client?: QueryClient;
  /** Le talkie que tient l'hôte (#19888) ; absent, l'appui long ne fait rien. */
  readonly talkie?: SharedLocationsMapTalkie | undefined;
  /** Ce qui se peint SOUS les personnes (#21566) : la densité et les épingles des publications. */
  readonly layers?: ReactNode;
  /** Ce qui se pose PAR-DESSUS les personnes (#21568) : ma position. */
  readonly overlays?: ReactNode;
  /** Un toucher BREF de la carte, sans glisser, hors épingle : le pixel touché, depuis le coin haut-gauche (#21598). */
  readonly onTap?: (at: { readonly x: number; readonly y: number }) => void;
  /** L'opacité des épingles d'amis : atténuées côté publications (#22640), jamais à zéro ; ma position ne l'est jamais. */
  readonly peopleOpacity?: number;
  /** Le fond de carte (#22651) : le plan, ou l'imagerie satellite. */
  readonly mapStyle?: MapStyle;
  /** Le chrome posé PAR-DESSUS la carte, en haut (#22651) : retour, capsule, puces, bannières. */
  readonly top?: ReactNode;
  /** Les boutons flottants, posés à droite au-dessus du zoom (#22651). */
  readonly side?: ReactNode;
  /** Le rail des personnes, au bord de tête (#22652). */
  readonly rail?: ReactNode;
  /** Hors ligne (#22712) : chaque épingle n'est plus que la dernière position connue, grisée et datée. */
  readonly offline?: boolean;
  /** L'horloge des âges ; l'instant du rendu par défaut. */
  readonly now?: number;
  /** Au-delà de 30 épingles à l'écran, toucher la pastille d'un groupe (#22713) ; absent, la carte ne regroupe pas. */
  readonly onGroup?: (ids: readonly string[]) => void;
  /** Les touches que l'hôte écoute sur la carte, annoncées au lecteur d'écran (`aria-keyshortcuts`, #22715). */
  readonly keyShortcuts?: string;
};

/** Au-delà de ce déplacement, le geste est un glisser, jamais un toucher. */
const TAP_SLOP_PX = 8;

/** Ce qu'une épingle demande au talkie de l'hôte : parler à quelqu'un, se taire. `schedule` : le minuteur du seuil. */
export type SharedLocationsMapTalkie = {
  readonly press: (userId: string, mode: TalkiePressMode) => void;
  readonly release: () => void;
  /** Le talkie a été refusé à cette personne (`TALKIE_NOT_ALLOWED`) : son épingle ne le propose plus. */
  readonly offers?: (userId: string) => boolean;
  readonly schedule?: HoldSchedule;
};

/** Les libellés SANS paramètre : `translateCircles` exige les siens, et une union de clés ne les lui donne pas. */
type PlainKey = 'positions.map.a11y' | 'positions.zoomIn' | 'positions.zoomOut' | 'positions.attribution';
const PIN_SIZE = 56;
const PIN_AVATAR = 48;
/** Sous ce diamètre le cercle ne se voit pas : l'épingle suffit (position exacte). */
const MIN_VISIBLE_BLUR = 16;
const KEY_PAN_PIXELS = 80;
/** Deux épingles plus proches que leur diamètre se recouvrent : elles s'écartent d'au moins cela. */
const FAN_DISTANCE = PIN_SIZE + 4;
/** Un bouton posé sur la carte (épingle, zoom) garde son toucher : la carte capture le pointeur pour glisser, et un
 * pointeur capturé enverrait le clic à la carte, jamais au bouton. Glisser part donc du fond de carte. */
const keepsItsTouch = (event: { stopPropagation(): void }): void => event.stopPropagation();

const FADES: CSSProperties & Record<'--map-fade-in' | '--map-fade-out', string> = { '--map-fade-in': `${CHROME_FADE_IN_MS}ms`, '--map-fade-out': `${CHROME_FADE_OUT_MS}ms` };

function markMoving(section: HTMLElement | null, moving: boolean): void {
  if (section === null || section.hasAttribute('data-map-moving') === moving) return;
  section.toggleAttribute('data-map-moving', moving);
  section.querySelectorAll('[data-map-fades]').forEach((part) => part.toggleAttribute('inert', moving));
}

export function rowText({ language, location, person, formatTime }: { readonly language: InterfaceLanguage; readonly location: SharedLocation; readonly person: SharedLocationPerson; readonly formatTime: (iso: string) => string }): string {
  const name = person.name ?? translateCircles(language, 'positions.someone');
  const params = { name: location.circle === undefined ? name : `${name} · ${relationLevelLabel(language, location.circle)}`, time: formatTime(location.expiresAt) };
  const byPrecision = {
    exact: () => translateCircles(language, 'positions.row.exact', params),
    neighborhood: () => translateCircles(language, 'positions.row.neighborhood', params),
    city: () => translateCircles(language, 'positions.row.city', params),
  } as const satisfies Record<SharedLocation['precision'], () => string>;
  return byPrecision[location.precision]();
}

const isOnMap = (at: ScreenPoint, view: MapView): boolean => at.x >= 0 && at.y >= 0 && at.x <= view.width && at.y <= view.height;

const LIFE_GLYPH = 12;

/** « En appel » et l'inactivité, posés en haut à gauche de l'épingle, hors de la découpe ronde de l'avatar ; muets, l'épingle les dit. */
function PinLifeMarks({ call, inactivity }: { readonly call: boolean; readonly inactivity: boolean }) {
  if (!call && !inactivity) return null;
  return (
    <span aria-hidden="true" className="pointer-events-none absolute left-0 top-0 flex gap-0.5" style={{ zIndex: 2 }}>
      {inactivity ? (
        <span data-pin-life="inactivity" className="grid place-items-center rounded-full p-0.5" style={{ backgroundColor: 'var(--color-surface)', color: 'var(--color-error)' }}>
          <InactivityGlyph responded={false} size={LIFE_GLYPH} />
        </span>
      ) : null}
      {call ? (
        <span data-pin-life="call" className="grid place-items-center rounded-full p-0.5" style={{ backgroundColor: 'var(--color-surface)', color: 'var(--color-ok)' }}>
          <PhoneCallGlyph active size={LIFE_GLYPH} />
        </span>
      ) : null}
    </span>
  );
}

const UNWELL_GLYPH = 10;

/** Le cœur d'alerte au-dessus de l'avatar d'une personne qui ne se sent pas bien (#25271) ; muet, la plaque le dit. */
function PinUnwellMark({ userId, circle, now, client }: { readonly userId: string; readonly circle: SharedLocation['circle']; readonly now: number; readonly client: QueryClient }) {
  const unwell = useUnwellState(userId, now, client);
  if (unwell === null || !circleOpens(circle, 'health.unwell')) return null;
  return (
    <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2" style={{ zIndex: 2 }}>
      <span data-pin-unwell="" className="grid place-items-center rounded-full p-0.5" style={{ backgroundColor: 'var(--color-warn)', color: 'var(--color-on-status)' }}>
        <GlyphSvg glyph={UNIFIED_MAP_GLYPHS.heartFill} size={UNWELL_GLYPH} />
      </span>
    </span>
  );
}

const HOLD_KEY = ' ';

/** L'appui long de l'épingle : un minuteur par épingle, fermé quand elle s'en va. */
function usePinHold(talkie: SharedLocationsMapTalkie | undefined, userId: string, mode: TalkiePressMode): { readonly hold: LongHold; readonly holding: boolean } {
  const [holding, setHolding] = useState(false);
  const latest = useRef({ talkie, userId, mode });
  latest.current = { talkie, userId, mode };
  const schedule = talkie?.schedule;
  const hold = useMemo(
    () =>
      createLongHold({
        onHold: () => {
          setHolding(true);
          latest.current.talkie?.press(latest.current.userId, latest.current.mode);
        },
        onRelease: () => {
          setHolding(false);
          latest.current.talkie?.release();
        },
        ...(schedule === undefined ? {} : { schedule }),
      }),
    [schedule],
  );
  useEffect(() => () => hold.cancel(), [hold]);
  return { hold, holding };
}

/** Les gestes du talkie, posés sur le conteneur de l'épingle : le bouton garde son toucher, que l'appui long avale. */
const holdHandlers = (hold: LongHold) => ({
  onPointerUp: () => void hold.up(),
  onPointerCancel: () => hold.cancel(),
  onPointerLeave: () => hold.cancel(),
  onBlur: () => hold.cancel(),
  onKeyDown: (event: { readonly key: string; readonly repeat: boolean }) => {
    if (event.key === HOLD_KEY && !event.repeat) hold.down();
  },
  onKeyUp: (event: { readonly key: string }) => {
    if (event.key === HOLD_KEY) void hold.up();
  },
  onClickCapture: (event: { stopPropagation(): void; preventDefault(): void }) => {
    if (!hold.swallowsTap()) return;
    event.stopPropagation();
    event.preventDefault();
  },
  onContextMenu: (event: { preventDefault(): void }) => event.preventDefault(),
});

function Pin({
  location,
  text,
  person,
  view,
  pinAt,
  selected,
  onSelect,
  language,
  client,
  talkie,
  opacity,
  offline,
  now,
}: {
  readonly language: InterfaceLanguage;
  readonly client: QueryClient;
  readonly talkie: SharedLocationsMapTalkie | undefined;
  readonly opacity: number;
  /** Hors ligne, la position servie n'est plus que la dernière connue (#22712). */
  readonly offline: boolean;
  readonly now: number;
  readonly location: SharedLocation;
  readonly text: string;
  readonly person: SharedLocationPerson;
  readonly view: MapView;
  /** Là où l'épingle se pose : le point servi, ou sa place dans l'éventail. */
  readonly pinAt: ScreenPoint;
  readonly selected: boolean;
  readonly onSelect: ((userId: string) => void) | undefined;
}) {
  const life = usePinLife(location.userId, language, client);
  const mode: TalkiePressMode = usePhoneUnreachableLasting(location.userId, client) ? 'voice-message' : 'talkie';
  const talks = talkie !== undefined && onSelect !== undefined && talkieOfferedAt(location.circle) && (talkie.offers?.(location.userId) ?? true);
  const { hold, holding } = usePinHold(talks ? talkie : undefined, location.userId, mode);
  const at = screenPoint(location, view);
  if (!isOnMap(at, view)) return null;
  const blur = Math.round(metersToPixels(location.radiusMeters, location.latitude, view.zoom) * 2);
  const stamp = ageStamp({ offline, updatedAt: location.updatedAt, now });
  const stampText = stamp === null ? null : whereStampText(language, stamp, now);
  /* Hors ligne, la position n'est plus que la dernière connue : son heure d'arrivée ne se dit plus. */
  const arriving = offline ? null : shownArrival({ arrival: location.arrival, updatedAt: location.updatedAt, now });
  const arrival = arriving === null ? null : arrivalWords(language, arriving);
  /* L'heure d'arrivée prime sur l'âge d'une position posée ; hors ligne, l'âge seul. En ligne, la plaque de la
     personne choisie dit déjà cet âge : l'épingle ne le répète pas à l'œil, son nom le dit toujours. */
  const age = selected && !offline ? null : stampText;
  const caption = (offline ? stampText : (arrival?.caption ?? age)) ?? null;
  const label = spokenPin({ label: pinLifeLabel(arrival === null ? text : `${text} · ${arrival.text}`, life), lastKnown: offline ? translateCircles(language, 'map.pin.lastKnown') : null, stamp: stampText });
  return (
    <>
      {blur >= MIN_VISIBLE_BLUR ? (
        <span
          aria-hidden="true"
          data-blur-diameter={blur}
          className="pointer-events-none absolute rounded-full"
          style={{
            left: at.x - blur / 2,
            top: at.y - blur / 2,
            width: blur,
            height: blur,
            backgroundColor: 'var(--color-brand-softer)',
            border: '1px solid var(--color-brand)',
            opacity: (selected ? 0.9 : 0.7) * opacity,
          }}
        />
      ) : null}
      <span
        data-shared-location-pin={location.userId}
        data-pin-opacity={String(opacity)}
        data-talkie-holding={holding ? '' : undefined}
        onPointerDown={(event) => {
          keepsItsTouch(event);
          if (talks) hold.down();
        }}
        {...(talks ? holdHandlers(hold) : {})}
        className="absolute grid place-items-center transition-transform motion-reduce:transition-none"
        style={{
          left: pinAt.x - PIN_SIZE / 2,
          top: pinAt.y - PIN_SIZE / 2,
          width: PIN_SIZE,
          height: PIN_SIZE,
          zIndex: selected || holding ? 1 : 0,
          opacity,
          transform: holding ? 'scale(1.12)' : undefined,
          touchAction: talks ? 'none' : undefined,
          WebkitTouchCallout: talks ? 'none' : undefined,
        }}
      >
        <PinLifeMarks call={life.call !== undefined} inactivity={life.inactivity !== undefined} />
        <PinUnwellMark userId={location.userId} circle={location.circle} now={now} client={client} />
        <MeeshyMapPin
          label={label}
          isStale={offline}
          {...(caption === null ? {} : { caption })}
          {...(talks
            ? { hint: translateCircles(language, mode === 'voice-message' ? 'talkie.send.leaveVoice.a11y' : 'talkie.send.hold.a11y', { name: person.name ?? translateCircles(language, 'positions.someone') }) }
            : {})}
          isSelected={selected}
          precision="exact"
          {...(location.circle === undefined
            ? {}
            : {
                tint: relationLevelTint(location.circle),
                badge: (
                  <span data-shared-location-circle={location.circle} aria-hidden="true">
                    {relationLevelIcon(location.circle)}
                  </span>
                ),
              })}
          {...(onSelect === undefined ? {} : { onPress: () => onSelect(location.userId) })}
        >
          <MeeshyAvatarMorph id={location.userId} size={PIN_AVATAR}>
            <Avatar
              initials={person.initials}
              color="var(--color-brand)"
              size={PIN_AVATAR}
              {...(person.presence === undefined ? {} : { presence: person.presence })}
              {...(life.listening === undefined ? {} : { listening: life.listening })}
              {...(life.battery === undefined ? {} : { battery: life.battery })}
              {...(life.unreachable === undefined ? {} : { unreachable: life.unreachable })}
              {...(person.avatar === undefined ? {} : { src: person.avatar })}
              {...(person.name === null ? {} : { name: person.name })}
              redundant
            />
          </MeeshyAvatarMorph>
        </MeeshyMapPin>
      </span>
    </>
  );
}

/**
 * La pastille d'un groupe (#22713, iso `LocationMapGroupPin` d'iOS) : la grappe du kit et son nombre, sans visage
 * (comme iOS), posée au centre du groupe ; un bouton nommé « N personnes ici », que le clavier atteint.
 */
function PinGroupMark({ language, group, opacity, onPress }: { readonly language: InterfaceLanguage; readonly group: PinGroup; readonly opacity: number; readonly onPress: () => void }) {
  return (
    <span
      data-shared-location-group={group.ids.join(',')}
      onPointerDown={keepsItsTouch}
      className="absolute"
      style={{ left: group.center.x, top: group.center.y, transform: 'translate(-50%, -50%)', opacity, zIndex: 1 }}
    >
      <MeeshyPinCluster
        label={translateCircles(language, 'map.group.label', { count: String(group.ids.length) })}
        hint={translateCircles(language, 'map.group.hint')}
        count={group.ids.length}
        tint="var(--color-brand)"
        onPress={onPress}
      />
    </span>
  );
}

export function SharedLocationsMapView({
  language,
  locations,
  view,
  personOf,
  formatTime,
  status,
  onZoom,
  onPan,
  selectedUserId = null,
  onSelect,
  detail = null,
  client = appQueryClient,
  talkie,
  layers = null,
  overlays = null,
  onTap,
  peopleOpacity = 1,
  mapStyle = 'standard',
  top = null,
  side = null,
  rail = null,
  offline = false,
  now = Date.now(),
  onGroup,
  keyShortcuts,
}: SharedLocationsMapViewProps) {
  const t = (key: PlainKey): string => translateCircles(language, key);
  const drag = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const tap = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const section = useRef<HTMLElement>(null);
  useEffect(() => () => markMoving(section.current, false), []);
  const rows = locations.map((location) => ({ location, person: personOf(location.userId) })).map((row) => ({ ...row, text: rowText({ language, ...row, formatTime }) }));
  const onScreen = rows.map(({ location }) => ({ id: location.userId, ...screenPoint(location, view) })).filter((pin) => isOnMap(pin, view));
  const grouping = onGroup === undefined ? { singles: onScreen.map((pin) => pin.id), groups: [] } : groupPins(onScreen, new Set(selectedUserId === null ? [] : [selectedUserId]));
  const grouped = new Set(grouping.groups.flatMap((group) => group.ids));
  const placed = spreadPins(
    onScreen.filter((pin) => !grouped.has(pin.id)),
    FAN_DISTANCE,
  );
  const onKeyDown = (event: { readonly key: string; preventDefault(): void }): void => {
    const moves: Readonly<Record<string, readonly [number, number]>> = {
      ArrowLeft: [-KEY_PAN_PIXELS, 0],
      ArrowRight: [KEY_PAN_PIXELS, 0],
      ArrowUp: [0, -KEY_PAN_PIXELS],
      ArrowDown: [0, KEY_PAN_PIXELS],
    };
    const move = moves[event.key];
    if (move !== undefined) {
      event.preventDefault();
      onPan(move[0], move[1]);
      return;
    }
    if (event.key === '+' || event.key === '=') onZoom(1);
    if (event.key === '-') onZoom(-1);
  };
  const zoomButton = (delta: 1 | -1, label: PlainKey, glyph: GlyphShape) => (
    <MeeshyGlassButton size={MAP_DENSITY.chromeButton} tone="theme" label={t(label)} onPress={() => onZoom(delta)} glyph={<GlyphSvg glyph={glyph} size={MAP_DENSITY.chromeGlyph} />} />
  );
  return (
    <section
      ref={section}
      className="relative isolate w-full overflow-hidden"
      data-shared-locations=""
      data-map-style={mapStyle}
      data-map-center={`${view.center.latitude.toFixed(5)},${view.center.longitude.toFixed(5)}`}
      style={{ height: view.height, ...FADES }}
    >
      <div
        role="application"
        tabIndex={0}
        aria-label={t('positions.map.a11y')}
        aria-keyshortcuts={keyShortcuts}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          drag.current = { x: event.clientX, y: event.clientY };
          tap.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => {
          const from = drag.current;
          if (from === null) return;
          drag.current = { x: event.clientX, y: event.clientY };
          const start = tap.current;
          if (start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_SLOP_PX) tap.current = null;
          if (tap.current === null) markMoving(section.current, true);
          onPan(from.x - event.clientX, from.y - event.clientY);
        }}
        onPointerUp={(event) => {
          const start = tap.current;
          drag.current = null;
          tap.current = null;
          markMoving(section.current, false);
          if (start === null || onTap === undefined || Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_SLOP_PX) return;
          const box = event.currentTarget.getBoundingClientRect();
          onTap({ x: event.clientX - box.left, y: event.clientY - box.top });
        }}
        onPointerCancel={() => {
          drag.current = null;
          tap.current = null;
          markMoving(section.current, false);
        }}
        className="absolute inset-0 overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2"
        style={{ backgroundColor: 'var(--color-bg-sunken)', touchAction: 'none' }}
      >
        {tilesCovering(view).map((tile) => (
          <img
            key={`${tile.z}/${tile.x}/${tile.y}/${tile.left}/${tile.top}`}
            src={tileUrlOf(mapStyle, tile)}
            alt=""
            width={TILE_SIZE}
            height={TILE_SIZE}
            draggable={false}
            referrerPolicy="origin"
            className="pointer-events-none absolute max-w-none select-none"
            style={{ left: tile.left, top: tile.top }}
          />
        ))}
        {layers}
        {grouping.groups.map((group) => (
          <PinGroupMark key={group.ids.join(',')} language={language} group={group} opacity={peopleOpacity} onPress={() => onGroup?.(group.ids)} />
        ))}
        {rows.filter(({ location }) => !grouped.has(location.userId)).map(({ location, person, text }) => (
          <Pin key={location.userId} location={location} text={text} person={person} view={view} pinAt={placed.get(location.userId) ?? screenPoint(location, view)} selected={selectedUserId === location.userId} onSelect={onSelect} language={language} client={client} talkie={talkie} opacity={peopleOpacity} offline={offline} now={now} />
        ))}
        {overlays}
        <small className="absolute bottom-0 end-0 px-2 py-1 text-caption" style={{ backgroundColor: 'var(--color-panel)', color: 'var(--color-ink-muted)' }}>
          {mapStyle === 'satellite' ? ESRI_ATTRIBUTION : t('positions.attribution')}
        </small>
      </div>
      {top}
      {rail === null ? null : (
        <div data-map-fades="" className="pointer-events-none absolute inset-0 z-10">
          {rail}
        </div>
      )}
      <div data-map-fades="" className="absolute end-2 top-1/2 z-10 grid -translate-y-1/2 gap-2" onPointerDown={keepsItsTouch}>
        {side}
        <MeeshyGlassGroup className="grid gap-2">
          {zoomButton(1, 'positions.zoomIn', CALL_VIEW_GLYPHS.plus)}
          {zoomButton(-1, 'positions.zoomOut', CALL_VIEW_GLYPHS.minus)}
        </MeeshyGlassGroup>
      </div>
      <div data-shared-locations-bottom="" className="pointer-events-none absolute inset-x-0 bottom-0 z-20 grid max-h-[60%] gap-2 overflow-y-auto px-3 pb-safe">
        {detail === null ? null : <div className="pointer-events-auto grid gap-2">{detail}</div>}
        {rows.length === 0 && status === 'loading' ? <div aria-busy="true" className="h-0" /> : null}
      </div>
    </section>
  );
}
