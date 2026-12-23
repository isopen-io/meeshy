import '@/styles/call-button-press.css';
import '@/styles/kit-motion.css';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject, type WheelEvent } from 'react';
import { useStore } from 'zustand/react';

import { GlyphSvg } from '@/components/glyph';
import { CALL_BUBBLE_GLYPHS } from '@/components/glyphs-call-bubble';
import { CallEdgePillFace } from '@/components/call-edge-pill';
import { useFormArrival, useHiddenInThread } from '@/components/call-reduced-face';
import { PeerAvatar } from '@/components/peer-avatar';
import { StreamVideo } from '@/components/call-media-elements';
import { MeeshyGlass, meeshyGlassRecipe } from '@/components/kit/meeshy-glass-tone';
import { callActions } from '@/lib/calls/call-actions';
import {
  BUBBLE_INSETS,
  bubbleOrigin,
  BUBBLE_SETTLE_TRANSITION,
  bubbleSize,
  bubbleTranslate,
  fittingTier,
  glideBubble,
  isBubbleTap,
  nudgeBubble,
  pinchTier,
  readBubblePlacement,
  releaseVelocity,
  snapBubble,
  wheelTier,
  writeBubblePlacement,
  type BubblePlacement,
  type BubbleTier,
  type PointerSample,
  type Point,
  type Size,
} from '@/lib/calls/call-bubble';
import { browserPreferenceStorage } from '@/lib/calls/call-devices';
import {
  awayFromEdge,
  becomesPill,
  cornersRadius,
  EDGE_PILL,
  edgeKeyMove,
  edgeOvershoot,
  edgePillFrame,
  edgePose,
  edgeTranslate,
  leavesEdge,
  pillSignalStrength,
  pullOffProgress,
  pushProgress,
} from '@/lib/calls/call-edge-pill';
import { reducedTitle } from '@/lib/calls/call-header';
import { cachedCallNames } from '@/lib/calls/call-header-names';
import { pipOpenStore, remoteSource } from '@/lib/calls/call-pip';
import { bubbleHandoffStore } from '@/lib/calls/call-bubble-handoff';
import { arrivalKeyframes, bandFaceOpacity, dockFrame, dockProgress, elasticVerticalTranslation, fallbackBand, lastBand, leaveForm, predictedOffset, vignetteFaceOpacity, vignetteRelease, type Frame } from '@/lib/calls/call-reduced-form';
import { reducedFrameOf, type ReducedState } from '@/lib/calls/call-reduced-frame';
import { CALL_STATE_ICON_KEY } from '@/lib/calls/call-state-icon';
import { peerColor } from '@/lib/calls/call-speaker-color';
import { bubbleOwnsEnd, ENDING_HOLD_MS, endingExit, endingFarewell, type EndingFarewell } from '@/lib/calls/call-reduced-ending';
import { callStore, type ActiveCall } from '@/lib/calls/call-store';
import { translateCallControls } from '@/lib/i18n-call-controls-catalog';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { meeshyMotionRecipe } from '@/components/kit/meeshy-motion';
import { impact, success } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

/**
 * **LA BULLE D'APPEL** (#8046, D9) — miroir de `CallBubbleView.swift` : la
 * forme repliée de l'appel, atteinte depuis la pastille (bouton ou glissement).
 * Elle porte la vidéo du pair, sinon son portrait — jamais ma vidéo (P18.3) —, se
 * déplace au doigt ou à la souris, se clipse au bord le plus proche et garde
 * sa place d'un appel à l'autre. Toucher la bulle rend l'écran d'appel —
 * le reste de l'application reste utilisable dessous.
 *
 * #8145 — trois tailles, au pincement, à Ctrl + molette et aux touches + / −.
 * #8164 — un écran partagé s'y voit ENTIER, sur le fond neutre de la bulle.
 * #19696 — aucun bouton d'appel. Micro, sortie, image dans l'image et
 * raccrocher vivent dans l'écran d'appel, comme sur iOS.
 * #24128 (directive porteur du 2026-12-16) — des IMAGES seulement : l'autre (sa
 * vidéo, sinon son portrait), MA caméra en incrustation quand elle tourne, l'icône
 * de mon partage d'écran — la toucher propose « Arrêter » — et le micro coupé de
 * l'autre, nommé pour le lecteur d'écran (`call-reduced-frame.ts`). Ni nom, ni
 * durée, ni état du lien (#24334).
 * #24348 — poussée contre un bord gauche ou droit, elle devient la pilule de bord
 * (`call-edge-pill.ts`) : le même élément, le réseau et la durée ; tirée hors du
 * bord, elle redevient la vignette. Sa place n'est pas retenue : rouverte, puis
 * réduite, c'est la vignette.
 * #24334 — rouvert, elle RESTE à sa place (`held`), sous l'écran d'appel qui grandit
 * depuis elle, muette et hors de la couche supérieure, jusqu'à ce qu'il se soit posé.
 */

/* Le verre du kit (loi 18.1, #18223), celui de la capsule de l'appel réduit : la recette, pas le composant, pour que l'étiquette posée sur l'image garde son propre verre au lieu de devenir un verre imbriqué transparent. */
const BUBBLE_GLASS = meeshyGlassRecipe({ tone: 'deep', density: 'dense' });
/** Le liseré à la couleur de l'autre (P18.4) et le fondu qui efface la bulle pendant l'image dans l'image (P18.9) : la transformation et l'opacité seules ; « Réduire les animations » garde ce fondu court. */
const RING_WIDTH = 2;
/** Le rayon de `rounded-card`, d'où partent les coins de la pilule de bord. */
const CARD_RADIUS = 16;
/** Le pas des flèches qui font glisser la pilule, en fraction de la hauteur de l'écran (comme `nudgeBubble`). */
const PILL_STEP = 0.1;
const DOCK_RADIUS = 24;
const AWAY_FADE = 'opacity 200ms ease-out';
const AVATAR: Readonly<Record<BubbleTier, number>> = { small: 48, medium: 60, large: 72 };

const distance = ([a, b]: readonly Point[]): number => (a === undefined || b === undefined ? 0 : Math.hypot(a.x - b.x, a.y - b.y));

function useViewport(): Size {
  const read = (): Size => (typeof window === 'undefined' ? { width: 390, height: 844 } : { width: window.innerWidth, height: window.innerHeight });
  const [viewport, setViewport] = useState(read);
  useEffect(() => {
    const onResize = () => setViewport(read());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return viewport;
}

const DISC = 'grid size-7 place-items-center rounded-full text-on-media';

/** Le micro coupé de l'autre, en icône nommée (et sa bulle d'aide) ; elle ne prend aucun toucher. */
function BubbleState({ state, language }: { readonly state: ReducedState; readonly language: InterfaceLanguage }) {
  const label = translate(language, CALL_STATE_ICON_KEY[state]);
  return (
    <MeeshyGlass as="span" tone="deep" density="dense" role="img" aria-label={label} title={label} className={`pointer-events-none absolute end-1 top-1 z-20 ${DISC}`} data-call-bubble-state={state}>
      <GlyphSvg glyph={CALL_BUBBLE_GLYPHS.speakerSlash} size={15} />
    </MeeshyGlass>
  );
}

/** Mon partage : l'icône (une cible de 44 px autour d'un disque de 28) ; la toucher propose « Arrêter », qui arrête. */
function BubbleShare({ language }: { readonly language: InterfaceLanguage }) {
  const [proposing, setProposing] = useState(false);
  return (
    <>
      <button type="button" aria-label={translate(language, 'call.screen.sharing')} aria-expanded={proposing} title={translate(language, 'call.screen.sharing')} onClick={() => setProposing(!proposing)} className="call-button-press absolute start-0 top-0 z-20 grid size-11 place-items-center" data-call-bubble-share="">
        <span className={`glass-call-danger ${DISC}`}>
          <GlyphSvg glyph={CALL_BUBBLE_GLYPHS.monitorArrowUp} size={15} />
        </span>
      </button>
      {proposing ? (
        <button
          type="button"
          aria-label={translate(language, 'call.screen.stop')}
          onClick={() => {
            setProposing(false);
            impact('medium');
            callActions.toggleScreen();
          }}
          className="call-button-press absolute inset-x-1 bottom-1 z-20 min-h-11 truncate rounded-full px-3 text-mini font-bold"
          style={{ background: 'var(--color-on-media)', color: 'var(--ios-error-dark)' }}
          data-call-bubble-stop-share=""
        >
          {translate(language, 'call.screen.stopShort')}
        </button>
      ) : null}
    </>
  );
}

/**
 * #19701 — la vignette se tient dans la COUCHE SUPÉRIEURE du navigateur (popover manuel) : une feuille ouverte en
 * modale (`showModal`, la visionneuse, les feuilles du kit) ne la recouvre plus. La couche supérieure empile dans
 * l'ordre d'entrée : à chaque modale qui s'ouvre, la vignette y rentre de nouveau, par-dessus. Sans l'API, ou si le
 * navigateur la refuse, elle reste à l'étage de l'appel (`CALL_LAYER_Z`), au-dessus de toute la page.
 */
function useTopLayer(ref: RefObject<HTMLDivElement | null>, lifted: boolean): void {
  useEffect(() => {
    const element = ref.current;
    if (!lifted) return undefined;
    if (element === null || typeof element.showPopover !== 'function' || typeof MutationObserver === 'undefined') {
      element?.removeAttribute('popover');
      return undefined;
    }
    const lift = () => {
      try {
        if (element.matches(':popover-open')) element.hidePopover();
        element.showPopover();
      } catch {
        element.removeAttribute('popover');
      }
    };
    lift();
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.target !== element && record.target instanceof HTMLDialogElement && record.target.open)) lift();
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    return () => {
      observer.disconnect();
      try {
        if (element.matches(':popover-open')) element.hidePopover();
      } catch {
        /* déjà hors du document */
      }
    };
  }, [ref, lifted]);
}

/** #24394 — la fin dite SUR la vignette, à sa place : le motif de la carte de fin et la durée, au verre du kit. Rien ne se touche : la fin ne propose rien ici. */
function BubbleFarewell({ farewell, language }: { readonly farewell: EndingFarewell; readonly language: InterfaceLanguage }) {
  return (
    <MeeshyGlass as="div" tone="deep" density="dense" role="status" className="pointer-events-none absolute inset-0 z-30 grid place-content-center gap-0.5 px-2 text-center" data-call-bubble-farewell="">
      <span className="text-mini font-bold leading-tight">{translate(language, farewell.titleKey)}</span>
      {farewell.duration === null ? null : (
        <span className="text-mini tabular-nums opacity-80" data-call-bubble-farewell-duration="">
          {farewell.duration}
        </span>
      )}
    </MeeshyGlass>
  );
}

/** Lit « Appel terminé » `ENDING_HOLD_MS`, puis passe en résorption ; rend `true` une fois la vignette résorbée (et à retirer). */
function useFarewellExit(ending: boolean, exitMs: number): { readonly leaving: boolean; readonly gone: boolean } {
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!ending) return undefined;
    const leave = setTimeout(() => setLeaving(true), ENDING_HOLD_MS);
    const vanish = setTimeout(() => setGone(true), ENDING_HOLD_MS + exitMs);
    return () => {
      clearTimeout(leave);
      clearTimeout(vanish);
    };
  }, [ending, exitMs]);
  return { leaving, gone };
}

export function CallBubble({ call, away = false, held = false }: { readonly call: ActiveCall; readonly away?: boolean; readonly held?: boolean }) {
  const language = currentInterfaceLanguage();
  const hintId = useId();
  const faceId = useId();
  const viewport = useViewport();
  const [placement, setPlacement] = useState<BubblePlacement>(() => readBubblePlacement(browserPreferenceStorage()));
  const [drag, setDrag] = useState<Point | null>(null);
  const [pinch, setPinch] = useState<number | null>(null);
  const start = useRef<Point | null>(null);
  const trail = useRef<readonly PointerSample[]>([]);
  const frame = useRef<HTMLDivElement | null>(null);
  useTopLayer(frame, !held);
  useFormArrival(frame, 'bubble');
  /* #24348 — la pilule de bord : le centre vertical qu'elle tient (hors encart haut), ou `null` quand c'est la vignette. */
  const [pill, setPill] = useState<number | null>(null);
  /* Le cadre que la forme quitte au lâcher : elle en part au ressort (`morph`), la transformation seule. */
  const [morphFrom, setMorphFrom] = useState<Frame | null>(null);
  const onEdge = pill !== null;
  useLayoutEffect(() => {
    const element = frame.current;
    if (element === null || morphFrom === null) return;
    const reduced = prefersReducedMotion();
    const recipe = meeshyMotionRecipe('morph', reduced);
    element.animate?.(arrivalKeyframes(morphFrom, element.getBoundingClientRect(), reduced), { duration: recipe.durationMs, easing: recipe.easing });
  }, [morphFrom]);
  /* Rouvert puis réduit de nouveau, l'appel rend la vignette : la pilule s'en va avec la réouverture. */
  useEffect(() => {
    if (!held) return undefined;
    return () => {
      setPill(null);
      setMorphFrom(null);
    };
  }, [held]);
  const farewell = endingFarewell(call);
  const exit = endingExit({ edge: placement.edge, reduce: prefersReducedMotion() });
  const { leaving, gone } = useFarewellExit(farewell !== null, exit.ms);
  const dragged = useRef(false);
  const pointers = useRef<ReadonlyMap<number, Point>>(new Map());
  const pinchFrom = useRef(0);
  const wheel = useRef(0);
  const source = remoteSource(call);
  const shown = reducedFrameOf(call);
  /* Le nom que le lecteur d'écran entend : le nom donné (#17341), sinon le nom d'affichage — celui de la pastille. Rien ne l'écrit (#24128). */
  const names = cachedCallNames(call);
  const title = reducedTitle({ givenName: names.givenName, groupName: names.groupName, displayName: call.title }) ?? call.title;
  const tint = peerColor(call);
  const kind = source === null ? 'portrait' : 'video';
  const tier = fittingTier(placement.tier, viewport, BUBBLE_INSETS, (candidate) => bubbleSize(kind, candidate));
  const size = bubbleSize(kind, tier);
  const origin = bubbleOrigin(placement, viewport, BUBBLE_INSETS, size);
  /* #24365 — `origin.top` est la place qui sépare la vignette du bord haut : elle y glisse en vignette, puis résiste, et la poussée qui continue la transforme. */
  const docking = drag === null || farewell !== null || onEdge ? 0 : dockProgress(origin.top + drag.y);
  const held2d = drag === null ? null : onEdge ? drag : { x: drag.x, y: elasticVerticalTranslation(drag.y, origin.top) };
  const morph: Frame | null = docking === 0 || held2d === null ? null : dockFrame({ left: origin.left + held2d.x, top: origin.top + held2d.y, ...size }, fallbackBand(viewport, lastBand()), docking);
  /* La vignette sous le doigt : depuis la pilule, elle est centrée à sa hauteur, du même côté. */
  const vignetteAt = (offset: Point): Frame => ({ left: origin.left + offset.x, top: (pill === null ? origin.top : pill - size.height / 2) + offset.y, ...size });
  const pillCentre = (centre: number): number => Math.min(Math.max(centre, EDGE_PILL.height / 2), viewport.height - EDGE_PILL.height / 2);
  const under = vignetteAt(held2d ?? { x: 0, y: 0 });
  const past = edgeOvershoot(under, viewport.width);
  const pillEdge = onEdge ? placement.edge : past.edge;
  const edging = onEdge ? 1 - (drag === null ? 0 : pullOffProgress(awayFromEdge(drag.x, placement.edge))) : drag === null || docking > 0 || farewell !== null ? 0 : pushProgress(past.amount);
  const pose =
    edging === 0
      ? null
      : edgePose({ vignette: under, pill: edgePillFrame({ edge: pillEdge, centerY: under.top + size.height / 2, container: viewport, safeTop: 0, safeBottom: 0 }), edge: pillEdge, vignetteRadius: CARD_RADIUS, progress: edging });
  const vignetteShows = vignetteFaceOpacity(docking) * (1 - edging);
  const current = (): Frame | null => frame.current?.getBoundingClientRect() ?? null;
  const toPill = (centre: number, edge: BubblePlacement['edge']) => {
    setMorphFrom(current());
    setPill(pillCentre(centre));
    place({ ...placement, edge, fraction: snapBubble({ x: edge === 'left' ? 0 : viewport.width, y: centre }, viewport, BUBBLE_INSETS, size).fraction });
    success();
  };
  const toVignette = (centre: number) => {
    setMorphFrom(current());
    setPill(null);
    place({ ...placement, fraction: snapBubble({ x: placement.edge === 'left' ? 0 : viewport.width, y: centre }, viewport, BUBBLE_INSETS, size).fraction });
    impact('light');
  };

  const place = (next: BubblePlacement) => {
    setPlacement(next);
    writeBubblePlacement(browserPreferenceStorage(), next);
  };

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    pointers.current = new Map([...pointers.current, [event.pointerId, { x: event.clientX, y: event.clientY }]]);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setMorphFrom(null);
    if (pointers.current.size === 2 && !onEdge) {
      pinchFrom.current = distance([...pointers.current.values()]);
      start.current = null;
      dragged.current = true;
      setDrag(null);
      setPinch(1);
      return;
    }
    start.current = { x: event.clientX, y: event.clientY };
    trail.current = [{ x: event.clientX, y: event.clientY, t: event.timeStamp }];
    dragged.current = false;
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (pointers.current.has(event.pointerId)) pointers.current = new Map([...pointers.current, [event.pointerId, { x: event.clientX, y: event.clientY }]]);
    if (pinch !== null) {
      if (pinchFrom.current > 0) setPinch(distance([...pointers.current.values()]) / pinchFrom.current);
      return;
    }
    if (start.current === null) return;
    const moved = { x: event.clientX - start.current.x, y: event.clientY - start.current.y };
    trail.current = [...trail.current.slice(-5), { x: event.clientX, y: event.clientY, t: event.timeStamp }];
    if (!dragged.current && isBubbleTap(moved)) return;
    dragged.current = true;
    if (!onEdge && dockProgress(origin.top + moved.y) >= 1 !== docking >= 1) impact('light');
    setDrag(moved);
  };
  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    pointers.current = new Map([...pointers.current].filter(([id]) => id !== event.pointerId));
    if (pinch !== null) {
      setPinch(null);
      place({ ...placement, tier: pinchTier(tier, pinch) });
      impact('light');
      return;
    }
    const moved = drag;
    start.current = null;
    setDrag(null);
    if (moved === null || !dragged.current) return;
    const velocity = releaseVelocity(trail.current);
    /* Le doigt arrêté avant de lâcher ne « jette » rien : la vitesse se lit jusqu'au lâcher. */
    const atLift = releaseVelocity([...trail.current, { x: event.clientX, y: event.clientY, t: event.timeStamp }]);
    trail.current = [];
    if (pill !== null) {
      const predictedX = predictedOffset(moved.x, atLift.x);
      if (leavesEdge(awayFromEdge(moved.x, placement.edge), awayFromEdge(predictedX, placement.edge))) return toVignette(pill + moved.y);
      setMorphFrom(current());
      setPill(pillCentre(pill + moved.y));
      return;
    }
    const topEdge = origin.top + moved.y;
    if (vignetteRelease({ topEdge, predictedTopEdge: predictedOffset(topEdge, atLift.y) }) === 'dock') return dock();
    /* #24348 — forcée au-delà d'un bord, ou jetée vers lui, la vignette finit de devenir la pilule. */
    const released = vignetteAt({ x: moved.x, y: elasticVerticalTranslation(moved.y, origin.top) });
    const now = edgeOvershoot(released, viewport.width);
    const thrown = edgeOvershoot({ ...released, left: released.left + predictedOffset(moved.x, atLift.x) - moved.x }, viewport.width);
    const edge = now.amount > 0 ? now.edge : thrown.edge;
    if (becomesPill(now.amount, thrown.edge === edge ? thrown.amount : 0)) return toPill(released.top + size.height / 2, edge);
    /* #19701 — l'élan du lâcher emporte la vignette, puis le bord le plus proche la reçoit, en glissant. */
    const glided = glideBubble(moved, velocity);
    place({ ...placement, ...snapBubble({ x: origin.left + glided.x + size.width / 2, y: origin.top + glided.y + size.height / 2 }, viewport, BUBBLE_INSETS, size) });
    impact('light');
  };
  /* La vignette devient le bandeau : il part de son cadre. */
  const dock = () => {
    const element = frame.current;
    if (element !== null) leaveForm('pill', element.getBoundingClientRect());
    impact('light');
    callActions.dock();
  };
  const onClick = () => {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    callActions.expand();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    setMorphFrom(null);
    /* #24348 — l'équivalent clavier de la pilule : vers son bord, la vignette s'y range ; vers l'intérieur, elle en sort. */
    const move = edgeKeyMove({ onEdge, edge: placement.edge, key: event.key });
    if (move !== null) {
      event.preventDefault();
      if (event.repeat && (move === 'stow' || move === 'leave')) return;
      if (move === 'stow') return toPill(origin.top + size.height / 2, placement.edge);
      if (pill === null) return;
      if (move === 'leave') return toVignette(pill);
      setMorphFrom(current());
      return setPill(pillCentre(pill + (move === 'up' ? -PILL_STEP : PILL_STEP) * viewport.height));
    }
    if (onEdge) return;
    /* L'équivalent clavier de la poussée : flèche haut quand la vignette est déjà en haut. */
    if (event.key === 'ArrowUp' && placement.fraction === 0 && !event.repeat) {
      event.preventDefault();
      return dock();
    }
    const next = nudgeBubble({ ...placement, tier }, event.key);
    if (next === null) return;
    event.preventDefault();
    place(next);
  };
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey || onEdge) return;
    event.preventDefault();
    const next = wheelTier(tier, wheel.current, event.deltaY);
    wheel.current = next.accumulated;
    if (next.tier !== tier) place({ ...placement, tier: next.tier });
  };

  if (gone) return null;
  const label = farewell === null ? translate(language, 'call.bubble.ongoing') : [translate(language, farewell.titleKey), farewell.duration].filter((part) => part !== null).join(', ');

  return (
    <>
      <div
        role="group"
        aria-label={`${title} · ${label}`}
        ref={frame}
        popover={held ? undefined : 'manual'}
        className={`fixed z-[190] flex flex-col overflow-hidden rounded-card ${BUBBLE_GLASS.className}`}
        {...BUBBLE_GLASS.attributes}
        style={{
          width: pose?.frame.width ?? morph?.width ?? size.width,
          height: pose?.frame.height ?? morph?.height ?? size.height,
          ...(pose !== null ? { borderRadius: cornersRadius(pose.corners) } : morph === null ? {} : { borderRadius: DOCK_RADIUS }),
          left: 0,
          top: 0,
          right: 'auto',
          bottom: 'auto',
          margin: 0,
          padding: 0,
          border: 0,
          translate: pose !== null ? edgeTranslate(pose.frame) : morph === null ? bubbleTranslate({ origin, drag: held2d }) : bubbleTranslate({ origin: morph, drag: null }),
          color: 'var(--color-on-media)',
          transform: leaving ? `scale(${exit.scale})` : pinch === null ? undefined : `scale(${Math.min(1.6, Math.max(0.6, pinch))})`,
          transformOrigin: leaving ? exit.origin : morphFrom !== null ? 'center' : placement.edge === 'left' ? 'left center' : 'right center',
          transition: leaving ? `transform ${exit.ms}ms ${exit.easing}, opacity ${exit.ms}ms ${exit.easing}` : drag !== null || pinch !== null ? 'none' : morphFrom !== null || onEdge ? AWAY_FADE : `${BUBBLE_SETTLE_TRANSITION}, ${AWAY_FADE}`,
          touchAction: 'none',
          opacity: away || leaving ? exit.opacity : 1,
        }}
        aria-hidden={away || held ? true : undefined}
        inert={away || held}
        onWheel={farewell === null ? onWheel : undefined}
        data-call-bubble={placement.edge}
        data-call-bubble-size={tier}
        data-call-edge-pill={onEdge ? placement.edge : undefined}
        data-call-edge-morph={edging > 0 && edging < 1 ? edging.toFixed(2) : undefined}
      >
        <span aria-hidden className="pointer-events-none absolute inset-0 z-10" style={{ borderRadius: 'inherit', boxShadow: `inset 0 0 0 ${RING_WIDTH}px ${tint}`, ...(edging === 0 ? {} : { opacity: 1 - edging }) }} data-call-bubble-ring="" />
        <button
          type="button"
          aria-label={translate(language, 'call.expand')}
          aria-describedby={onEdge && farewell === null ? `${faceId} ${hintId}` : hintId}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDragStart={(event) => event.preventDefault()}
          onClick={onClick}
          onKeyDown={onKeyDown}
          inert={farewell !== null}
          className="relative grid min-h-0 flex-1 cursor-grab place-items-center"
          data-call-bubble-body=""
          style={vignetteShows === 1 ? undefined : { opacity: vignetteShows }}
        >
          {source === null ? (
            <PeerAvatar presenceKey={call.peerKey ?? undefined} initials={initialsOf(call.title)} color={tint} size={AVATAR[tier]} {...(call.avatar === null ? {} : { src: call.avatar })} />
          ) : (
            <StreamVideo stream={source.stream} mirrored={source.mirrored} fit={source.fit} className="absolute inset-0 size-full" label={title} />
          )}
          <span id={hintId} className="sr-only">
            {onEdge ? translateCallControls(language, 'callControls.edge.pillHint') : `${translate(language, 'call.bubble.moveHint')}. ${translate(language, 'call.bubble.resizeHint')}. ${translateCallControls(language, 'callControls.edge.stowHint')}`}
          </span>
        </button>
        {docking === 0 ? null : (
          <span aria-hidden className="pointer-events-none absolute inset-0 z-20 grid place-content-center truncate px-3 text-center text-body font-semibold" style={{ opacity: bandFaceOpacity(docking) }} data-call-bubble-docking={docking.toFixed(2)}>
            {title}
          </span>
        )}
        {edging === 0 || farewell !== null ? null : <CallEdgePillFace id={faceId} call={call} signal={pillSignalStrength({ level: call.quality?.level ?? null, phase: call.phase.kind })} language={language} opacity={edging} />}
        {shown.self === null || docking > 0 || edging > 0 ? null : (
          <span aria-hidden="true" className="pointer-events-none absolute bottom-1 end-1 z-10 aspect-[3/4] w-[34%] overflow-hidden rounded-chip shadow-md" data-call-bubble-self="">
            <StreamVideo stream={shown.self.stream} mirrored={shown.self.mirrored} className="size-full" self />
          </span>
        )}
        {farewell !== null ? <BubbleFarewell farewell={farewell} language={language} /> : null}
        {farewell !== null || edging > 0 || shown.abnormal === null ? null : <BubbleState state={shown.abnormal} language={language} />}
        {farewell === null && edging === 0 && shown.sharing ? <BubbleShare language={language} /> : null}
      </div>
    </>
  );
}

/**
 * Monté par `call-layer.tsx` en chunk à part, frère de l'écran d'appel : la
 * bulle ne pèse rien tant qu'on ne replie pas l'appel. La sonnerie reprend
 * toujours l'écran plein (`call-overlay.tsx`) ; la FIN d'un appel réduit en bulle
 * se dit sur la vignette puis la résorbe (#24394, `call-reduced-ending.ts`), sauf
 * quand elle propose « Réessayer » ou « Laisser un message » : l'écran de fin la reprend.
 */
/** La bulle se montre pour un appel réduit en bulle, jamais pour la sonnerie ; sa fin, seulement quand elle la tient (`bubbleOwnsEnd`). */
export const bubbleShows = (call: ActiveCall): boolean => {
  if (call.display !== 'bubble' || call.phase.kind === 'incoming') return false;
  return call.phase.kind !== 'ended' || bubbleOwnsEnd(call);
};

/** Dans la conversation de l'appel audio, la vignette s'efface : l'en-tête y porte le compteur (#24161). */
function CallBubbleInPlace({ call, away, held }: { readonly call: ActiveCall; readonly away: boolean; readonly held: boolean }) {
  const inThread = useHiddenInThread(call);
  return <CallBubble call={call} away={away || inThread} held={held} />;
}

export function CallBubbleLayer() {
  const call = useStore(callStore, (state) => state.call);
  const pipOpen = useStore(pipOpenStore, (state) => state.open);
  const held = useStore(bubbleHandoffStore, (state) => state.held);
  if (call === null) return null;
  const holding = held === call.callId;
  if (!holding && !bubbleShows(call)) return null;
  return <CallBubbleInPlace key={call.callId} call={call} away={pipOpen} held={holding} />;
}

export default CallBubbleLayer;
