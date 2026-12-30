import '@/styles/call-button-press.css';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

import { useStore } from 'zustand/react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { CALL_DEVICES_GLYPHS } from '@/components/glyphs-call-devices';
import { CALL_SCREEN_GLYPHS } from '@/components/glyphs-call-screen';
import { meeshyGlassRecipe } from '@/components/kit/meeshy-glass-tone';
import { CallPeerImage, useFormArrival, useHiddenInThread } from '@/components/call-reduced-face';
import { callActions } from '@/lib/calls/call-actions';
import { BUBBLE_INSETS, bubbleOrigin, bubbleSize, isBubbleTap, pillMayCollapse, pillSwipeOutcome, readBubblePlacement, releaseVelocity, writeBubblePlacement, type PointerSample } from '@/lib/calls/call-bubble';
import { browserPreferenceStorage } from '@/lib/calls/call-devices';
import { reducedTitle } from '@/lib/calls/call-header';
import { cachedCallNames } from '@/lib/calls/call-header-names';
import { pipOpenStore, remoteSource } from '@/lib/calls/call-pip';
import { leaveForm } from '@/lib/calls/call-bubble-handoff';
import { bandFaceOpacity, dockFrame, pillDragAxis, pillPullOffset, pillRelease, predictedOffset, pullProgress, rememberBand, UNDOCKED_FRACTION, vignetteFaceOpacity, type Frame } from '@/lib/calls/call-reduced-form';
import { reducedColorKey, reducedLabel } from '@/lib/calls/call-reduced';
import { peerColor } from '@/lib/calls/call-speaker-color';
import { elapsedSeconds, formatCallClock, type ActiveCall } from '@/lib/calls/call-store';
import { LEAVING, useFormSwap, useViewMotion, type ViewMotion } from '@/lib/calls/use-pill-motion';
import { callStatusKey } from '@/lib/calls/call-view';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';

/**
 * **LA PASTILLE DE L'APPEL RÉDUIT** (#6382, #8046, #16664 ; `FloatingCallPillView.swift`) —
 * durée ou état, micro, replier en bulle, raccrocher, toucher pour revenir ; « Arrêter »
 * quand je partage mon écran. Elle ne se montre qu'une fois l'appel réduit : son chunk à
 * lui (`budgets.json` › `call_floating_pill`), que l'écran d'appel charge dès que l'appel
 * vit (`call-screen.tsx`), si bien que réduire ne l'attend pas et que `call_overlay` ne
 * le paie pas.
 *
 * #18223 (P18.2, P18.3, S1.2, S1.8, loi 18.1 ; iOS #18464, Android #18449) — le verre du kit, le liseré à
 * la couleur de l'autre, UNE étiquette « nom · durée » (le nom seul avant l'établissement, la phase dite
 * par la pastille et au lecteur d'écran), « Arrêter » en capsule blanche à encre rouge, et ce que le
 * lecteur d'écran en dit : l'appel en cours, la personne et la durée vivante. La FORME (capsule et ses
 * commandes, ou vignette portrait de P18) attend la décision porteur #17731 : elle n'est pas touchée.
 */

/* La matière de la pastille ordinaire : le verre du kit (loi 18.1), celui des capsules d'enregistrement ; mon partage la remplace par le verre rouge du kit (S1.9) — jamais les deux sur le même élément. */
const PILL_GLASS = meeshyGlassRecipe({ tone: 'deep', density: 'dense' });
const SHARING_SURFACE = 'glass-call-danger';
const HANGUP = 'var(--ios-error-strong)';
const RING_WIDTH = 2;
const PILL_RADIUS = 26;
const CARD_RADIUS = 16;
const PEER_SIZE = 36;

/** La pastille d'état : établi, vert ; sonnerie ou connexion, ambre ; rupture, rouge — le glyphe d'état d'iOS (`CallPillStatus`). */
const PHASE_DOT: Readonly<Record<string, string>> = { connected: 'var(--ios-success)', reconnecting: HANGUP };
const WAITING_DOT = 'var(--ios-warning)';

/** P18.9 — pendant l'image dans l'image du navigateur, l'appel vit dans sa fenêtre : la capsule s'efface (comme la bulle). */
export function CallPill({ call, motion }: { readonly call: ActiveCall; readonly motion?: ViewMotion | undefined }) {
  const floating = useStore(pipOpenStore, (state) => state.open);
  const inThread = useHiddenInThread(call);
  return <CallPillBar call={call} away={floating || inThread} motion={motion} />;
}

function useSecondTick(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const handle = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(handle);
  }, []);
  return now;
}

type PillText = { readonly label: string; readonly spoken: string; readonly clock: string | null };

/** P18.3 — l'étiquette unique ; S1.8 — ce que le lecteur d'écran en dit : « Appel en cours — Awa » (la phase avant l'établissement) et la durée. */
function pillText(call: ActiveCall, language: InterfaceLanguage, now: number): PillText {
  const statusKey = callStatusKey(call);
  const names = cachedCallNames(call);
  const title = reducedTitle({ givenName: names.givenName, groupName: names.groupName, displayName: call.title });
  const status = translate(language, statusKey ?? 'call.bubble.ongoing');
  const clock = statusKey === null ? formatCallClock(elapsedSeconds(call, now)) : null;
  return {
    label: reducedLabel({ title, duration: clock ?? '', connected: clock !== null, unknown: status }),
    spoken: title === null ? status : `${status} — ${title}`,
    clock,
  };
}

function PillIdentity({ call, text, sharing }: { readonly call: ActiveCall; readonly text: PillText; readonly sharing: boolean }) {
  return (
    <>
      {sharing ? (
        <GlyphSvg glyph={CALL_SCREEN_GLYPHS.monitorArrowUp} size={18} />
      ) : (
        <span aria-hidden className="relative shrink-0">
          <CallPeerImage call={call} size={PEER_SIZE} label={call.title} />
          <span className="absolute -bottom-0.5 -end-0.5 size-2.5 rounded-full" style={{ background: PHASE_DOT[call.phase.kind] ?? WAITING_DOT, boxShadow: '0 0 0 2px var(--color-media-backdrop)' }} data-call-pill-phase={call.phase.kind} />
        </span>
      )}
      <span aria-hidden className="max-w-[12rem] truncate text-body font-semibold tabular-nums" data-call-pill-label="">
        {text.label}
      </span>
    </>
  );
}

/** Pendant mon partage, « Arrêter » ; sinon le micro, la bulle et raccrocher — la forme que #17731 tranchera, gardée telle quelle. */
function PillControls({ call, sharing, language, onCollapse }: { readonly onCollapse: () => void; readonly call: ActiveCall; readonly sharing: boolean; readonly language: InterfaceLanguage }) {
  if (sharing)
    return (
      <button
        type="button"
        onClick={callActions.toggleScreen}
        aria-label={translate(language, 'call.screen.stop')}
        className="call-button-press min-h-11 shrink-0 whitespace-nowrap rounded-full px-4 text-body font-bold"
        style={{ background: 'var(--color-on-media)', color: 'var(--ios-error-dark)' }}
        data-call-pill-stop-share=""
      >
        {translate(language, 'call.screen.stopShort')}
      </button>
    );
  return (
    <>
      <button
        type="button"
        onClick={callActions.toggleMic}
        aria-label={translate(language, call.micMuted ? 'call.mic.unmute' : 'call.mic.mute')}
        aria-pressed={call.micMuted}
        className="call-button-press grid size-11 place-items-center rounded-full"
      >
        {call.micMuted ? <GlyphSvg glyph={CALL_SCREEN_GLYPHS.microphoneSlash} size={20} /> : <Glyph name="microphone" size={20} />}
      </button>
      {pillMayCollapse(call) ? (
        <button type="button" onClick={onCollapse} aria-label={translate(language, 'call.bubble.collapse')} className="call-button-press grid size-11 place-items-center rounded-full" data-call-pill-collapse="">
          <GlyphSvg glyph={CALL_DEVICES_GLYPHS.arrowDownRight} size={20} />
        </button>
      ) : null}
      <button type="button" onClick={callActions.hangup} aria-label={translate(language, 'call.hangup')} className="call-button-press grid size-11 place-items-center rounded-full" style={{ background: HANGUP }}>
        <GlyphSvg glyph={CALL_SCREEN_GLYPHS.phoneDisconnect} size={20} />
      </button>
    </>
  );
}

type Pull = { readonly offset: number; readonly progress: number; readonly frame: Frame };

/** La vignette qu'on obtiendrait : juste sous le haut, du côté et au palier retenus. */
function undockedFrame(call: ActiveCall): Frame {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const placement = readBubblePlacement(browserPreferenceStorage());
  const size = bubbleSize(remoteSource(call) === null ? 'portrait' : 'video', placement.tier);
  return { ...bubbleOrigin({ edge: placement.edge, fraction: UNDOCKED_FRACTION }, viewport, BUBBLE_INSETS, size), ...size };
}

/** La capsule repliée laisse son cadre à la bulle, qui en part au lieu de paraître ailleurs d'un coup (#18314). */
function collapseFrom(bar: HTMLElement | null): void {
  if (bar !== null) leaveForm('bubble', bar.getBoundingClientRect());
  callActions.collapse();
}

/** Le bandeau tiré se détache : la vignette se pose juste sous le haut et en part. */
function undock(from: Frame): void {
  const storage = browserPreferenceStorage();
  writeBubblePlacement(storage, { ...readBubblePlacement(storage), fraction: UNDOCKED_FRACTION });
  leaveForm('bubble', from);
  impact('light');
  callActions.collapse();
}

/**
 * Le glissé de la capsule se lit une fois, à son départ (`pillDragAxis`) : vers le bas il TIRE la vignette hors du
 * bandeau, résistant, et ne la détache qu'à force (#24365) ; de côté il la replie en bulle quand elle le peut
 * (`pillMayCollapse`). Il n'est jamais le toucher qui rouvre l'appel.
 */
function usePillGestures(call: ActiveCall, bar: RefObject<HTMLDivElement | null>) {
  const mayCollapse = pillMayCollapse(call);
  const from = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const axis = useRef<'pull' | 'swipe' | null>(null);
  const trail = useRef<readonly PointerSample[]>([]);
  const gestured = useRef(false);
  const [pull, setPull] = useState<Pull | null>(null);

  const pulled = (dy: number): Pull | null => {
    const element = bar.current;
    const offset = pillPullOffset(dy);
    if (element === null || offset === 0) return null;
    const progress = pullProgress(offset);
    return { offset, progress, frame: dockFrame(element.getBoundingClientRect(), undockedFrame(call), progress) };
  };
  const reset = () => {
    from.current = null;
    axis.current = null;
    setPull(null);
  };

  return {
    pull,
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      from.current = { x: event.clientX, y: event.clientY };
      axis.current = null;
      gestured.current = false;
      trail.current = [{ x: event.clientX, y: event.clientY, t: event.timeStamp }];
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      const start = from.current;
      if (start === null) return;
      const moved = { x: event.clientX - start.x, y: event.clientY - start.y };
      trail.current = [...trail.current.slice(-5), { x: event.clientX, y: event.clientY, t: event.timeStamp }];
      if (axis.current === null) {
        if (isBubbleTap(moved)) return;
        axis.current = pillDragAxis(moved);
        if (axis.current === 'pull' && mayCollapse) event.currentTarget.setPointerCapture?.(event.pointerId);
      }
      if (axis.current === 'pull' && mayCollapse) setPull(pulled(moved.y));
    },
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
      const start = from.current;
      const read = axis.current;
      reset();
      if (start === null) return;
      const moved = { x: event.clientX - start.x, y: event.clientY - start.y };
      if ((read ?? pillDragAxis(moved)) === 'pull') {
        if (isBubbleTap(moved)) return;
        gestured.current = true;
        const predicted = predictedOffset(moved.y, releaseVelocity([...trail.current, { x: event.clientX, y: event.clientY, t: event.timeStamp }]).y);
        const release = mayCollapse && pillRelease({ translation: moved.y, predicted }) === 'undock' ? pulled(moved.y) : null;
        if (release !== null) undock(release.frame);
        return;
      }
      const outcome = pillSwipeOutcome({ travelled: moved.x, mayCollapse });
      if (outcome === 'tap') return;
      gestured.current = true;
      if (outcome === 'collapse') collapseFrom(bar.current);
    },
    onPointerCancel: reset,
    /* L'équivalent clavier du tirage : flèche bas sur le bandeau. */
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      const element = bar.current;
      if (event.key !== 'ArrowDown' || !mayCollapse || element === null) return;
      event.preventDefault();
      undock(element.getBoundingClientRect());
    },
    expand: () => {
      if (gestured.current) {
        gestured.current = false;
        return;
      }
      callActions.expand();
    },
  };
}

/** La forme entre le bandeau et la vignette, sous le doigt : l'image de l'autre, qui grandit jusqu'à son cadre. */
function PullFace({ call, pull, label }: { readonly call: ActiveCall; readonly pull: Pull; readonly label: string }) {
  const { frame, progress } = pull;
  return (
    <div
      aria-hidden
      className={`pointer-events-none fixed z-[190] grid place-items-center overflow-hidden ${PILL_GLASS.className}`}
      {...PILL_GLASS.attributes}
      style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height, borderRadius: PILL_RADIUS + (CARD_RADIUS - PILL_RADIUS) * progress, color: 'var(--color-on-media)' }}
      data-call-pill-pull={progress.toFixed(2)}
    >
      <span style={{ opacity: bandFaceOpacity(1 - progress) }} className="absolute max-w-full truncate px-3 text-body font-semibold">
        {label}
      </span>
      <span style={{ opacity: vignetteFaceOpacity(1 - progress) }}>
        <CallPeerImage call={call} size={Math.round(Math.min(frame.width, frame.height) * 0.6)} label={call.title} />
      </span>
    </div>
  );
}

/**
 * Effacé (image dans l'image, conversation de l'appel audio), le bandeau est aussi `hidden` une fois son fondu fini :
 * l'arrivée qui le joue en opacité (`useViewMotion`, `useFormArrival`) passe au-dessus de son style, et le montrerait
 * le temps de son mouvement là où rien ne doit se voir (#24161). Revenu, il est visible dès la première image.
 */
const awayVisibility = (away: boolean, pulling: boolean): { readonly visibility?: 'hidden'; readonly transition: string } => {
  if (pulling) return { transition: 'none' };
  return away ? { visibility: 'hidden', transition: 'opacity 200ms ease-out, visibility 0s linear 200ms' } : { transition: 'opacity 200ms ease-out' };
};

export function CallPillBar({ call, away, motion }: { readonly call: ActiveCall; readonly away: boolean; readonly motion?: ViewMotion | undefined }) {
  const language = currentInterfaceLanguage();
  const text = pillText(call, language, useSecondTick());
  const sharing = call.screenSharing;
  const ids = useId();
  const colorKey = sharing ? null : reducedColorKey({ peerId: call.peerKey, peerName: call.title });
  const bar = useRef<HTMLDivElement>(null);
  useViewMotion(bar, motion);
  useFormSwap(bar, sharing);
  useFormArrival(bar, 'pill', call.callId);
  useLayoutEffect(() => {
    if (bar.current !== null) rememberBand({ width: bar.current.offsetWidth, height: bar.current.offsetHeight });
  });
  const { expand, pull, ...gestures } = usePillGestures(call, bar);
  return (
    <>
    {pull === null ? null : <PullFace call={call} pull={pull} label={text.label} />}
    <div
      ref={bar}
      className={`fixed left-1/2 z-[190] flex -translate-x-1/2 items-center gap-1 rounded-full py-1 ps-1 pe-1 ${sharing ? SHARING_SURFACE : PILL_GLASS.className}`}
      {...(sharing ? {} : PILL_GLASS.attributes)}
      style={{ color: 'var(--color-on-media)', top: 'calc(env(safe-area-inset-top) + 0.5rem)', touchAction: 'none', opacity: away || pull !== null ? 0 : 1, ...awayVisibility(away, pull !== null) }}
      aria-hidden={away ? true : undefined}
      inert={away}
      {...gestures}
      onDragStart={(event) => event.preventDefault()}
      data-call-pill-bar=""
      data-call-pill-sharing={sharing ? '' : undefined}
      {...(motion?.leaving ? LEAVING : {})}
    >
      {colorKey === null ? null : <span aria-hidden className="pointer-events-none absolute inset-0 rounded-full" style={{ boxShadow: `inset 0 0 0 ${RING_WIDTH}px ${peerColor(call)}` }} data-call-pill-ring="" />}
      <button
        type="button"
        onClick={expand}
        aria-label={translate(language, 'call.expand')}
        aria-describedby={text.clock === null ? `${ids}s` : `${ids}s ${ids}c`}
        className="flex min-h-11 min-w-0 items-center gap-2 rounded-full px-2"
        data-call-pill-expand=""
      >
        <PillIdentity call={call} text={text} sharing={sharing} />
      </button>
      <span id={`${ids}s`} className="sr-only" data-call-pill-spoken="">
        {text.spoken}
      </span>
      {text.clock === null ? null : (
        <span id={`${ids}c`} role="timer" className="sr-only" data-call-pill-clock="">
          {text.clock}
        </span>
      )}
      <PillControls onCollapse={() => collapseFrom(bar.current)} call={call} sharing={sharing} language={language} />
    </div>
    </>
  );
}
