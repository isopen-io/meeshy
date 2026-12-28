import '@/styles/call-button-press.css';
import { lazy, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { useStore } from 'zustand/react';

import { StreamVideo } from '@/components/call-media-elements';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { CALL_SCREEN_GLYPHS } from '@/components/glyphs-call-screen';
import { CALL_VIEW_GLYPHS } from '@/components/glyphs-call-view';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { meeshyMotionRecipe } from '@/components/kit/meeshy-motion';
import { OptionalChunk } from '@/components/optional-chunk';
import { PeerAvatar } from '@/components/peer-avatar';
import { callActions } from '@/lib/calls/call-actions';
import { bannerHandoffStore, holdBanner, leaveBanner, leaveForm, releaseBannerHold } from '@/lib/calls/call-bubble-handoff';
import {
  BANNER_CORNER_RADIUS,
  bannerAnswerLanding,
  bannerClip,
  bannerDragOffset,
  bannerDragOutcome,
  bannerPredicted,
  bannerReleasedClip,
  bannerShownControls,
  bannerStretch,
  bannerStretchInsets,
  bannerStretchRoom,
  type BannerControl,
} from '@/lib/calls/call-incoming-banner';
import { personTint } from '@/lib/calls/call-speaker-color';
import { expandIncomingForm, type ActiveCall } from '@/lib/calls/call-store';
import { callStatusKey } from '@/lib/calls/call-view';
import { cameraDenied, hasLiveVideo, incomingAcceptOptions, type IncomingChoice } from '@/lib/calls/incoming-self-preview';
import { setVideoEffects, VIDEO_PRESET_CATALOG, videoEffectsStore, type VideoPreset } from '@/lib/calls/video-effects';
import { loadCallStudioCatalog, translateCallStudio } from '@/lib/i18n-call-studio-catalog';
import { translateCallControls } from '@/lib/i18n-call-controls-catalog';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { impact } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

/**
 * **LA GRANDE BANNIÈRE D'UN APPEL ENTRANT AU PREMIER PLAN** (#23184, jumelle de #23183 iOS —
 * `CallInAppBannerView.swift` — et de #23185 Android) : l'aperçu de l'appelant (sa vidéo, sinon son avatar),
 * son nom et l'état, puis les contrôles de la loi `call-incoming-banner.ts` ; l'écran d'en dessous reste
 * utilisable. Avant le décroché, micro et caméra sont des CHOIX locaux : rien ne part avant la réponse.
 *
 * - Toucher l'aperçu ouvre le plein écran SANS décrocher (#26272), micro et caméra choisis gardés.
 * - « Répondre » décroche ET réduit l'appel : ma vidéo part ⇒ vignette, qui PART du cadre de la carte
 *   (#24401, `CallBannerAnswerMorph` d'iOS) ; audio ou caméra coupée ⇒ bandeau (#26271) ; la carte reste, muette, jusqu'à ce que la vignette en soit partie, puis
 *   son verre s'efface ;
 * - la poignée (et le corps de la carte) tirée vers le bas ÉTIRE la carte vers le plein écran (#24324 ; la surface
 *   grandit une fois, seule sa découpe suit le doigt) et décroche au lâcher, d'où l'écran d'appel part ; vers le haut
 *   elle RANGE l'appel
 *   dans le bandeau réduit sans raccrocher ni refuser — il sonne encore, le toucher ramène la bannière ;
 * - Échap, ou la poignée au clavier, range l'appel ; « Réduire les animations » : la carte paraît en fondu, sans
 *   glisser, et ne suit pas le doigt.
 * Son propre chunk (`call_incoming_banner`) : `call_engine` est à son plafond, et l'appel qui ne sonne jamais ici
 * n'en paie que l'`import()`.
 */

const INK = 'var(--color-on-media)';
const INK_2 = 'var(--color-on-media-3)';
const PREVIEW = { width: 76, height: 104 } as const;
/** Le voile de la vidéo qui tapisse la carte : le noir à 30 % d'iOS (`MeeshyOpacity.medium`). */
const BACKDROP_VEIL = 'color-mix(in srgb, var(--color-media-backdrop) 30%, transparent)';

/* Le refus avec message : la même feuille que l'écran d'appel, dans son relais (chunk à part, chargé au toucher). */
const DeclineSheet = lazy(() => import('./call-decline-relay').then((relay) => relay.loadConnectedCallDeclineSheet()));

const screenGlyph = (name: keyof typeof CALL_SCREEN_GLYPHS, size: number): ReactNode => <GlyphSvg glyph={CALL_SCREEN_GLYPHS[name]} size={size} />;

type Tray = 'filters' | 'replies' | null;

/**
 * L'étage ne passe en modale qu'au-dessus d'une modale étrangère (`use-call-presentation.ts`) : la bannière qu'il porte
 * en modale sonne donc sur un écran COUVERT, sous lequel un appel réduit se peindrait vivant et invisible (#25914).
 */
const stageRaisedOverModal = (element: Element | null): boolean => {
  try {
    return element?.closest('dialog')?.matches(':modal') === true;
  } catch {
    return false;
  }
};

function Preview({ call }: { readonly call: ActiveCall }) {
  const playing = hasLiveVideo(call.preview);
  return (
    <div aria-hidden="true" className="relative grid place-items-center call-frame-edge overflow-hidden rounded-card" style={{ ...PREVIEW, background: 'var(--color-scrim-soft)' }} data-call-banner-preview="">
      {playing && call.preview !== null ? (
        <StreamVideo stream={call.preview} mirrored={false} className="size-full" />
      ) : (
        <PeerAvatar presenceKey={call.peerKey ?? undefined} initials={initialsOf(call.title)} color={personTint(call.peerKey ?? undefined, call.title)} size={64} {...(call.avatar === null ? {} : { src: call.avatar })} />
      )}
    </div>
  );
}

function statusLine(call: ActiveCall, language: InterfaceLanguage): string {
  if (call.invitedBy !== null && call.callerName !== null)
    return translateCallControls(language, 'callControls.incomingInvite', {
      name: call.callerName,
    });
  if (call.isGroup && call.callerName !== null)
    return translate(language, 'call.incoming.group', {
      caller: call.callerName,
    });
  return translate(language, callStatusKey(call) ?? 'call.incoming.title.audio');
}

/** Les ambiances de ma caméra, avant de décrocher : celles du mode Effets, posées dans le même magasin que le moteur lit à l'ouverture de la caméra. */
function FilterTray({ language, onClose }: { readonly language: InterfaceLanguage; readonly onClose: () => void }) {
  const preset = useStore(videoEffectsStore, (state) => state.effects.preset);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void loadCallStudioCatalog(language).then(
      () => alive && setReady(true),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [language]);
  const label = translateCallControls(language, 'callControls.banner.filter');
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2" data-call-banner-filters="">
      <MeeshyGlassButton label={translate(language, 'call.effects.close')} glyph={<Glyph name="x" size={20} />} onPress={onClose} size={44} data={{ 'data-call-banner-control': 'filter-close' }} />
      <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto py-1" style={{ scrollbarWidth: 'none' }}>
        {ready
          ? VIDEO_PRESET_CATALOG.map((entry: VideoPreset) => (
              <button
                key={entry}
                type="button"
                aria-pressed={preset === entry}
                onClick={() => {
                  impact('light');
                  setVideoEffects({ preset: entry });
                }}
                className="call-button-press min-h-11 shrink-0 rounded-full px-4 text-body font-semibold"
                style={{
                  background: preset === entry ? INK : 'var(--color-media-fill)',
                  color: preset === entry ? 'var(--color-media-backdrop)' : INK,
                }}
                data-call-banner-look={entry}
              >
                {translateCallStudio(language, `callStudio.preset.${entry}`)}
              </button>
            ))
          : null}
      </div>
    </div>
  );
}

/**
 * La vidéo de l'appelant tapisse la carte (`CallPreviewBackdrop` d'iOS), voilée pour que le nom et les contrôles
 * restent lisibles : tirée vers le bas, la carte agrandie la découvre de plus en plus (#24324).
 */
function PreviewBackdrop({ call }: { readonly call: ActiveCall }) {
  if (call.preview === null || !hasLiveVideo(call.preview)) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" style={{ borderRadius: 'inherit' }} data-call-banner-backdrop="">
      <StreamVideo stream={call.preview} mirrored={false} className="size-full" />
      <div className="absolute inset-0" style={{ background: BACKDROP_VEIL }} data-call-banner-veil="" />
    </div>
  );
}

type Drag = {
  readonly y: number;
  readonly at: number;
  readonly last: { readonly y: number; readonly at: number };
  readonly captured: boolean;
};

/** En deçà, une pression reste un toucher : la poignée garde son clic (« ranger »). */
const TAP_SLOP = 8;

/** Les marges de la carte au repos (`inset-x-3`, `top + 0.5rem`, `px-3 pt-3`) : elles s'effacent en grandissant. */
const SIDE_MARGIN = 12;
const TOP_MARGIN = 8;
const PADDING = 12;
/** La largeur maximale de la carte (`max-w-[35rem]`) : au-delà, elle ne s'élargit pas. */
const MAX_WIDTH = 560;

/** La forme de la surface au départ d'un tirage : mesurée UNE fois, la hauteur ne se repose plus à chaque image. */
type Grown = { readonly rest: number; readonly room: number; readonly side: number };
type Pull = Grown & { readonly stretch: number };

const insetsOf = ({ stretch, room, side }: Pull) => bannerStretchInsets({ stretch, room, side, top: TOP_MARGIN });

const measureGrown = (surface: HTMLElement): Grown => {
  const box = surface.getBoundingClientRect();
  return { rest: box.height, room: bannerStretchRoom(window.innerHeight, box.bottom), side: Math.max(0, Math.min(SIDE_MARGIN, (Math.min(MAX_WIDTH, window.innerWidth) - box.width) / 2)) };
};

/**
 * La surface agrandie et découpée : sa hauteur est celle de la carte plus toute la place sous elle, et seule la
 * DÉCOUPE suit le doigt — aucune mise en page par image. Le contenu reste où il était (les marges reprises en
 * remplissage).
 */
const grownStyle = (pull: Pull): CSSProperties => ({
  height: pull.rest + TOP_MARGIN + pull.room,
  marginTop: -TOP_MARGIN,
  marginInline: -pull.side,
  paddingTop: PADDING + TOP_MARGIN,
  paddingInline: PADDING + pull.side,
  clipPath: bannerClip(insetsOf(pull)),
});

/**
 * Le glissé de la carte : sa course et sa vitesse au lâcher, jamais sur un contrôle (le toucher y reste un toucher).
 * Le pointeur n'est capturé qu'au-delà de `TAP_SLOP` : capturé dès la pression, le clic partirait au cadre (cible
 * commune de la pression et du lâcher) et toucher la poignée ne la rangerait plus. Vers le haut la carte suit,
 * vers le bas elle s'étire (#24324).
 */
function useBannerDrag({ frame, handle, onOpen, onStow }: { readonly frame: RefObject<HTMLElement | null>; readonly handle: RefObject<HTMLElement | null>; readonly onOpen: () => void; readonly onStow: () => void }) {
  const [offset, setOffset] = useState(0);
  const [pull, setPull] = useState<Pull | null>(null);
  const drag = useRef<Drag | null>(null);
  const grown = useRef<Grown | null>(null);
  const settling = useRef<readonly Animation[]>([]);
  const surface = (): HTMLElement | null => (frame.current?.firstElementChild as HTMLElement | null) ?? null;
  const release = (): void => {
    grown.current = null;
    setPull(null);
  };
  const stopSettling = (): void => {
    settling.current.forEach((animation) => animation.cancel());
    settling.current = [];
  };
  /** Lâchée sans conclure : la découpe et la poignée reviennent au ressort, puis la surface reprend sa taille. */
  const settle = (): void => {
    const element = surface();
    if (pull === null || element === null || typeof element.animate !== 'function') return release();
    const recipe = meeshyMotionRecipe('morph', false);
    const timing = { duration: recipe.durationMs, easing: recipe.easing, fill: 'forwards' as const };
    const animations = [
      element.animate([{ clipPath: bannerClip(insetsOf(pull)) }, { clipPath: bannerClip(insetsOf({ ...pull, stretch: 0 })) }], timing),
      ...(handle.current === null ? [] : [handle.current.animate([{ transform: `translateY(${pull.stretch}px)` }, { transform: 'translateY(0px)' }], timing)]),
    ];
    settling.current = animations;
    Promise.all(animations.map((animation) => animation.finished)).then(release, () => undefined);
  };
  /* La dernière image tenue ne se lâche qu'une fois la surface revenue à sa taille : annulée avant, la découpe étirée reparaîtrait le temps d'une image. */
  useLayoutEffect(() => {
    if (pull === null) stopSettling();
  }, [pull === null]);
  const onPointerDown = (event: PointerEvent<HTMLElement>): void => {
    const target = event.target as HTMLElement;
    /* La poignée et l'aperçu sont des boutons qui se tirent AUSSI : un toucher les active, un glissé emmène la carte. */
    if (target.closest('button, input, textarea, a') !== null && target.closest('[data-call-banner-handle], [data-call-banner-expand]') === null) return;
    stopSettling();
    drag.current = {
      y: event.clientY,
      at: event.timeStamp,
      last: { y: event.clientY, at: event.timeStamp },
      captured: false,
    };
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>): void => {
    const current = drag.current;
    if (current === null) return;
    const captures = !current.captured && Math.abs(event.clientY - current.y) > TAP_SLOP;
    if (captures) event.currentTarget.setPointerCapture?.(event.pointerId);
    const captured = current.captured || captures;
    drag.current = {
      ...current,
      last: { y: event.clientY, at: event.timeStamp },
      captured,
    };
    if (prefersReducedMotion() || !captured) return;
    const dy = event.clientY - current.y;
    const element = surface();
    if (dy > 0 && grown.current === null && element !== null) grown.current = measureGrown(element);
    setOffset(bannerDragOffset(dy));
    const shape = grown.current;
    setPull(shape === null ? null : { ...shape, stretch: bannerStretch(dy, shape.room) });
  };
  /** L'écran d'appel part du cadre où le doigt a laissé la carte : elle reste étirée jusqu'à ce qu'il la recouvre. */
  const handOff = (): void => {
    const element = surface();
    if (element === null || pull === null) return;
    leaveBanner(bannerReleasedClip(element.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }, insetsOf(pull)));
  };
  const finish = (event: PointerEvent<HTMLElement>, cancelled: boolean): void => {
    const current = drag.current;
    drag.current = null;
    setOffset(0);
    if (current === null) return;
    if (cancelled) return settle();
    const translation = event.clientY - current.y;
    const span = Math.max(event.timeStamp - current.last.at, 1);
    const velocity = ((event.clientY - current.last.y) / span) * 1000;
    const outcome = bannerDragOutcome(translation, bannerPredicted(translation, velocity));
    if (outcome === 'open') {
      handOff();
      return onOpen();
    }
    if (outcome === 'stow') {
      release();
      return onStow();
    }
    settle();
  };
  return {
    offset,
    pull,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (event: PointerEvent<HTMLElement>) => finish(event, false),
      onPointerCancel: (event: PointerEvent<HTMLElement>) => finish(event, true),
    },
  };
}

/** Paraît en glissant depuis le bord haut ; en fondu seul sous « Réduire les animations ». */
function useArrival(card: { readonly current: HTMLElement | null }): void {
  useLayoutEffect(() => {
    const reduced = prefersReducedMotion();
    const recipe = meeshyMotionRecipe('rise', reduced);
    card.current?.animate?.(
      reduced
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: 'translateY(-110%)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
      { duration: recipe.durationMs, easing: recipe.easing },
    );
  }, []);
}

/** Le cadre de la carte, laissé à la vignette qui la remplace (`leaveForm`, `takeForm`) ; décroché au bandeau, rien ne relève, comme sur iOS. */
function handToVignette(card: HTMLElement | null, call: ActiveCall): void {
  if (card === null || call.callId === null) return;
  const { left, top, width, height } = card.getBoundingClientRect();
  leaveForm('bubble', { left, top, width, height }, Date.now(), call.callId);
  holdBanner(call);
}

/** La caméra que le navigateur refuse déjà ne partira pas : la forme du décroché le sait avant le toucher (#26271). */
function useCameraRefusal(video: boolean): { readonly current: boolean } {
  const refused = useRef(false);
  useEffect(() => {
    if (video)
      void cameraDenied().then((denied) => {
        refused.current = denied;
      });
  }, [video]);
  return refused;
}

/** La forme partie, le verre de la carte se fond sous elle, puis la carte se démonte. */
function useHandedFade(card: { readonly current: HTMLElement | null }, arrived: boolean): void {
  useLayoutEffect(() => {
    if (!arrived) return;
    const surface = card.current?.firstElementChild;
    if (!(surface instanceof HTMLElement) || typeof surface.animate !== 'function') return releaseBannerHold();
    const recipe = meeshyMotionRecipe('morph', prefersReducedMotion());
    const fade = surface.animate([{ opacity: 1 }, { opacity: 0 }], { duration: recipe.durationMs, easing: recipe.easing, fill: 'forwards' });
    fade.finished.then(releaseBannerHold, releaseBannerHold);
  }, [arrived]);
}

export default function CallIncomingBanner({ call, screenCovered }: { readonly call: ActiveCall; readonly screenCovered?: () => boolean }) {
  const language = currentInterfaceLanguage();
  const video = call.media === 'video';
  const [choice, setChoice] = useState<IncomingChoice>({
    micOn: !call.micMuted,
    cameraOn: video,
  });
  const [tray, setTray] = useState<Tray>(null);
  const [answered, setAnswered] = useState(false);
  const cameraRefused = useCameraRefusal(video);
  const card = useRef<HTMLDivElement>(null);
  useArrival(card);
  const handed = useStore(bannerHandoffStore, (state) => state.held !== null && state.held.call.callId === call.callId);
  const arrived = useStore(bannerHandoffStore, (state) => state.held !== null && state.held.call.callId === call.callId && state.held.arrived);
  useHandedFade(card, arrived);
  useEffect(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) card.current?.focus({ preventScroll: true });
  }, []);

  const stow = (): void => {
    if (answered) return;
    impact('light');
    /* La pastille de la sonnerie rangée porte le micro du magasin : le choix fait ici la suit, un seul choix jusqu'au décroché (#25889). */
    if (choice.micOn === call.micMuted) callActions.toggleMic();
    callActions.minimize();
  };
  const answer = (full: boolean): void => {
    if (answered) return;
    setAnswered(true);
    impact('medium');
    const landing = full ? 'full' : bannerAnswerLanding({ isVideo: video, choice, cameraRefused: cameraRefused.current, screenCovered: screenCovered?.() ?? stageRaisedOverModal(card.current) });
    /* Le cadre se relève AVANT le décroché : la sonnerie finie, la carte n'est plus rendue que par la relève. */
    if (landing === 'bubble') handToVignette(card.current, call);
    callActions.accept(incomingAcceptOptions(choice));
    if (landing === 'full') return;
    if (landing === 'bubble') callActions.collapse();
    else callActions.dock();
  };
  const decline = (): void => {
    if (answered) return;
    setAnswered(true);
    impact('medium');
    callActions.decline();
  };
  /** Toucher l'aperçu : le plein écran grandit depuis le cadre de la carte, l'appel sonne toujours. */
  const expand = (): void => {
    if (answered) return;
    impact('light');
    const box = card.current?.getBoundingClientRect();
    if (box !== undefined && !prefersReducedMotion()) leaveBanner(bannerReleasedClip(box, { width: window.innerWidth, height: window.innerHeight }, { top: 0, side: 0, bottom: 0, radius: BANNER_CORNER_RADIUS }));
    expandIncomingForm(choice);
  };
  const handle = useRef<HTMLButtonElement>(null);
  const { offset, pull, handlers } = useBannerDrag({
    frame: card,
    handle,
    onOpen: () => answer(true),
    onStow: stow,
  });
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' || tray !== null) return;
    event.stopPropagation();
    stow();
  };

  const name = call.title;
  const status = statusLine(call, language);
  const controlButton = (control: BannerControl): ReactNode => {
    switch (control) {
      case 'microphone':
        return (
          <MeeshyGlassButton
            key={control}
            label={translate(language, choice.micOn ? 'call.mic.mute' : 'call.mic.unmute')}
            glyph={choice.micOn ? <Glyph name="microphone" size={20} /> : screenGlyph('microphoneSlash', 20)}
            activation={{ toggle: !choice.micOn }}
            onPress={() => setChoice((current) => ({ ...current, micOn: !current.micOn }))}
            data={{ 'data-call-banner-control': 'microphone' }}
          />
        );
      case 'camera':
        return (
          <MeeshyGlassButton
            key={control}
            label={translate(language, choice.cameraOn ? 'call.camera.off' : 'call.camera.on')}
            glyph={screenGlyph(choice.cameraOn ? 'videoCamera' : 'videoCameraSlash', 20)}
            activation={{ toggle: choice.cameraOn }}
            onPress={() =>
              setChoice((current) => ({
                ...current,
                cameraOn: !current.cameraOn,
              }))
            }
            data={{ 'data-call-banner-control': 'camera' }}
          />
        );
      case 'filter':
        return (
          <MeeshyGlassButton
            key={control}
            label={translateCallControls(language, 'callControls.banner.filter')}
            glyph={<GlyphSvg glyph={CALL_VIEW_GLYPHS.magicWand} size={20} />}
            activation={{ expanded: tray === 'filters', popup: 'dialog' }}
            onPress={() => setTray('filters')}
            data={{ 'data-call-banner-control': 'filter' }}
          />
        );
      case 'message':
        return (
          <MeeshyGlassButton key={control} label={translate(language, 'callDecline.title')} glyph={screenGlyph('chatCircleText', 20)} onPress={() => setTray('replies')} data={{ 'data-call-banner-control': 'message' }} />
        );
      case 'decline':
        return (
          <MeeshyGlassButton
            key={control}
            label={translate(language, 'call.decline')}
            glyph={screenGlyph('phoneDisconnect', 24)}
            kind="destructive"
            size={48}
            disabled={answered}
            onPress={decline}
            data={{
              'data-call-banner-control': 'decline',
              'data-call-incoming-decline': '',
            }}
          />
        );
      case 'answer':
        return (
          <MeeshyGlassButton
            key={control}
            label={translate(language, 'call.accept')}
            glyph={video && choice.cameraOn ? screenGlyph('videoCamera', 24) : <Glyph name="phone" size={22} />}
            kind="confirm"
            size={48}
            disabled={answered}
            onPress={() => answer(false)}
            data={{
              'data-call-banner-control': 'answer',
              'data-call-incoming-accept': '',
            }}
          />
        );
    }
  };

  return (
    <>
      <div
        ref={card}
        tabIndex={-1}
        className="fixed inset-x-3 mx-auto max-w-[35rem] outline-none"
        style={{
          top: 'calc(env(safe-area-inset-top) + 0.5rem)',
          touchAction: 'none',
          transform: `translateY(${offset}px)`,
          ...(handed ? { pointerEvents: 'none' } : {}),
        }}
        inert={handed}
        aria-hidden={handed ? true : undefined}
        data-call-banner-handed={arrived ? '' : undefined}
        onKeyDown={onKeyDown}
        {...handlers}
        data-call-banner-frame=""
      >
        <MeeshyGlass
          role="alertdialog"
          aria-label={`${translate(language, callStatusKey(call) ?? 'call.incoming.title.audio')} — ${name}`}
          aria-describedby="call-banner-hint"
          tone="deep"
          density="dense"
          data-call-banner=""
          className={`relative isolate flex flex-col gap-3 rounded-[1.75rem] px-3 pt-3 pb-1${arrived ? ' [&>*:not([data-call-banner-backdrop])]:invisible' : ''}`}
          style={{ color: INK, ...(pull === null ? {} : grownStyle(pull)) }}
        >
          <PreviewBackdrop call={call} />
          <div className="flex items-center gap-3">
            <button type="button" onClick={expand} aria-label={translateCallControls(language, 'callControls.banner.fullScreen')} className="call-button-press shrink-0 rounded-card" data-call-banner-expand="">
              <Preview call={call} />
            </button>
            <div className="min-w-0 flex-1" aria-live="polite">
              <p className="line-clamp-2 text-body font-semibold" data-call-banner-name="">
                {name}
              </p>
              <p className="truncate text-body" style={{ color: INK_2 }} data-call-banner-status="">
                {status}
              </p>
            </div>
          </div>
          {tray === 'filters' ? (
            <FilterTray language={language} onClose={() => setTray(null)} />
          ) : (
            <div className="flex items-center justify-between gap-2" role="group" data-call-banner-controls="">
              {bannerShownControls(video).map(controlButton)}
            </div>
          )}
          <button
            ref={handle}
            type="button"
            onClick={stow}
            aria-label={translateCallControls(language, 'callControls.banner.stow')}
            className="call-button-press grid min-h-11 w-full shrink-0 place-items-center"
            {...(pull === null ? {} : { style: { transform: `translateY(${pull.stretch}px)` } })}
            data-call-banner-handle=""
          >
            <span aria-hidden="true" className="h-1 w-10 rounded-full" style={{ background: INK_2 }} />
          </button>
          <span id="call-banner-hint" className="sr-only">
            {translateCallControls(language, 'callControls.banner.handleHint')}
          </span>
        </MeeshyGlass>
      </div>
      {tray === 'replies' ? (
        <OptionalChunk>
          <DeclineSheet call={call} language={language} onClose={() => setTray(null)} />
        </OptionalChunk>
      ) : null}
    </>
  );
}
