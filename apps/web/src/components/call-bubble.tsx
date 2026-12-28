import '@/styles/call-button-press.css';
import '@/styles/kit-motion.css';
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { useStore } from 'zustand/react';

import { GlyphSvg } from '@/components/glyph';
import { CALL_BUBBLE_GLYPHS } from '@/components/glyphs-call-bubble';
import { CallEdgePillFace } from '@/components/call-edge-pill';
import { useFormArrival, useHiddenInThread } from '@/components/call-reduced-face';
import { PeerAvatar } from '@/components/peer-avatar';
import { StreamVideo } from '@/components/call-media-elements';
import { MeeshyGlass, meeshyGlassRecipe } from '@/components/kit/meeshy-glass-tone';
import { callActions } from '@/lib/calls/call-actions';
import { BUBBLE_INSETS, bubbleOrigin, BUBBLE_SETTLE_TRANSITION, bubbleSize, bubbleTranslate, fittingTier, type BubblePlacement, type BubbleTier, type Size } from '@/lib/calls/call-bubble';
import { cornersRadius, edgeTranslate, pillSignalStrength } from '@/lib/calls/call-edge-pill';
import { reducedTitle } from '@/lib/calls/call-header';
import { cachedCallNames } from '@/lib/calls/call-header-names';
import { pipOpenStore, remoteSource } from '@/lib/calls/call-pip';
import { bubbleHandoffStore } from '@/lib/calls/call-bubble-handoff';
import { bandFaceOpacity } from '@/lib/calls/call-reduced-form';
import { reducedFrameOf, type ReducedState } from '@/lib/calls/call-reduced-frame';
import { CALL_STATE_ICON_KEY } from '@/lib/calls/call-state-icon';
import { peerColor } from '@/lib/calls/call-speaker-color';
import { bubbleOwnsEnd, ENDING_HOLD_MS, endingExit, endingFarewell, type EndingFarewell } from '@/lib/calls/call-reduced-ending';
import { callStore, type ActiveCall } from '@/lib/calls/call-store';
import { translateCallControls } from '@/lib/i18n-call-controls-catalog';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { useBubbleGestures } from '@/lib/calls/use-bubble-gestures';
import { useBubblePlacement } from '@/lib/calls/use-bubble-placement';
import { impact } from '@/lib/view/haptics';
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
/** Le fondu qui efface la bulle pendant l'image dans l'image (P18.9) : la transformation et l'opacité seules ; « Réduire les animations » garde ce fondu court. */
const DOCK_RADIUS = 24;
const AWAY_FADE = 'opacity 200ms ease-out';
const AVATAR: Readonly<Record<BubbleTier, number>> = { small: 48, medium: 60, large: 72 };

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
  useLayoutEffect(() => {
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

type Gestures = ReturnType<typeof useBubbleGestures>;
type BubbleExit = ReturnType<typeof endingExit>;

/** Où et comment la vignette se dessine : la pilule qui se forme, le bandeau qui s'approche, ou sa place. */
function bubbleStyle({ gestures, origin, size, edge, away, leaving, exit }: {
  readonly gestures: Gestures;
  readonly origin: { readonly left: number; readonly top: number };
  readonly size: Size;
  readonly edge: BubblePlacement['edge'];
  readonly away: boolean;
  readonly leaving: boolean;
  readonly exit: BubbleExit;
}): CSSProperties {
  const { pose, morph, held2d, pinch, drag, morphFrom, onEdge } = gestures;
  return {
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
    ...(onEdge ? {} : { boxShadow: 'var(--call-frame-edge)' }),
    translate: pose !== null ? edgeTranslate(pose.frame) : morph === null ? bubbleTranslate({ origin, drag: held2d }) : bubbleTranslate({ origin: morph, drag: null }),
    color: 'var(--color-on-media)',
    transform: leaving ? `scale(${exit.scale})` : pinch === null ? undefined : `scale(${Math.min(1.6, Math.max(0.6, pinch))})`,
    transformOrigin: leaving ? exit.origin : morphFrom !== null ? 'center' : edge === 'left' ? 'left center' : 'right center',
    transition: leaving ? `transform ${exit.ms}ms ${exit.easing}, opacity ${exit.ms}ms ${exit.easing}` : drag !== null || pinch !== null ? 'none' : morphFrom !== null || onEdge ? AWAY_FADE : `${BUBBLE_SETTLE_TRANSITION}, ${AWAY_FADE}`,
    touchAction: 'none',
    opacity: away || leaving ? exit.opacity : 1,
  };
}

/** Le corps touchable : l'autre (sa vidéo, sinon son portrait), qui porte tous les gestes. */
function BubbleBody({ call, gestures, tier, title, ending, language, faceId }: {
  readonly call: ActiveCall;
  readonly gestures: Gestures;
  readonly tier: BubbleTier;
  readonly title: string;
  readonly ending: boolean;
  readonly language: InterfaceLanguage;
  readonly faceId: string;
}) {
  const hintId = useId();
  const source = remoteSource(call);
  /* Jamais de vignette vide (#24401) : l'avatar tient la place tant que la première image de CE flux n'est pas là — et de nouveau quand l'image s'en va. */
  const [painted, setPainted] = useState<MediaStream | null>(null);
  const shownStream = source?.stream ?? null;
  useEffect(() => {
    if (shownStream === null) setPainted(null);
  }, [shownStream]);
  const waiting = source === null || painted !== source.stream;
  const { handlers, onEdge, vignetteShows } = gestures;
  return (
    <button
      type="button"
      aria-label={translate(language, 'call.expand')}
      aria-describedby={onEdge && !ending ? `${faceId} ${hintId}` : hintId}
      onPointerDown={handlers.onPointerDown}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.onPointerUp}
      onPointerCancel={handlers.onPointerUp}
      onDragStart={(event) => event.preventDefault()}
      onClick={handlers.onClick}
      onKeyDown={handlers.onKeyDown}
      inert={ending}
      className="relative grid min-h-0 flex-1 cursor-grab place-items-center"
      data-call-bubble-body=""
      style={vignetteShows === 1 ? undefined : { opacity: vignetteShows }}
    >
      {waiting ? <PeerAvatar presenceKey={call.peerKey ?? undefined} initials={initialsOf(call.title)} color={peerColor(call)} size={AVATAR[tier]} {...(call.avatar === null ? {} : { src: call.avatar })} /> : null}
      {source === null ? null : (
        <StreamVideo stream={source.stream} mirrored={source.mirrored} fit={source.fit} className={`absolute inset-0 size-full${waiting ? ' opacity-0' : ''}`} label={title} onFirstFrame={() => setPainted(source.stream)} />
      )}
      <span id={hintId} className="sr-only">
        {onEdge ? translateCallControls(language, 'callControls.edge.pillHint') : `${translate(language, 'call.bubble.moveHint')}. ${translate(language, 'call.bubble.resizeHint')}. ${translateCallControls(language, 'callControls.edge.stowHint')}`}
      </span>
    </button>
  );
}

/** Ce qui se pose SUR l'image : le nom du bandeau qui s'approche, la face de la pilule, ma caméra, les états et la fin. */
function BubbleOverlays({ call, gestures, title, farewell, language, faceId }: {
  readonly call: ActiveCall;
  readonly gestures: Gestures;
  readonly title: string;
  readonly farewell: EndingFarewell | null;
  readonly language: InterfaceLanguage;
  readonly faceId: string;
}) {
  const { docking, edging } = gestures;
  const shown = reducedFrameOf(call);
  return (
    <>
      {docking === 0 ? null : (
        <span aria-hidden className="pointer-events-none absolute inset-0 z-20 grid place-content-center truncate px-3 text-center text-body font-semibold" style={{ opacity: bandFaceOpacity(docking) }} data-call-bubble-docking={docking.toFixed(2)}>
          {title}
        </span>
      )}
      {edging === 0 || farewell !== null ? null : <CallEdgePillFace id={faceId} call={call} signal={pillSignalStrength({ level: call.quality?.level ?? null, phase: call.phase.kind })} language={language} opacity={edging} />}
      {shown.self === null || docking > 0 || edging > 0 ? null : (
        <span aria-hidden="true" className="pointer-events-none absolute bottom-1 end-1 z-10 aspect-[3/4] w-[34%] call-frame-edge overflow-hidden rounded-chip" data-call-bubble-self="">
          <StreamVideo stream={shown.self.stream} mirrored={shown.self.mirrored} className="size-full" self />
        </span>
      )}
      {farewell !== null ? <BubbleFarewell farewell={farewell} language={language} /> : null}
      {farewell !== null || edging > 0 || shown.abnormal === null ? null : <BubbleState state={shown.abnormal} language={language} />}
      {farewell === null && edging === 0 && shown.sharing ? <BubbleShare language={language} /> : null}
    </>
  );
}

export function CallBubble({ call, away = false, held = false }: { readonly call: ActiveCall; readonly away?: boolean; readonly held?: boolean }) {
  const language = currentInterfaceLanguage();
  const faceId = useId();
  const viewport = useViewport();
  const { placement, place } = useBubblePlacement();
  const frame = useRef<HTMLDivElement | null>(null);
  useTopLayer(frame, !held);
  useFormArrival(frame, 'bubble', call.callId);
  const farewell = endingFarewell(call);
  const exit = endingExit({ edge: placement.edge, reduce: prefersReducedMotion() });
  const { leaving, gone } = useFarewellExit(farewell !== null, exit.ms);
  const kind = remoteSource(call) === null ? 'portrait' : 'video';
  const tier = fittingTier(placement.tier, viewport, BUBBLE_INSETS, (candidate) => bubbleSize(kind, candidate));
  const size = bubbleSize(kind, tier);
  const origin = bubbleOrigin(placement, viewport, BUBBLE_INSETS, size);
  const gestures = useBubbleGestures({ frame, held, ending: farewell !== null, placement, place, viewport, tier, size, origin });
  const { onEdge, edging } = gestures;
  /* Le nom que le lecteur d'écran entend : le nom donné (#17341), sinon le nom d'affichage — celui de la pastille. Rien ne l'écrit (#24128). */
  const names = cachedCallNames(call);
  const title = reducedTitle({ givenName: names.givenName, groupName: names.groupName, displayName: call.title }) ?? call.title;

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
        style={bubbleStyle({ gestures, origin, size, edge: placement.edge, away, leaving, exit })}
        aria-hidden={away || held ? true : undefined}
        inert={away || held}
        onWheel={farewell === null ? gestures.onWheel : undefined}
        data-call-bubble={placement.edge}
        data-call-bubble-size={tier}
        data-call-edge-pill={onEdge ? placement.edge : undefined}
        data-call-edge-morph={edging > 0 && edging < 1 ? edging.toFixed(2) : undefined}
      >
        <BubbleBody call={call} gestures={gestures} tier={tier} title={title} ending={farewell !== null} language={language} faceId={faceId} />
        <BubbleOverlays call={call} gestures={gestures} title={title} farewell={farewell} language={language} faceId={faceId} />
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
