import "@/styles/call-button-press.css";
import {
  lazy,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useStore } from "zustand/react";

import { StreamVideo } from "@/components/call-media-elements";
import { Glyph, GlyphSvg } from "@/components/glyph";
import { CALL_SCREEN_GLYPHS } from "@/components/glyphs-call-screen";
import { CALL_VIEW_GLYPHS } from "@/components/glyphs-call-view";
import { MeeshyGlassButton } from "@/components/kit/meeshy-glass-button";
import { MeeshyGlass } from "@/components/kit/meeshy-glass-tone";
import { meeshyMotionRecipe } from "@/components/kit/meeshy-motion";
import { OptionalChunk } from "@/components/optional-chunk";
import { PeerAvatar } from "@/components/peer-avatar";
import { callActions } from "@/lib/calls/call-actions";
import {
  bannerAnswerLanding,
  bannerDragOutcome,
  bannerPredicted,
  bannerShownControls,
  type BannerControl,
} from "@/lib/calls/call-incoming-banner";
import { personTint } from "@/lib/calls/call-speaker-color";
import type { ActiveCall } from "@/lib/calls/call-store";
import { callStatusKey } from "@/lib/calls/call-view";
import {
  hasLiveVideo,
  incomingAcceptOptions,
  type IncomingChoice,
} from "@/lib/calls/incoming-self-preview";
import {
  setVideoEffects,
  VIDEO_PRESET_CATALOG,
  videoEffectsStore,
  type VideoPreset,
} from "@/lib/calls/video-effects";
import {
  loadCallStudioCatalog,
  translateCallStudio,
} from "@/lib/i18n-call-studio-catalog";
import { translateCallControls } from "@/lib/i18n-call-controls-catalog";
import { translate } from "@/lib/i18n-catalog";
import {
  currentInterfaceLanguage,
  type InterfaceLanguage,
} from "@/lib/interface-language";
import { initialsOf } from "@/lib/view/conversation";
import { impact } from "@/lib/view/haptics";
import { prefersReducedMotion } from "@/lib/view/reduced-motion";

/**
 * **LA GRANDE BANNIÈRE D'UN APPEL ENTRANT AU PREMIER PLAN** (#23184, jumelle de #23183 iOS —
 * `CallInAppBannerView.swift` — et de #23185 Android) : l'aperçu de l'appelant (sa vidéo, sinon son avatar),
 * son nom et l'état, puis les contrôles de la loi `call-incoming-banner.ts` ; l'écran d'en dessous reste
 * utilisable. Avant le décroché, micro et caméra sont des CHOIX locaux : rien ne part avant la réponse.
 *
 * - « Répondre » décroche ET réduit l'appel : audio ⇒ bandeau, vidéo ⇒ vignette ;
 * - la poignée (et le corps de la carte) tirée vers le bas décroche en plein écran, vers le haut RANGE l'appel
 *   dans le bandeau réduit sans raccrocher ni refuser — il sonne encore, le toucher ramène la bannière ;
 * - Échap, ou la poignée au clavier, range l'appel ; « Réduire les animations » : la carte paraît en fondu, sans
 *   glisser, et ne suit pas le doigt.
 * Son propre chunk (`call_incoming_banner`) : `call_engine` est à son plafond, et l'appel qui ne sonne jamais ici
 * n'en paie que l'`import()`.
 */

const INK = "var(--color-on-media)";
const INK_2 = "var(--color-on-media-3)";
const PREVIEW = { width: 76, height: 104 } as const;

/* Le refus avec message : la même feuille que l'écran d'appel, dans son relais (chunk à part, chargé au toucher). */
const DeclineSheet = lazy(() =>
  import("./call-decline-relay").then((relay) =>
    relay.loadConnectedCallDeclineSheet(),
  ),
);

const screenGlyph = (
  name: keyof typeof CALL_SCREEN_GLYPHS,
  size: number,
): ReactNode => <GlyphSvg glyph={CALL_SCREEN_GLYPHS[name]} size={size} />;

type Tray = "filters" | "replies" | null;

function Preview({ call }: { readonly call: ActiveCall }) {
  const playing = hasLiveVideo(call.preview);
  return (
    <div
      aria-hidden="true"
      className="relative grid shrink-0 place-items-center overflow-hidden rounded-card"
      style={{ ...PREVIEW, background: "var(--color-scrim-soft)" }}
      data-call-banner-preview=""
    >
      {playing && call.preview !== null ? (
        <StreamVideo
          stream={call.preview}
          mirrored={false}
          className="size-full"
        />
      ) : (
        <PeerAvatar
          presenceKey={call.peerKey ?? undefined}
          initials={initialsOf(call.title)}
          color={personTint(call.peerKey ?? undefined, call.title)}
          size={64}
          {...(call.avatar === null ? {} : { src: call.avatar })}
        />
      )}
    </div>
  );
}

function statusLine(call: ActiveCall, language: InterfaceLanguage): string {
  if (call.invitedBy !== null && call.callerName !== null)
    return translateCallControls(language, "callControls.incomingInvite", {
      name: call.callerName,
    });
  if (call.isGroup && call.callerName !== null)
    return translate(language, "call.incoming.group", {
      caller: call.callerName,
    });
  return translate(
    language,
    callStatusKey(call) ?? "call.incoming.title.audio",
  );
}

/** Les ambiances de ma caméra, avant de décrocher : celles du mode Effets, posées dans le même magasin que le moteur lit à l'ouverture de la caméra. */
function FilterTray({
  language,
  onClose,
}: {
  readonly language: InterfaceLanguage;
  readonly onClose: () => void;
}) {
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
  const label = translateCallControls(language, "callControls.banner.filter");
  return (
    <div
      role="group"
      aria-label={label}
      className="flex items-center gap-2"
      data-call-banner-filters=""
    >
      <MeeshyGlassButton
        label={translate(language, "call.effects.close")}
        glyph={<Glyph name="x" size={20} />}
        onPress={onClose}
        size={44}
        data={{ "data-call-banner-control": "filter-close" }}
      />
      <div
        className="flex min-w-0 flex-1 gap-2 overflow-x-auto py-1"
        style={{ scrollbarWidth: "none" }}
      >
        {ready
          ? VIDEO_PRESET_CATALOG.map((entry: VideoPreset) => (
              <button
                key={entry}
                type="button"
                aria-pressed={preset === entry}
                onClick={() => {
                  impact("light");
                  setVideoEffects({ preset: entry });
                }}
                className="call-button-press min-h-11 shrink-0 rounded-full px-4 text-body font-semibold"
                style={{
                  background:
                    preset === entry ? INK : "var(--color-media-fill)",
                  color:
                    preset === entry
                      ? "var(--color-ios-on-brand-ink, #000)"
                      : INK,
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

type Drag = {
  readonly y: number;
  readonly at: number;
  readonly last: { readonly y: number; readonly at: number };
};

/** Le glissé de la carte : sa course et sa vitesse au lâcher, jamais sur un contrôle (le toucher y reste un toucher). */
function useBannerDrag({
  onOpen,
  onStow,
}: {
  readonly onOpen: () => void;
  readonly onStow: () => void;
}) {
  const [offset, setOffset] = useState(0);
  const drag = useRef<Drag | null>(null);
  const onPointerDown = (event: PointerEvent<HTMLElement>): void => {
    if (
      (event.target as HTMLElement).closest("button, input, textarea, a") !==
        null &&
      (event.target as HTMLElement).closest("[data-call-banner-handle]") ===
        null
    )
      return;
    drag.current = {
      y: event.clientY,
      at: event.timeStamp,
      last: { y: event.clientY, at: event.timeStamp },
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>): void => {
    const current = drag.current;
    if (current === null) return;
    drag.current = {
      ...current,
      last: { y: event.clientY, at: event.timeStamp },
    };
    if (prefersReducedMotion()) return;
    const dy = event.clientY - current.y;
    setOffset(dy < 0 ? dy : Math.min(dy * 0.25, 36));
  };
  const finish = (
    event: PointerEvent<HTMLElement>,
    cancelled: boolean,
  ): void => {
    const current = drag.current;
    drag.current = null;
    setOffset(0);
    if (current === null || cancelled) return;
    const translation = event.clientY - current.y;
    const span = Math.max(event.timeStamp - current.last.at, 1);
    const velocity = ((event.clientY - current.last.y) / span) * 1000;
    const outcome = bannerDragOutcome(
      translation,
      bannerPredicted(translation, velocity),
    );
    if (outcome === "open") onOpen();
    else if (outcome === "stow") onStow();
  };
  return {
    offset,
    moved: () => drag.current !== null,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (event: PointerEvent<HTMLElement>) => finish(event, false),
      onPointerCancel: (event: PointerEvent<HTMLElement>) =>
        finish(event, true),
    },
  };
}

/** Paraît en glissant depuis le bord haut ; en fondu seul sous « Réduire les animations ». */
function useArrival(card: { readonly current: HTMLElement | null }): void {
  useLayoutEffect(() => {
    const reduced = prefersReducedMotion();
    const recipe = meeshyMotionRecipe("rise", reduced);
    card.current?.animate?.(
      reduced
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: "translateY(-110%)" },
            { opacity: 1, transform: "translateY(0)" },
          ],
      { duration: recipe.durationMs, easing: recipe.easing },
    );
  }, []);
}

export default function CallIncomingBanner({
  call,
}: {
  readonly call: ActiveCall;
}) {
  const language = currentInterfaceLanguage();
  const video = call.media === "video";
  const [choice, setChoice] = useState<IncomingChoice>({
    micOn: true,
    cameraOn: video,
  });
  const [tray, setTray] = useState<Tray>(null);
  const [answered, setAnswered] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  useArrival(card);
  useEffect(() => {
    const active = document.activeElement;
    if (active === null || active === document.body)
      card.current?.focus({ preventScroll: true });
  }, []);

  const stow = (): void => {
    if (answered) return;
    impact("light");
    callActions.minimize();
  };
  const answer = (full: boolean): void => {
    if (answered) return;
    setAnswered(true);
    impact("medium");
    callActions.accept(incomingAcceptOptions(choice));
    if (full) return;
    const landing = bannerAnswerLanding(video);
    if (landing === "bubble") callActions.collapse();
    else callActions.minimize();
  };
  const decline = (): void => {
    if (answered) return;
    setAnswered(true);
    impact("medium");
    callActions.decline();
  };
  const { offset, handlers } = useBannerDrag({
    onOpen: () => answer(true),
    onStow: stow,
  });
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== "Escape" || tray !== null) return;
    event.stopPropagation();
    stow();
  };

  const name = call.title;
  const status = statusLine(call, language);
  const controlButton = (control: BannerControl): ReactNode => {
    switch (control) {
      case "microphone":
        return (
          <MeeshyGlassButton
            key={control}
            label={translate(
              language,
              choice.micOn ? "call.mic.mute" : "call.mic.unmute",
            )}
            glyph={
              choice.micOn ? (
                <Glyph name="microphone" size={20} />
              ) : (
                screenGlyph("microphoneSlash", 20)
              )
            }
            activation={{ toggle: !choice.micOn }}
            onPress={() =>
              setChoice((current) => ({ ...current, micOn: !current.micOn }))
            }
            data={{ "data-call-banner-control": "microphone" }}
          />
        );
      case "camera":
        return (
          <MeeshyGlassButton
            key={control}
            label={translate(
              language,
              choice.cameraOn ? "call.camera.off" : "call.camera.on",
            )}
            glyph={screenGlyph(
              choice.cameraOn ? "videoCamera" : "videoCameraSlash",
              20,
            )}
            activation={{ toggle: choice.cameraOn }}
            onPress={() =>
              setChoice((current) => ({
                ...current,
                cameraOn: !current.cameraOn,
              }))
            }
            data={{ "data-call-banner-control": "camera" }}
          />
        );
      case "filter":
        return (
          <MeeshyGlassButton
            key={control}
            label={translateCallControls(
              language,
              "callControls.banner.filter",
            )}
            glyph={<GlyphSvg glyph={CALL_VIEW_GLYPHS.magicWand} size={20} />}
            activation={{ expanded: tray === "filters", popup: "dialog" }}
            onPress={() => setTray("filters")}
            data={{ "data-call-banner-control": "filter" }}
          />
        );
      case "message":
        return (
          <MeeshyGlassButton
            key={control}
            label={translate(language, "callDecline.title")}
            glyph={screenGlyph("chatCircleText", 20)}
            onPress={() => setTray("replies")}
            data={{ "data-call-banner-control": "message" }}
          />
        );
      case "decline":
        return (
          <MeeshyGlassButton
            key={control}
            label={translate(language, "call.decline")}
            glyph={screenGlyph("phoneDisconnect", 24)}
            kind="destructive"
            size={48}
            disabled={answered}
            onPress={decline}
            data={{
              "data-call-banner-control": "decline",
              "data-call-incoming-decline": "",
            }}
          />
        );
      case "answer":
        return (
          <MeeshyGlassButton
            key={control}
            label={translate(language, "call.accept")}
            glyph={
              video && choice.cameraOn ? (
                screenGlyph("videoCamera", 24)
              ) : (
                <Glyph name="phone" size={22} />
              )
            }
            kind="confirm"
            size={48}
            disabled={answered}
            onPress={() => answer(false)}
            data={{
              "data-call-banner-control": "answer",
              "data-call-incoming-accept": "",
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
          top: "calc(env(safe-area-inset-top) + 0.5rem)",
          touchAction: "none",
          transform: `translateY(${offset}px)`,
        }}
        onKeyDown={onKeyDown}
        {...handlers}
        data-call-banner-frame=""
      >
        <MeeshyGlass
          role="alertdialog"
          aria-label={`${translate(language, callStatusKey(call) ?? "call.incoming.title.audio")} — ${name}`}
          aria-describedby="call-banner-hint"
          tone="deep"
          density="dense"
          data-call-banner=""
          className="flex flex-col gap-3 rounded-[1.75rem] px-3 pt-3 pb-1"
          style={{ color: INK }}
        >
          <div className="flex items-center gap-3">
            <Preview call={call} />
            <div className="min-w-0 flex-1" aria-live="polite">
              <p
                className="line-clamp-2 text-body font-semibold"
                data-call-banner-name=""
              >
                {name}
              </p>
              <p
                className="truncate text-body"
                style={{ color: INK_2 }}
                data-call-banner-status=""
              >
                {status}
              </p>
            </div>
          </div>
          {tray === "filters" ? (
            <FilterTray language={language} onClose={() => setTray(null)} />
          ) : (
            <div
              className="flex items-center justify-between gap-2"
              role="group"
              data-call-banner-controls=""
            >
              {bannerShownControls(video).map(controlButton)}
            </div>
          )}
          <button
            type="button"
            onClick={stow}
            aria-label={translateCallControls(
              language,
              "callControls.banner.stow",
            )}
            className="grid min-h-11 w-full place-items-center"
            data-call-banner-handle=""
          >
            <span
              aria-hidden="true"
              className="h-1 w-10 rounded-full"
              style={{ background: INK_2 }}
            />
          </button>
          <span id="call-banner-hint" className="sr-only">
            {translateCallControls(language, "callControls.banner.handleHint")}
          </span>
        </MeeshyGlass>
      </div>
      {tray === "replies" ? (
        <OptionalChunk>
          <DeclineSheet
            call={call}
            language={language}
            onClose={() => setTray(null)}
          />
        </OptionalChunk>
      ) : null}
    </>
  );
}
