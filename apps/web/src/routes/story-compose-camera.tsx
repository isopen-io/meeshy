import { lazy, Suspense, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { CALL_SCREEN_GLYPHS } from '@/components/glyphs-call-screen';
import { CALLS_GLYPHS } from '@/components/glyphs-calls';
import { COMPOSER_GLYPHS } from '@/components/glyphs-composer';
import { GLYPHS } from '@/components/glyphs';
import { MeeshyGlassButton, MeeshyGlassButtonFace } from '@/components/kit/meeshy-glass-button';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { cameraMirrored } from '@/lib/media/camera-mirror';
import type { PublicationKind } from '@/lib/stories/publication-kind';
import {
  cameraHintSeen,
  cameraHintShown,
  captureLock,
  filmClock,
  flashFloorColor,
  flashSliderShown,
  markCameraHintSeen,
  zoomAfterDrag,
  type CameraZoomRange,
  type LayoutDirection,
} from '@/lib/stories/studio-capture-gestures';
import { createBrowserCameraEngine, type CameraEngine, type CameraOpenResult } from '@/lib/stories/studio-camera-engine';
import { dropLastTake, segmentBadge, segmentCount, segmentCountLabel, takeToPlace } from '@/lib/stories/studio-capture-segments';
import { cameraFlashPlan, quickCaptureArmedHold, quickCaptureArmedTap, quickCaptureRelease, type CameraFacing } from '@/lib/stories/studio-quick-capture';
import { browserCaptureClock, useCaptureLimitWatch, useElapsedWhile, type CaptureClock } from '@/lib/view/capture-countdown';
import { INFORM_FADE, LAYER_MOTION_MS, layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import { appSettingsOpener } from '@/lib/view/settings-recovery';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';
import { StudioCameraFlash } from '@/routes/story-compose-camera-flash';
import type { StudioCameraFramesDeps, StudioCameraFramesHandle } from '@/routes/story-compose-camera-frames';
import { playStudioRebound } from '@/routes/studio-rebound';

function viewerStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** La famille « Cadres » (#10190) : chargée au premier toucher, jamais avec la caméra. */
const SHUTTER_CORE = { transition: 'scale var(--motion-morph-duration) var(--motion-morph), opacity var(--motion-morph-duration) var(--motion-morph)' } as const;

/** Le cadenas suit le doigt sur le ressort du kit, réduit par le même jeton. */
const LOCK_TRANSITION = 'transform var(--motion-morph-duration) var(--motion-morph)';

const StudioCameraFrames = lazy(() => import('@/routes/story-compose-camera-frames'));

/**
 * `arm` : ouverte par un toucher (#8711) — le viseur s'ouvre ARMÉ, rien n'est
 * pris ; un second toucher n'importe où sur lui prend la photo.
 * `hold` : ouverte par un appui long, elle filme tant qu'il dure (`holding`).
 * `manual` : le déclencheur seul décide. `film` : ouverte par la voie du clavier
 * pour filmer — le déclencheur démarre puis arrête (un clavier ne tient pas).
 */
export type StudioCameraIntent = 'hold' | 'arm' | 'manual' | 'film';

/** Au-delà, un appui sur le déclencheur FILME (miroir du geste de la scène). */
const HOLD_MS = 350;

/** `locked` : l'appui long a glissé jusqu'au cadenas — le doigt peut se
 * lever, le film continue jusqu'au stop (#8672). */
type Recording = 'hold' | 'locked' | 'toggle' | null;
type ScreenFlash = 'off' | 'full' | 'ring';

/** Le glisser du doigt qui a ouvert la caméra par un appui long sur la SCÈNE :
 * il vit sous la caméra (capturé par la scène), l'hôte le relaie ici. */
export type StudioHoldDrag = { current: ((dx: number, dy: number) => void) | null };

const NO_ZOOM: CameraZoomRange = { mode: 'preview', min: 1, max: 1, step: 0 };

/** L'assemblage RÉEL des segments, chargé au premier « Poser » de plusieurs prises. */
const assembleInBrowser = (files: readonly File[]): Promise<File | null> =>
  import('@/lib/stories/studio-camera-assemble').then((m) => m.assembleTakes(files));

/** La fenêtre du flux : en retrait du bord, aux coins arrondis — le liseré
 * se pose dans ce retrait. Sol blanc en anneau : plus en retrait encore. */
const WINDOW_INSET = 10;
const WINDOW_RADIUS = 24;
const RING_INSET = { y: 14, x: 10 } as const;
const RING_RADIUS = 28;
/** Le liseré : son épaisseur, et l'écart noir qui le sépare du flux. */
const EDGE_WIDTH = 3;
const EDGE_GAP = 3;
const EDGE_OUT = EDGE_WIDTH + EDGE_GAP;

type Box = { readonly top: string; readonly bottom: string; readonly left: string; readonly right: string; readonly borderRadius: number };

function windowBox(floor: ScreenFlash): Box {
  if (floor === 'ring') return { top: `${RING_INSET.y}%`, bottom: `${RING_INSET.y}%`, left: `${RING_INSET.x}%`, right: `${RING_INSET.x}%`, borderRadius: RING_RADIUS };
  const inset = `${WINDOW_INSET}px`;
  return { top: inset, bottom: inset, left: inset, right: inset, borderRadius: WINDOW_RADIUS };
}

function edgeBox(floor: ScreenFlash): Box {
  if (floor === 'ring') {
    const y = `calc(${RING_INSET.y}% - ${EDGE_OUT}px)`;
    const x = `calc(${RING_INSET.x}% - ${EDGE_OUT}px)`;
    return { top: y, bottom: y, left: x, right: x, borderRadius: RING_RADIUS + EDGE_OUT };
  }
  const inset = `${WINDOW_INSET - EDGE_OUT}px`;
  return { top: inset, bottom: inset, left: inset, right: inset, borderRadius: WINDOW_RADIUS + EDGE_OUT };
}

function directionOf(element: Element | null): LayoutDirection {
  if (element === null || typeof getComputedStyle !== 'function') return 'ltr';
  return getComputedStyle(element).direction === 'rtl' ? 'rtl' : 'ltr';
}

/**
 * **LA CAMÉRA DU COMPOSER** (#8654, jumelle web du viseur iOS, #8653) — un
 * plein écran ouvert par la capture rapide d'une scène vide :
 *
 *  - le (X) est TOUJOURS là, en haut à gauche, au-dessus de tout (même du sol
 *    blanc du flash) : il quitte à tout moment, film en cours compris, sans
 *    rien poser ni rien retirer du brouillon ;
 *  - le déclencheur : toucher = photo (un réel : démarrer / arrêter), le
 *    tenir = filmer tant qu'il est tenu ;
 *  - le FLASH fait vraiment de la lumière (`cameraFlashPlan`) : la torche à
 *    l'arrière quand le matériel l'expose, sinon — et toujours à l'avant — le
 *    sol de l'écran devient BLANC brillant (plein écran pour une photo, un
 *    anneau autour du viseur pendant un film), luminosité au maximum quand la
 *    coque la sert, restituée ensuite.
 *  - LE VERROU ET LE ZOOM (#8672) : pendant l'appui long qui filme, un
 *    cadenas paraît du côté de début du déclencheur ; glisser jusqu'à lui
 *    VERROUILLE (le doigt se lève, le déclencheur devient stop). Glisser vers
 *    le haut zoome, vers le bas dézoome — maintenu, verrouillé, ou sur le
 *    viseur pendant un film mains libres ;
 *  - LE CURSEUR DU FLASH : flash activé et sol blanc, un curseur de verre
 *    s'allonge collé au bouton et règle l'intensité du blanc.
 *  - LES CADRES (#10190) : « Cadres », du côté de début du déclencheur,
 *    ouvre la bande des cadres de capture (`story-compose-camera-frames`) ;
 *    un cadre choisi, l'aperçu, la photo et la vidéo passent par son peintre.
 *  - LES SEGMENTS (#10312, jumelle de #10310) : chaque film arrêté
 *    s'ACCUMULE — la puce dit « 3 », le lecteur d'écran « 3 segments » ;
 *    « Poser dans la scène » les assemble en un fichier, « Retirer le dernier
 *    segment » le jette. Segments en attente, le déclencheur ne photographie
 *    plus : il filme le suivant.
 *
 * Ce qu'elle rend est POSÉ dans la scène par l'hôte (`onTake`) : la caméra
 * est une ENTRÉE, pas un mode.
 */
export function StudioCamera({
  lang,
  kind,
  intent,
  holding,
  flash,
  onFlash,
  intensity = 1,
  onIntensity = () => undefined,
  holdDrag,
  engine: injected,
  preopened,
  frames,
  assemble = assembleInBrowser,
  maxFilmMs,
  clock = browserCaptureClock,
  onTake,
  onClose,
  leaving = false,
}: {
  readonly lang: InterfaceLanguage;
  readonly kind: PublicationKind;
  readonly intent: StudioCameraIntent;
  /** Le doigt qui a ouvert la caméra par un appui long est-il encore posé ? */
  readonly holding: boolean;
  readonly flash: boolean;
  readonly onFlash: (next: boolean) => void;
  /** L'intensité du blanc du sol, de `FLASH_INTENSITY_MIN` à 1. */
  readonly intensity?: number;
  readonly onIntensity?: (next: number) => void;
  /** Le relais du glisser de la scène — la caméra y branche sa loi. */
  readonly holdDrag?: StudioHoldDrag;
  /** Injectable pour les témoins ; la production prend le moteur navigateur. */
  readonly engine?: CameraEngine;
  /** LE FLUX DÉJÀ DEMANDÉ PAR L'HÔTE à l'ouverture (#10307) — pendant que
   * l'écran de la caméra se charge, la caméra du téléphone s'allume déjà.
   * Pris UNE fois (`null` ensuite) : la caméra le reprend au lieu d'en
   * redemander un, et le possède dès lors. */
  readonly preopened?: () => Promise<CameraOpenResult> | null;
  /** Injectable pour les témoins : l'atelier, la toile et le développement des cadres. */
  readonly frames?: StudioCameraFramesDeps;
  /** Injectable pour les témoins : l'assemblage de plusieurs segments en un film. */
  readonly assemble?: (files: readonly File[]) => Promise<File | null>;
  /** Le plafond d'un film capturé pour le fil (#21184), segments cumulés ; absent, le film n'a pas de durée maximale. */
  readonly maxFilmMs?: number | undefined;
  /** Injectable pour les témoins ; la production prend l'horloge du navigateur. */
  readonly clock?: CaptureClock;
  readonly onTake: (file: File) => void;
  readonly onClose: () => void;
  /** Quittée, la couche tient le temps de son fondu de sortie (`useLayerPresence`). */
  readonly leaving?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const restoreRef = useRef<(() => void) | null>(null);
  const busyRef = useRef(false);
  const autoRef = useRef(false);
  const closedRef = useRef(false);
  const startedRef = useRef(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [facing, setFacing] = useState<CameraFacing>('environment');
  const facingRef = useRef<CameraFacing>('environment');
  /** Chaque ouverture a son numéro : un flux arrivé après une autre ouverture
   * (ou après la sortie) est relâché, jamais attaché. */
  const generationRef = useRef(0);
  /** L'ancien flux pendant une bascule (#10308) : sa vidéo est arrêtée, son
   * micro passe au nouveau — la sortie le relâche s'il n'a pas été repris. */
  const handoffRef = useRef<MediaStream | null>(null);
  const [switching, setSwitching] = useState(false);
  const [shutterFlashes, setShutterFlashes] = useState(0);
  const [status, setStatus] = useState<'opening' | 'live' | 'unavailable'>('opening');
  const [attempt, setAttempt] = useState(0);
  const openAppSettings = appSettingsOpener();
  const [torch, setTorch] = useState(false);
  const [recording, setRecording] = useState<Recording>(null);
  const [screenFlash, setScreenFlash] = useState<ScreenFlash>('off');
  const [previewingFloor, setPreviewingFloor] = useState(false);
  const [lockProgress, setLockProgress] = useState(0);
  const [zoom, setZoomState] = useState(1);
  const zoomRef = useRef(1);
  const zoomRangeRef = useRef<CameraZoomRange>(NO_ZOOM);
  /** Le zoom au début du glisser en cours — le geste est RELATIF à lui. */
  const dragFromRef = useRef(1);
  const pressRef = useRef<{ readonly x: number; readonly y: number; readonly already: boolean } | null>(null);
  const viewDragRef = useRef<{ readonly y: number } | null>(null);
  /** L'appui posé sur le viseur armé (#8849) — son origine, son minuteur, et
   * s'il a tenu jusqu'à filmer. */
  const viewPressRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const viewHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heldRef = useRef(false);
  const recordingRef = useRef<Recording>(null);
  recordingRef.current = recording;
  const holdingRef = useRef(holding);
  holdingRef.current = holding;
  const [engine] = useState(() => injected ?? createBrowserCameraEngine());
  const [framesOpen, setFramesOpen] = useState(false);
  const framesHeld = useLayerPresence(framesOpen ? true : null, LAYER_MOTION_MS * 2);
  const [frameId, setFrameId] = useState<string | null>(null);
  const [windowHost, setWindowHost] = useState<HTMLDivElement | null>(null);
  const framed = useRef<StudioCameraFramesHandle | null>(null);
  const filmRef = useRef<(() => void) | null>(null);
  const [takes, setTakes] = useState<readonly File[]>([]);
  const takesRef = useRef<readonly File[]>(takes);
  takesRef.current = takes;
  const [takeMs, setTakeMs] = useState<readonly number[]>([]);
  const segmentStartRef = useRef(0);
  const [placing, setPlacing] = useState(false);
  const [hintSeen, setHintSeen] = useState(() => cameraHintSeen(viewerStorage()));
  const placingRef = useRef(false);
  const digitalZoom = () => (zoomRangeRef.current.mode === 'hardware' ? 1 : zoomRef.current);
  const photoFirst = kind !== 'REEL' && intent !== 'film' && takes.length === 0;

  const releaseStream = () => {
    const stream = streamRef.current;
    const handoff = handoffRef.current;
    streamRef.current = null;
    handoffRef.current = null;
    if (stream !== null) engine.release(stream);
    if (handoff !== null) engine.release(handoff);
    filmRef.current?.();
    filmRef.current = null;
    restoreRef.current?.();
    restoreRef.current = null;
  };

  /** Attache le flux d'une ouverture à l'aperçu — à moins qu'une autre
   * ouverture, ou la sortie, ne l'ait périmé entre-temps. */
  const attach = async (result: CameraOpenResult, generation: number) => {
    const current = generation === generationRef.current && !closedRef.current;
    if (!current) {
      if (result.ok) engine.release(result.stream);
      return;
    }
    handoffRef.current = null;
    setSwitching(false);
    if (!result.ok) {
      setStatus('unavailable');
      return;
    }
    streamRef.current = result.stream;
    setTorch(result.torch);
    zoomRangeRef.current = result.zoom;
    zoomRef.current = result.zoom.min;
    setZoomState(result.zoom.min);
    const video = videoRef.current;
    if (video !== null) {
      video.srcObject = result.stream;
      void video.play?.()?.catch(() => undefined);
      await engine.live(video);
    }
    if (generation === generationRef.current && !closedRef.current) setStatus('live');
  };

  useEffect(() => {
    generationRef.current += 1;
    const generation = generationRef.current;
    setStatus('opening');
    const pending = (attempt === 0 ? preopened?.() : null) ?? engine.open(facingRef.current);
    void pending.then((result) => attach(result, generation));
    return () => {
      generationRef.current += 1;
      releaseStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, attempt]);

  /* LA BASCULE AVANT ↔ ARRIÈRE (#10308) — l'image de l'ancienne optique ne
     reste pas figée à l'écran : l'aperçu se vide le temps de la bascule.
     L'ancien flux est REMIS au moteur, qui arrête sa vidéo avant de demander
     l'autre optique et garde son micro (`acquireCamera`). Encore en train de
     s'ouvrir, la caméra rouvre simplement de l'autre côté. */
  const flip = () => {
    if (recordingRef.current !== null || handoffRef.current !== null) return;
    const next: CameraFacing = facingRef.current === 'user' ? 'environment' : 'user';
    facingRef.current = next;
    setFacing(next);
    autoRef.current = true;
    generationRef.current += 1;
    const generation = generationRef.current;
    const previous = streamRef.current;
    streamRef.current = null;
    handoffRef.current = previous;
    const video = videoRef.current;
    if (video !== null) video.srcObject = null;
    setStatus('opening');
    setSwitching(previous !== null);
    const pending = previous === null ? engine.open(next) : engine.open(next, previous);
    void pending.then((result) => {
      if (!result.ok && previous !== null && handoffRef.current === previous) {
        handoffRef.current = null;
        engine.release(previous);
      }
      return attach(result, generation);
    });
  };

  /* AU RETOUR DES RÉGLAGES, LA CAMÉRA SE RALLUME (#9193) — « Réglages » sort
     de l'app (#9032) ; la permission accordée là-bas n'est relue qu'au
     retour au premier plan, comme celle des notifications (`use-device-push.ts`). */
  useEffect(() => {
    if (status !== 'unavailable') return;
    const retry = () => {
      if (document.visibilityState === 'visible') setAttempt((n) => n + 1);
    };
    document.addEventListener('visibilitychange', retry);
    return () => document.removeEventListener('visibilitychange', retry);
  }, [status]);

  const plan = () => cameraFlashPlan({ flash, facing, torch });

  const applyZoom = (next: number) => {
    if (next === zoomRef.current) return;
    zoomRef.current = next;
    setZoomState(next);
    const stream = streamRef.current;
    if (zoomRangeRef.current.mode === 'hardware' && stream !== null) void engine.setZoom(stream, next);
  };

  const resetZoom = () => {
    applyZoom(zoomRangeRef.current.min);
    setLockProgress(0);
  };

  /** LE DOIGT QUI FILME GLISSE : l'axe horizontal mène au cadenas, l'axe
   * vertical zoome — relatif au zoom du début du geste. */
  const dragWhileFilming = (dx: number, dy: number) => {
    const mode = recordingRef.current;
    if (mode !== 'hold' && mode !== 'locked') return;
    if (mode === 'hold') {
      const lock = captureLock({ dx, direction: directionOf(rootRef.current) });
      setLockProgress(lock.progress);
      if (lock.reached) {
        recordingRef.current = 'locked';
        setRecording('locked');
        setLockProgress(0);
      }
    }
    applyZoom(zoomAfterDrag({ from: dragFromRef.current, dy, range: zoomRangeRef.current }));
  };

  useEffect(() => {
    if (holdDrag === undefined) return undefined;
    holdDrag.current = dragWhileFilming;
    return () => {
      holdDrag.current = null;
    };
  });

  const lightOn = async (shape: ScreenFlash) => {
    const chosen = plan();
    const stream = streamRef.current;
    if (chosen === 'torch' && stream !== null) {
      await engine.setTorch(stream, true);
      return;
    }
    if (chosen !== 'screen') return;
    setScreenFlash(shape);
    restoreRef.current = await engine.maxBrightness();
  };

  const lightOff = async () => {
    const stream = streamRef.current;
    if (plan() === 'torch' && stream !== null) await engine.setTorch(stream, false);
    setScreenFlash('off');
    restoreRef.current?.();
    restoreRef.current = null;
  };

  const finish = (file: File | null) => {
    // Quittée par le (X) pendant la prise : rien n'est posé.
    if (file === null || closedRef.current) return;
    releaseStream();
    onTake(file);
  };

  /** Un film arrêté est un SEGMENT : il attend « Poser », le viseur reste. */
  const collect = (file: File | null, filmedMs: number) => {
    if (file === null || closedRef.current) return;
    const next = [...takesRef.current, file];
    takesRef.current = next;
    setTakes(next);
    setTakeMs((current) => [...current, filmedMs]);
  };

  const dropLast = () => {
    setTakes((current) => dropLastTake(current));
    setTakeMs((current) => current.slice(0, -1));
  };

  const place = async () => {
    const plan = takeToPlace(takesRef.current);
    if (plan === null || placingRef.current || recordingRef.current !== null) return;
    placingRef.current = true;
    setPlacing(true);
    const file = plan.kind === 'single' ? plan.file : ((await assemble(plan.files).catch(() => null)) ?? plan.fallback);
    placingRef.current = false;
    setPlacing(false);
    finish(file);
  };

  const takePhoto = async () => {
    const video = videoRef.current;
    if (busyRef.current || video === null || streamRef.current === null) return;
    busyRef.current = true;
    setShutterFlashes((count) => count + 1);
    playStudioRebound(rootRef.current?.querySelector('[data-story-camera-shutter]') ?? null);
    await lightOn('full');
    if (plan() !== 'off') await engine.lit();
    const file = await (framed.current === null ? engine.photo(video, digitalZoom()) : framed.current.still(video, digitalZoom()));
    await lightOff();
    busyRef.current = false;
    if (file !== null) {
      markCameraHintSeen(viewerStorage());
      setHintSeen(true);
    }
    finish(file);
  };

  /** Relue APRÈS une attente : le mode a pu changer (relâché, verrouillé). */
  const recordingNow = (): Recording => recordingRef.current;

  const startRecording = async (mode: 'hold' | 'toggle') => {
    const stream = streamRef.current;
    if (busyRef.current || stream === null || recordingRef.current !== null) return;
    recordingRef.current = mode;
    setRecording(mode);
    segmentStartRef.current = clock.now();
    dragFromRef.current = zoomRef.current;
    await lightOn('ring');
    // Relâché (ou quittée) pendant que la lumière montait : rien ne tourne.
    // Verrouillé pendant ce temps, le film, lui, doit tourner.
    const current = recordingNow();
    if ((current !== mode && !(mode === 'hold' && current === 'locked')) || streamRef.current !== stream) {
      await lightOff();
      return;
    }
    const video = videoRef.current;
    const film = framed.current?.film(stream) ?? null;
    filmRef.current = film?.release ?? null;
    if (film !== null) engine.startRecording(film.stream, null);
    else engine.startRecording(stream, zoomRangeRef.current.mode === 'recorded' && video !== null ? { video, zoom: () => zoomRef.current } : null);
    startedRef.current = true;
  };

  const stopRecording = async () => {
    if (recordingRef.current === null) return;
    recordingRef.current = null;
    setRecording(null);
    viewDragRef.current = null;
    // L'enregistreur n'a pas encore démarré : `startRecording` voit la levée
    // et éteint la lumière lui-même — il n'y a rien à clore.
    if (!startedRef.current) return;
    startedRef.current = false;
    const filmedMs = clock.now() - segmentStartRef.current;
    const file = await engine.stopRecording();
    filmRef.current?.();
    filmRef.current = null;
    await lightOff();
    resetZoom();
    collect(file, filmedMs);
  };

  /* LA CAPTURE RAPIDE — une fois l'image vivante, l'appui long qui a ouvert
     la caméra se tient : le film commence s'il dure. Un toucher n'a fait
     qu'ARMER (#8711) : rien ne part sans le second. */
  useEffect(() => {
    if (status !== 'live' || autoRef.current) return;
    autoRef.current = true;
    if (intent === 'hold' && holdingRef.current) void startRecording('hold');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  /* Le doigt de la scène se lève : la prise se clôt s'il filmait ; sinon
     (la caméra ne voyait pas encore) rien n'est pris, le viseur reste. */
  useEffect(() => {
    if (holding || intent !== 'hold') return;
    if (quickCaptureRelease({ recording: recordingRef.current === 'hold' }) === 'close-take') void stopRecording();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holding]);

  const close = () => {
    closedRef.current = true;
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    if (viewHoldTimer.current !== null) clearTimeout(viewHoldTimer.current);
    recordingRef.current = null;
    releaseStream();
    onClose();
  };
  useEffect(
    () => () => {
      if (viewHoldTimer.current !== null) clearTimeout(viewHoldTimer.current);
    },
    [],
  );
  useBackDismiss(close, { escape: true });

  const filmedBeforeMs = takeMs.reduce((total, ms) => total + ms, 0);
  const filmElapsedMs = useElapsedWhile(recording !== null, clock);
  const filmRemaining = useCaptureLimitWatch({
    active: recording !== null,
    elapsedMs: filmedBeforeMs + filmElapsedMs,
    limitMs: maxFilmMs,
    onReached: () => void stopRecording().then(place),
  });

  const tap = () => {
    if (recordingRef.current !== null) {
      void stopRecording();
      return;
    }
    if (photoFirst) void takePhoto();
    else void startRecording('toggle');
  };

  const shutterLabel = recording !== null ? 'story.studio.camera.shutter.stop' : photoFirst ? 'story.studio.camera.shutter.photo' : 'story.studio.camera.shutter.start';
  const live = status === 'live';
  const sliderShown = flashSliderShown({ flash, plan: plan() });
  const floor: ScreenFlash = screenFlash !== 'off' ? screenFlash : previewingFloor && sliderShown ? 'ring' : 'off';
  const handsFree = recording === 'locked' || recording === 'toggle';
  const segments = segmentCount({ pending: takes.length, recording: recording !== null });
  const takesPending = takes.length > 0 && recording === null;
  const hintKey = photoFirst ? 'story.studio.camera.hint.photo' : 'story.studio.camera.hint.video';
  const hintShown = cameraHintShown({ base: recording === null, hasTakenAPhoto: hintSeen });
  /** Le zoom de l'APERÇU : numérique (`recorded`, `preview`) — la piste
   * matérielle zoome elle-même, l'aperçu ne grandit pas en plus. */
  const previewScale = zoomRangeRef.current.mode === 'hardware' ? 1 : zoom;
  const transforms = [cameraMirrored({ facing, role: 'preview' }) ? 'scaleX(-1)' : '', previewScale > 1 ? `scale(${previewScale})` : ''].filter((part) => part !== '');

  /* LE VISEUR, PENDANT UN FILM MAINS LIBRES : glisser vers le haut zoome,
     vers le bas dézoome. Les boutons gardent leurs propres gestes. */
  /* L'APPUI LONG SUR LE VISEUR ARMÉ (#8849, jumelle de #8846) — n'importe où
     hors de ses contrôles : tenu, il FILME ; le doigt qui glisse mène au
     cadenas puis zoome, comme l'appui long d'une scène vide ; levé, il clôt
     la prise. Un toucher bref reste la photo. */
  const clearViewHold = () => {
    if (viewHoldTimer.current !== null) clearTimeout(viewHoldTimer.current);
    viewHoldTimer.current = null;
  };
  const onViewDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest('button, input') !== null) return;
    if (handsFree) {
      event.currentTarget.setPointerCapture?.(event.pointerId);
      viewDragRef.current = { y: event.clientY };
      dragFromRef.current = zoomRef.current;
      return;
    }
    if (quickCaptureArmedHold({ live: status === 'live', recording: recordingRef.current !== null, busy: busyRef.current }) !== 'start-filming') return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    viewPressRef.current = { x: event.clientX, y: event.clientY };
    clearViewHold();
    viewHoldTimer.current = setTimeout(() => {
      viewHoldTimer.current = null;
      heldRef.current = true;
      void startRecording('hold');
    }, HOLD_MS);
  };
  const onViewMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = viewPressRef.current;
    if (press !== null) {
      dragWhileFilming(event.clientX - press.x, event.clientY - press.y);
      return;
    }
    const drag = viewDragRef.current;
    if (drag === null || recordingRef.current === null) return;
    applyZoom(zoomAfterDrag({ from: dragFromRef.current, dy: event.clientY - drag.y, range: zoomRangeRef.current }));
  };
  const onViewEnd = () => {
    viewDragRef.current = null;
    const pressed = viewPressRef.current !== null;
    viewPressRef.current = null;
    if (viewHoldTimer.current !== null) {
      clearViewHold();
      return;
    }
    if (pressed && recordingRef.current === 'hold') void stopRecording();
  };
  /* LE SECOND TOUCHER (#8711) — n'importe où sur le viseur armé, hors de ses
     contrôles (flash, optique, sortie, déclencheur) : la photo part. Le clic
     qui suit la levée d'un appui long n'en est pas un. */
  const onViewTap = (event: { readonly target: EventTarget | null }) => {
    if (heldRef.current) {
      heldRef.current = false;
      return;
    }
    if (!photoFirst || (event.target instanceof Element && event.target.closest('button, input') !== null)) return;
    if (quickCaptureArmedTap({ live: status === 'live', recording: recordingRef.current !== null, busy: busyRef.current, kind }) === 'take-photo') void takePhoto();
  };

  return (
    <div
      ref={rootRef}
      data-story-camera={status}
      data-story-camera-facing={facing}
      data-story-camera-switching={switching ? '' : undefined}
      data-story-camera-zoom-mode={zoomRangeRef.current.mode}
      role="dialog"
      aria-modal="true"
      aria-label={translate(lang, 'story.studio.camera.title')}
      className="fixed inset-0 z-50 overflow-hidden bg-media-backdrop"
      {...layerMotion(leaving, { ...INFORM_FADE, touchAction: 'none' })}
      onPointerDown={onViewDown}
      onPointerMove={onViewMove}
      onPointerUp={onViewEnd}
      onPointerCancel={onViewEnd}
      onClick={onViewTap}
    >
      {shutterFlashes > 0 ? <span key={shutterFlashes} aria-hidden="true" data-story-camera-shutter-veil className="studio-shutter-veil pointer-events-none absolute inset-0 z-20 bg-on-media" /> : null}
      {/* LE SOL BLANC s'allume d'un coup, jamais en fondu : la lumière doit
          être pleine au moment où l'image est prise. */}
      {floor !== 'off' ? (
        <span
          aria-hidden="true"
          data-story-camera-screen-flash={floor}
          data-story-camera-screen-flash-preview={screenFlash === 'off' ? '' : undefined}
          className="absolute inset-0 block"
          style={{ backgroundColor: flashFloorColor(intensity) }}
        />
      ) : null}
      {/* LE LISERÉ (#10309) — aux coins arrondis, À L'EXTÉRIEUR de la fenêtre
          du flux, jamais dessus : un écart noir les sépare. Pendant la prise
          il passe au rouge et pulse en fondu ; « réduire les animations »
          le garde rouge, immobile. */}
      {floor !== 'full' ? (
        <span
          aria-hidden="true"
          data-story-camera-edge={recording !== null ? 'recording' : 'idle'}
          className={`pointer-events-none absolute block${recording !== null ? ' motion-safe:animate-pulse' : ''}`}
          style={{ ...edgeBox(floor), borderStyle: 'solid', borderWidth: EDGE_WIDTH, borderColor: recording !== null ? 'var(--color-error)' : 'color-mix(in srgb, var(--color-on-media) 35%, transparent)' }}
        />
      ) : null}
      {/* La FENÊTRE du viseur borne l'image : un zoom numérique agrandit la
          vidéo DANS elle, jamais par-dessus l'anneau blanc du flash. */}
      <div
        aria-hidden="true"
        ref={setWindowHost}
        data-story-camera-window
        className="absolute overflow-hidden"
        style={{ ...windowBox(floor), visibility: floor === 'full' ? 'hidden' : 'visible' }}
      >
        <video
          ref={videoRef}
          data-story-camera-preview
          muted
          playsInline
          autoPlay
          className="size-full object-cover"
          style={{ transform: transforms.length > 0 ? transforms.join(' ') : undefined }}
        />
      </div>
      {status === 'unavailable' ? (
        <div className="absolute inset-x-6 top-1/2 flex -translate-y-1/2 flex-col items-center gap-4">
          <p data-story-camera-unavailable role="alert" className="text-center text-body" style={{ color: 'var(--color-on-media)' }}>
            {translate(lang, 'story.studio.camera.unavailable')}
          </p>
          {/* UN REFUS DÉFINITIF MÈNE AUX RÉGLAGES DE L'APP (#9032, comme le
              composeur #8882) : dans la coque Android, la caméra refusée deux
              fois ne se redemande plus. */}
          {openAppSettings !== null ? (
            <MeeshyGlass
              as="button"
              type="button"
              interactive
              tone="deep"
              data-story-camera-settings
              onClick={openAppSettings}
              className="btn-press min-h-11 rounded-full px-5 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ outlineColor: 'var(--color-ios-brand)', color: 'var(--color-ios-ink)' }}
            >
              {translate(lang, 'story.studio.camera.openSettings')}
            </MeeshyGlass>
          ) : null}
        </div>
      ) : null}

      <span className="sr-only" role="status" data-story-camera-recording-status>
        {recording === null ? '' : translate(lang, recording === 'locked' ? 'story.studio.camera.locked' : 'story.studio.camera.recording')}
      </span>
      <div className="absolute inset-x-0 top-0 z-10 flex items-center gap-3 px-3 pt-safe">
        {recording === null ? (
          <>
            <MeeshyGlassButton
              label={translate(lang, 'story.studio.camera.close')}
              glyph={<GlyphSvg glyph={COMPOSER_GLYPHS.x} size={18} />}
              onPress={close}
              size={44}
              tone="deep"
              className="btn-press mt-1.5"
              data={{ 'data-story-camera-close': '' }}
            />
            {/* Le flash suit le (X) : son curseur s'allonge vers la fin de la
                ligne, collé à lui — il a la place de le faire. */}
            <StudioCameraFlash
              lang={lang}
              flash={flash}
              sliderShown={sliderShown}
              intensity={intensity}
              onFlash={onFlash}
              onIntensity={onIntensity}
              onPreview={setPreviewingFloor}
            />
          </>
        ) : null}
        {segments > 0 ? (
          <div className="ms-auto mt-1.5 flex items-center gap-2">
            {recording === null ? null : (
              <MeeshyGlass
                as="span"
                tone="deep"
                role="timer"
                data-story-camera-recording={recording === 'locked' ? 'locked' : ''}
                className="flex h-8 items-center gap-1 rounded-full px-2.5 text-caption font-bold tabular-nums"
                style={{ color: 'var(--color-ios-ink)' }}
              >
                {recording === 'locked' ? (
                  <GlyphSvg glyph={GLYPHS.lock} size={14} />
                ) : (
                  <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: 'var(--color-error)' }} />
                )}
                {filmClock(filmedBeforeMs + filmElapsedMs)}
              </MeeshyGlass>
            )}
            <MeeshyGlass
              as="span"
              tone="deep"
              data-story-camera-segments
              role="status"
              aria-label={segmentCountLabel(segments, lang)}
              className="grid h-8 min-w-8 place-items-center rounded-full px-2.5 text-caption font-bold tabular-nums"
              style={{ color: 'var(--color-ios-ink)' }}
            >
              {segmentBadge(segments, lang)}
            </MeeshyGlass>
            {takesPending ? (
              <>
                <MeeshyGlassButton
                  label={translate(lang, 'story.studio.camera.dropSegment')}
                  glyph={<GlyphSvg glyph={CALLS_GLYPHS.backspace} size={18} />}
                  onPress={dropLast}
                  size={44}
                  tone="deep"
                  disabled={placing}
                  className="btn-press"
                  data={{ 'data-story-camera-drop-segment': '' }}
                />
                <MeeshyGlassButton
                  label={translate(lang, 'story.studio.camera.validate')}
                  glyph={<GlyphSvg glyph={GLYPHS.check} size={18} />}
                  onPress={() => void place()}
                  size={44}
                  tone="deep"
                  kind="active"
                  busy={placing}
                  disabled={placing}
                  className="btn-press"
                  data={{ 'data-story-camera-validate': '' }}
                />
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-3 px-3 pb-safe">
        {/* L'ÉTAT DU FILM, au-dessus du déclencheur (la barre haute porte le
            curseur du flash déplié) : enregistrement ou verrou, et le zoom. */}
        {recording !== null ? (
          <div className="flex items-center gap-2" {...layerMotion(false)}>
            {filmRemaining === null ? null : (
              <span
                data-story-camera-countdown
                role="timer"
                className="whitespace-nowrap rounded-full px-3 py-1 text-caption font-bold tabular-nums"
                style={{ backgroundColor: 'var(--ios-warning)', color: 'var(--color-media-backdrop)' }}
              >
                {translate(lang, 'composer.recording.remaining', { seconds: String(filmRemaining) })}
              </span>
            )}
            {zoomRangeRef.current.max > zoomRangeRef.current.min ? (
              <MeeshyGlass as="span" tone="deep" data-story-camera-zoom={zoom.toFixed(1)} aria-hidden="true" dir="ltr" className="rounded-full px-2.5 py-1 text-caption font-bold tabular-nums" style={{ color: 'var(--color-ios-ink)' }}>
                {`${zoom.toFixed(1)}×`}
              </MeeshyGlass>
            ) : null}
          </div>
        ) : null}
        {framesHeld.value !== null || frameId !== null ? (
          <Suspense fallback={null}>
            <StudioCameraFrames
              lang={lang}
              open={framesOpen}
              frameId={frameId}
              onChoose={setFrameId}
              recording={recording !== null}
              video={() => videoRef.current}
              zoom={digitalZoom}
              previewHost={windowHost}
              handle={framed}
              deps={frames}
            />
          </Suspense>
        ) : null}
        {hintShown ? (
          <p aria-hidden="true" data-story-camera-hint className="text-center text-caption" style={floor === 'off' ? { color: 'var(--color-on-media-2)', textShadow: '0 1px 2px color-mix(in srgb, var(--color-media-backdrop) 60%, transparent)' } : { color: 'var(--color-media-backdrop)' }}>
            {translate(lang, hintKey)}
          </p>
        ) : null}
        <div className="mb-4 flex w-full items-center justify-center gap-10">
          {/* LE CADENAS — pendant l'appui long qui filme, du côté de début
              du déclencheur ; il grandit à mesure que le doigt s'approche. */}
          {recording === null ? (
            <MeeshyGlassButton
              label={translate(lang, 'story.studio.camera.frames')}
              glyph={
                <svg aria-hidden="true" width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <rect x="7" y="7" width="10" height="10" rx="1" />
                </svg>
              }
              onPress={() => setFramesOpen((shown) => !shown)}
              size={44}
              tone="deep"
              activation={{ expanded: framesOpen }}
              glyphTint={frameId !== null && !framesOpen ? 'var(--color-ios-brand)' : undefined}
              className="btn-press"
              data={{ 'data-story-camera-frames-toggle': '' }}
            />
          ) : (
            <span
              aria-hidden="true"
              data-story-camera-lock={recording === 'hold' ? (lockProgress > 0 ? 'near' : 'shown') : undefined}
              className="grid size-11 place-items-center rounded-full"
              style={recording === 'hold' ? { transform: `scale(${1 + lockProgress * 0.25})`, transition: LOCK_TRANSITION } : { visibility: 'hidden' }}
            >
              <MeeshyGlassButtonFace size={44} tone="deep" glyph={<GlyphSvg glyph={GLYPHS.lock} size={20} />} />
            </span>
          )}
          <button
            type="button"
            data-story-camera-shutter
            disabled={!live}
            aria-label={translate(lang, shutterLabel)}
            className="btn-press grid size-20 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ border: `4px solid ${floor === 'off' ? 'var(--color-on-media)' : 'var(--color-media-backdrop)'}`, outlineColor: 'var(--color-ios-brand)', opacity: live ? 1 : 0.5, touchAction: 'none' }}
            onPointerDown={(event) => {
              if (!live || event.button !== 0) return;
              const already = recordingRef.current !== null;
              pressRef.current = { x: event.clientX, y: event.clientY, already };
              if (already) return;
              event.currentTarget.setPointerCapture?.(event.pointerId);
              holdTimer.current = setTimeout(() => {
                holdTimer.current = null;
                void startRecording('hold');
              }, HOLD_MS);
            }}
            onPointerMove={(event) => {
              const origin = pressRef.current;
              if (origin === null || origin.already) return;
              dragWhileFilming(event.clientX - origin.x, event.clientY - origin.y);
            }}
            onPointerUp={() => {
              const origin = pressRef.current;
              pressRef.current = null;
              if (holdTimer.current !== null) {
                clearTimeout(holdTimer.current);
                holdTimer.current = null;
                tap();
                return;
              }
              // Un toucher sur le stop (film verrouillé ou mains libres) le
              // clôt ; le doigt qui VIENT de verrouiller se lève sans rien clore.
              if (origin?.already === true || recordingRef.current === 'hold') void stopRecording();
            }}
            onPointerCancel={() => {
              pressRef.current = null;
              if (holdTimer.current !== null) clearTimeout(holdTimer.current);
              holdTimer.current = null;
              if (recordingRef.current === 'hold') void stopRecording();
            }}
            onClick={(event) => {
              // Le clavier et le lecteur d'écran (un clic sans pointeur).
              if (event.detail === 0) tap();
            }}
          >
            <span aria-hidden="true" className="relative grid size-[60px] place-items-center">
              <span
                data-story-camera-shutter-core="disc"
                className="absolute inset-0 rounded-full"
                style={{ ...SHUTTER_CORE, backgroundColor: photoFirst ? 'var(--color-on-media)' : 'var(--color-error)', opacity: recording === null ? 1 : 0, scale: recording === null ? '1' : '0.46' }}
              />
              <span
                data-story-camera-shutter-core="stop"
                className="absolute size-7 rounded-lg"
                style={{ ...SHUTTER_CORE, backgroundColor: 'var(--color-error)', opacity: recording === null ? 0 : 1, scale: recording === null ? '2.1' : '1' }}
              />
            </span>
          </button>
          <MeeshyGlassButton
            label={translate(lang, 'story.studio.camera.flip')}
            glyph={<GlyphSvg glyph={CALL_SCREEN_GLYPHS.cameraRotate} size={20} />}
            onPress={flip}
            size={44}
            tone="deep"
            disabled={recording !== null || switching}
            className="btn-press"
            data={{ 'data-story-camera-flip': '' }}
          />
        </div>
      </div>
    </div>
  );
}
