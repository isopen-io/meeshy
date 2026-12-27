import { lazy, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import type { CallRowsKit } from '@/components/call-control-actions';
import { CallControlPill, loadDeck } from '@/components/call-control-pill';
import { CallButton } from '@/components/call-glass-button';
import { OptionalChunk } from '@/components/optional-chunk';
import { CallLiveFrameStatusSlot, CallLiveFrameSurfaceSlot, liveFrameHold, liveFrameShown, liveFrameStatusPresent, useLiveFrameState } from '@/components/call-live-frame-slots';
import { PeerSpeechRing } from '@/components/call-camera-off';
import { Portrait } from '@/components/call-portrait';
import { CallControlFeedbackSlot, CallModerationSlot } from '@/components/call-control-slots';
import { someoneCaptures } from '@/components/call-quality';
import { StreamAudio, StreamVideo } from '@/components/call-media-elements';
import { CallClock, CallScreenHeader } from '@/components/call-screen-header';
import { CallStage, callGridView, duoCornerView, screenZoomSurfaceView, selfPreviewMirrored, type SelfView } from '@/components/call-stage';
import { GlyphSvg } from '@/components/glyph';
import { CALL_SCREEN_GLYPHS } from '@/components/glyphs-call-screen';
import { CALL_VIEW_GLYPHS } from '@/components/glyphs-call-view';
import { CallPreviewConsentToggles } from '@/components/call-preview-consent';
import { callActions } from '@/lib/calls/call-actions';
import { PREVIEW_EXPOSURE_KEY, previewExposure } from '@/lib/calls/call-preview-exposure';
import type { EffectsCategory } from '@/lib/calls/call-effects-mode-rule';
import { once, preloadedView } from '@/lib/calls/preloaded-view';
import { callControlSet, cameraSwitchOf, isVideoScene, tapStowsChrome, type CameraSwitch } from '@/lib/calls/call-controls';
import { captionsBaseRow, controlsDisposition, participantCountOf, pillRows, railRows, railsBySide, unfoldsPill } from '@/lib/calls/call-controls-disposition';
import { JOURNAL_COLUMN_PLACE, useEscapeFolds, useJournalDock } from '@/lib/calls/call-journal-dock';
import { browserPipSupport, requestCallPip, shouldOfferPip } from '@/lib/calls/call-pip';
import { callPillText, PILL_TEXT_WIDTH_CLASS, pillCompactsAudioStage, pillStaysWhenChromeStowed, type CallPillText } from '@/lib/calls/call-pill-text';
import { CALL_ACTIONS_ID, CALL_PANEL_ID, IDLE, layerChrome, layerExpanded, layerOffered, nextLayer, panelInThePill, type CallLayerEvent, type CallPanelKind, type CallScreenLayer, type LayerOffer } from '@/lib/calls/call-screen-layer';
import { selfZoomPlace, zoomControlIn } from '@/lib/calls/call-self-controls';
import { selfTileCornerFor, selfTileFootprint, selfTileScaleFor, selfTileStore } from '@/lib/calls/call-self-tile';
import { speakerColor } from '@/lib/calls/call-speaker-color';
import { autoSharer, resolveSpotlight, type FullScreenLevel } from '@/lib/calls/call-spotlight';
import type { CallCaption } from '@/lib/calls/call-captions';
import { formatCallClock, type ActiveCall, type CallPhase } from '@/lib/calls/call-store';
import { groupStageTop, headerFloatsOverGroupStage, orderedTopBanners, RECORDING_SLOT_HEIGHT, recordingBannerPresent, selfTileClearance, topBannerNeighborOf, topBannerSpan, topBannerStackMaxWidth, type PresentBanners, type TopBanner } from '@/lib/calls/call-top-banners';
import { callPlaqueStore } from '@/lib/calls/call-plaque-store';
import { callRecordingStore } from '@/lib/calls/call-recording-store';
import type { CallLiveFrameState } from '@/lib/calls/call-live-frame-store';
import { audioAvatarSize, audioStageCompact, callLayout, callStatusHintKey, callStatusKey, selfCameraShown, type PlainCallKey, canShareScreen, hasVideo, isCompactHeight, membersInArrival, orderedMembers, screenSharer } from '@/lib/calls/call-view';
import { useLocalZoom } from '@/lib/calls/self-zoom';
import { useStageFlip } from '@/lib/calls/use-stage-flip';
import { useCallViewport } from '@/lib/calls/use-call-viewport';
import { swipeDownAllowed } from '@/lib/calls/call-swipe-down';
import { useCallChrome } from '@/lib/calls/use-call-chrome';
import { usePublishChrome } from '@/lib/calls/call-chrome-store';
import { HeldSwap, LEAVING, useBannersClose, useFollowInline, useModeHold, useStageMorph, useStowFade, useViewMotion, type ViewMotion } from '@/lib/calls/use-pill-motion';
import { useCallSwipeDown } from '@/lib/calls/use-call-swipe-down';
import { useSpotlightChoice } from '@/lib/calls/use-spotlight-choice';
import { useCallModeration } from '@/lib/calls/use-call-moderation';
import { translateCallControls } from '@/lib/i18n-call-controls-catalog';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useLayerPresence } from '@/lib/view/layer-presence';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { blurCapable, browserColorSupport, cameraSourceOf, effectsOffered, effectsUsedOf, videoEffectsStore } from '@/lib/calls/video-effects';
import { useMediaSystemBars } from '@/lib/use-media-system-bars';

import '@/styles/kit-motion.css';
import '@/styles/call-motion.css';

/**
 * **L'ÉCRAN D'APPEL** (#6382, #8045, #8391) — miroir de `CallView.swift` et
 * d'`IncomingCallView.swift` : toujours sombre (iOS peint l'appel sur fond
 * noir quel que soit le schéma), un portrait pulsé pendant la sonnerie, la
 * vidéo distante plein cadre avec la vignette locale en coin, une grille pour
 * un groupe.
 *
 * Connecté, la vue suit « C adapté » : en bas, une pilule de verre identique en
 * audio, vidéo et groupe — `(…)` · Micro · Sortie · Fin (`call-control-pill.tsx`) ;
 * ce que `(…)` sort suit le nombre de participants (`call-controls-disposition.ts`,
 * #17327) : à deux, deux rails sur les bords, « Mon image » à gauche et
 * « L'appel » à droite, sans que la pilule grandisse (`call-rails.tsx`) ; à
 * plusieurs, la pilule grandit vers le haut et empile une rangée par famille,
 * qui défile à l'horizontale (`call-control-actions.tsx`, #8550) ; en haut,
 * Réduire et la puce « Nom · durée » (`call-screen-header.tsx`). Toucher la
 * scène — l'image d'une vidéo, le fond derrière l'avatar d'un duo audio ou
 * celui d'une grille sans caméra (#17945, `tapStowsChrome`) — efface TOUTES les
 * commandes et un second toucher les rend ;
 * rien d'autre ne les efface, aucune attente (#8988, `use-call-chrome.ts`). En
 * duo, glisser l'écran vers le bas le réduit en bulle, ou dans l'image dans
 * l'image quand le navigateur l'offre (#9096, `use-call-swipe-down.ts`). Au-dessus
 * d'un écran partagé, fond clair par nature, les verres prennent leur teinte
 * plus sombre.
 *
 * UNE CHOSE À LA FOIS (#8578, `call-screen-layer.ts`) : repos, menu, un
 * panneau qui REMPLACE les rangées dans le cadre de la pilule (‹ revient au
 * menu, ✕ ferme tout) — les participants et qui y ajouter (« Ajouter »,
 * #8433), la palette « Réagir » (#8439), le choix « Audio seul » · « Audio et
 * vidéo » d'« Enregistrer » (#8437) —, ou un MODE qui libère tout l'écran :
 * « Effets » (#8442, #8551) et « Capturer » en montage (#8552, #8580) n'y
 * laissent que leur carrousel centré et leur barre d'action. Chacun vit dans
 * son chunk. Qui modère trouve sur
 * chaque tuile d'un pair, et dans la liste, « Couper le micro » · « Retirer de
 * l'appel » (#8438). Les réactions montent par-dessus la scène, et le mot d'un
 * contrôle s'affiche en haut (`call-control-overlays.tsx`).
 *
 * L'appel entrant vit dans `call-incoming-answer.tsx` (P17, #16944) ; l'écran
 * de fin, la pastille, la bulle et la fenêtre PiP ne changent pas.
 *
 * LE TEXTE VIT DANS LA PILULE (#17343, `call-pill-text.ts`) : les sous-titres
 * au repos dans son verre, au-dessus de sa rangée de base, avec « Journal » à
 * leur pied (#17346) ; le journal s'ouvre à leur place ; `(…)` ouvert les garde
 * (#24206) et range le journal ; la pilule rangée d'un toucher laisse
 * les sous-titres dans un verre à eux. Sur grand écran, la colonne du journal
 * (W1) reste ouverte quand `(…)` s'ouvre (porteur, 2026-11-10).
 */

const INK = 'var(--color-on-media)';
const INK_2 = 'var(--color-on-media-3)';
const BACKDROP = 'linear-gradient(180deg, var(--ios-indigo-950) 0%, var(--color-media-backdrop) 100%)';

/**
 * LA RÉPONSE À UN APPEL ENTRANT, CHARGÉE À PART (#17650, P17) — l'appelant et
 * l'appel connecté ne la paient jamais. Sans frontière à elle : la sonnerie se
 * montre ENTIÈRE, portrait et réponses ensemble (`ActiveCallView`), jamais un
 * portrait sans ses boutons.
 */
const loadRingAndEnd = () => import('./call-ring-and-end');
const incomingNote = preloadedView(() => loadRingAndEnd().then((module) => module.CallIncomingNote));
const CallIncomingNote = incomingNote.View;
const incomingAnswer = preloadedView(() => Promise.all([loadRingAndEnd(), incomingNote.load()]).then(([module]) => module.CallIncomingAnswer));
const CallIncomingAnswer = incomingAnswer.View;

/** Les réponses de l'écran de fin (#17650) : l'appel vivant les précharge quand le navigateur souffle (`PREFETCH`) ; jusque-là, l'écran de fin se montre sans attendre, ses boutons le rejoignent. */
const endedControls = preloadedView(() => loadRingAndEnd().then((module) => module.CallEndedControls));
const CallEndedControls = endedControls.View;

/** Tout ce que l'écran charge à part pour un PREMIER rendu selon l'appel — la sonnerie, la grille d'un groupe, l'écran reçu, ma vignette du duo, la capture déjà en cours, la fin. */
export const loadColdCallViews = (): Promise<unknown> => Promise.all([incomingAnswer.load(), callGridView.load(), screenZoomSurfaceView.load(), duoCornerView.load(), serviceBanners.load(), peerAlerts.load(), stateIconRow.load(), endedControls.load()]);


const loadCaptions = once(() => import('./call-captions-panel'));
const CallCaptionsSlot = lazy(() => loadCaptions().then((module) => ({ default: module.CallCaptionsSlot })));

const loadActions = once(() => import('./call-control-actions'));

/* La pastille de l'appel réduit (`call-floating-pill.tsx`) : chargée dès que l'appel vit, car partager l'écran réduit l'appel aussitôt (#16664). */
const loadFloatingPill = once(() => import('./call-floating-pill'));

/* Les rails du duo (#17327) : leur cadre, leur glissement et la loi qui les écarte de ma vignette (#17429) sont un chunk à part (`budgets.json` › `call_rails`), chargé dès que l'appel vit. */
const loadRails = once(() => import('./call-rails'));
const CallRails = lazy(() => loadRails().then((module) => ({ default: module.CallRails })));
const CallActionRail = lazy(() => loadActions().then((module) => ({ default: module.CallActionRail })));

const loadPreview = once(() => import('./call-preview'));
const loadShareBanner = once(() => import('./call-share-banner'));
const CallScreenShareBanner = lazy(loadShareBanner);
/* La capsule de capture (R1) et les pastilles de service (E3 · E4, #18227), voisines dans la pile, vivent avec le bandeau de partage (`call_top_banners`), LA LOI DES PASTILLES COMPRISE : l'écran n'en paie que l'`import()`. Préchargées quand l'appel vit, elles se rendent dans le même rendu une fois là ; avant, aucune ne se montre (ma vidéo ne gèle qu'après six secondes de réseau faible). */
const service: { of: ((call: ActiveCall, live: boolean) => PresentBanners) | null } = { of: null };
const serviceBanners = preloadedView(() => loadShareBanner().then((module) => ((service.of = module.servicePresence), module.CallServiceBanners)));
const CallServiceBanners = serviceBanners.View;
const peerAlerts = preloadedView(() => loadShareBanner().then((module) => module.CallPeerAlerts));
const CallPeerAlerts = peerAlerts.View;
/* Les icônes d'état (#24129) ont leur chunk (#18528) : chargées dès que l'appel vit, car un réseau perdu ne les chargerait plus. */
const stateIconRow = preloadedView(() => import('./call-state-icon-row').then((module) => module.CallStateIconRow));
const CallStateIconRow = stateIconRow.View;

/** L'appel VIT — tout sauf la sonnerie et la fin : l'écran y peint sa pilule, et la rangée des icônes d'état avec elle. */
export const isLivePhase = (phase: CallPhase['kind']): boolean => phase !== 'ended' && phase !== 'incoming';

/** Les icônes d'état, prêtes avant le premier rendu de l'écran : un échec de chargement se tait, la rangée s'effacera d'elle-même (`OptionalChunk`). */
export const loadStateIcons = (): Promise<void> => stateIconRow.load().then(() => undefined, () => undefined);
const CallPreview = lazy(() => loadPreview().then((module) => ({ default: module.CallPreview })));
const CallPreviewSound = lazy(() => loadPreview().then((module) => ({ default: module.CallPreviewSound })));

/** La puce de verre posée sur la scène d'appel — « Appel vidéo entrant » (P17.13), « X vous voit » avant qu'il décroche, les pastilles d'état : un seul dessin. */
const STAGE_CHIP = 'glass-call rounded-full px-3 py-1 text-mini';

const PREVIEW_KIT = { Video: StreamVideo, Audio: StreamAudio, soundOn: <GlyphSvg glyph={CALL_VIEW_GLYPHS.speakerHigh} size={22} />, soundOff: <GlyphSvg glyph={CALL_VIEW_GLYPHS.speakerSlash} size={22} /> };

const useEffectsActive = (): boolean => useStore(videoEffectsStore, (state) => effectsUsedOf(state.effects).length > 0);

const ROWS_KIT: CallRowsKit = {
  Button: CallButton,
  glyphs: CALL_VIEW_GLYPHS,
  actionsId: CALL_ACTIONS_ID,
  panelIds: CALL_PANEL_ID,
  useEffectsActive,
  cameraSourceOf,
};

/* Les modes, l'atelier des cadres et la feuille des personnes atteignent du code partagé hors appel : leurs `import()` vivent dans le relais (`call-screen-relay.ts`), que le premier préchargement de l'appel vivant apporte. */
const loadRelay = () => import('./call-screen-relay');
const loadEffectsMode = once(() =>
  loadRelay().then((relay) => relay.loadEffectsMode()).then(async (module) => {
    await module.loadEffectsModeText(currentInterfaceLanguage());
    return { default: module.CallEffectsMode };
  }),
);
const CallEffectsMode = lazy(loadEffectsMode);
const loadMontageMode = once(() =>
  loadRelay().then((relay) => relay.loadMontageMode()).then(async (module) => {
    await module.loadMontageModeText(currentInterfaceLanguage());
    return { default: module.CallMontageMode };
  }),
);
const CallMontageMode = lazy(loadMontageMode);
/* L'atelier des cadres de capture (#8743) : son chunk à lui, que le mode Montage charge À SON ENTRÉE, jamais préchargé avec l'appel. */
const loadFrameStudio = () => loadRelay().then((relay) => relay.loadFrameStudio());
const loadPanels = once(() => import('./call-control-panels'));
const CallReactionPalette = lazy(() => loadPanels().then((module) => ({ default: module.CallReactionPalette })));
/* Le choix « Enregistrer » lit `callRecording.sealed` quand l'enregistrement est scellé : son catalogue vient avec lui, chargé par le relais comme pour la couche d'enregistrement (`call-stage-layer.tsx`), et l'écran le remet au panneau — le chunk des panneaux n'importe pas le catalogue. */
const loadRecordChoice = once(() =>
  Promise.all([
    loadPanels(),
    loadRelay().then((relay) => relay.loadRecordingCatalog()).then(async (catalog) => {
      await catalog.loadCallRecordingCatalog(currentInterfaceLanguage());
      return catalog;
    }),
  ]).then(([module, catalog]) => {
    const SealedChoice = (props: Omit<Parameters<typeof module.CallRecordChoice>[0], 'sealed'>) => (
      <module.CallRecordChoice {...props} sealed={(language) => catalog.translateCallRecording(language, 'callRecording.sealed')} />
    );
    return { default: SealedChoice };
  }),
);
const CallRecordChoice = lazy(loadRecordChoice);
const loadPeople = once(() => loadRelay().then((relay) => relay.loadPeopleSheet()));
const CallPeopleSheet = lazy(() => loadPeople().then((module) => ({ default: module.CallPeopleSheet })));
const loadJournal = once(() => import('./call-journal-panel'));
const CallJournalPanel = lazy(() => loadJournal().then((module) => ({ default: module.CallJournalPanel })));
/* La colonne du grand écran vit avec le journal, dans son chunk : l'écran d'appel n'en paie que l'`import()`. */
const CallJournalInColumn = lazy(() => loadJournal().then((module) => ({ default: module.CallJournalInColumn })));

/**
 * CE QU'UN TOUCHER VA DEMANDER, CHARGÉ AVANT LUI (#8735) — chaque mode et
 * chaque panneau vit dans son chunk ; le premier toucher sur « Effets »,
 * « Réagir » ou « Sortie » attendait le réseau (et le catalogue du studio)
 * devant un écran vidé, et se lisait comme un toucher « qui n'a pas pris ».
 * L'appel vivant, ils se chargent quand le navigateur souffle, au plus tard
 * quand `(…)` s'ouvre.
 */
const PREFETCH: readonly (() => Promise<unknown>)[] = [
  loadActions,
  loadDeck,
  loadRails,
  loadEffectsMode,
  loadMontageMode,
  loadPanels,
  loadPeople,
  loadJournal,
  loadCaptions,
  () => import('./call-devices-sheet'),
  () => import('./call-quality-detail'),
  () => import('./call-waiting-banner'),
  loadFloatingPill,
  serviceBanners.load,
  peerAlerts.load,
  callGridView.load,
  endedControls.load,
  screenZoomSurfaceView.load,
  duoCornerView.load,
];

const prefetchCallChunks = (): void => PREFETCH.forEach((load) => void load().catch(() => undefined));

/** Quand le navigateur souffle — `requestIdleCallback`, sinon un peu plus tard. */
function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const handle = requestIdleCallback(run, { timeout: 2000 });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(run, 1200);
  return () => clearTimeout(handle);
}

/** Le mode en chemin (#8735) : l'écran ne reste pas vide, et ✕ en sort avant même que le carrousel n'arrive. */
export function CallModePending({ label, glyph, onExit }: { readonly label: string; readonly glyph: ReactNode; readonly onExit: () => void }) {
  return (
    <div className="flex w-full flex-col items-center gap-3" data-call-mode-pending="">
      <div aria-hidden className="flex h-24 items-center gap-2">
        {[0.82, 1.1, 0.82].map((scale, index) => (
          <span key={index} className="size-16 rounded-full bg-media-fill" style={{ scale: String(scale) }} />
        ))}
      </div>
      <div className="flex w-full justify-start px-6">
        <button type="button" aria-label={label} title={label} onClick={onExit} className="glass-call grid size-12 place-items-center rounded-full text-on-media">
          {glyph}
        </button>
      </div>
    </div>
  );
}

/** Le bouton qui a ouvert chaque panneau : le focus y revient quand on revient au menu. */
const PANEL_OPENER: Readonly<Record<CallPanelKind, string>> = {
  people: '[data-call-control="invite"]',
  react: '[data-call-control="react"]',
  record: '[data-call-record]',
  journal: '[data-call-more]',
};

const MORE = '[data-call-more]';

/** Le journal refermé rend le focus au « Journal » des sous-titres qu'il rend, sinon à `(…)` (#17964). */
const JOURNAL_CLOSED = `[data-call-control-pill] [data-call-captions-journal], ${MORE}`;

/** La couleur d'un locuteur : une fonction pure, la même à chaque rendu — les lignes mémoïsées du bandeau et du journal ne se redessinent pas pour elle. */
const colorOf = (who: Pick<CallCaption, 'speakerId' | 'speakerName'>): string => speakerColor(who.speakerId, who.speakerName);

/** Où va le focus quand la couche change : au bouton qui avait ouvert le panneau, sinon à `(…)` — que le journal rangé (#17343) ne lui prend pas. */
function focusTarget(from: CallScreenLayer, to: CallScreenLayer): string | null {
  if (from.kind === to.kind && (from.kind !== 'panel' || to.kind !== 'panel' || from.panel === to.panel)) return null;
  if (to.kind === 'menu' && from.kind === 'panel') return to.stowed === undefined ? PANEL_OPENER[from.panel] : null;
  if (to.kind === 'idle' && (from.kind === 'panel' || from.kind === 'mode')) return from.kind === 'panel' && from.panel === 'journal' ? JOURNAL_CLOSED : MORE;
  return null;
}

type EffectsSupport = { readonly color: boolean; readonly blur: boolean };

/** Ce que ma caméra sait faire en effets — relu quand la piste envoyée change. */
function useEffectsSupport(stream: MediaStream | null, forced: EffectsSupport | undefined): EffectsSupport {
  const sent = stream?.getVideoTracks()[0] ?? null;
  return useMemo(() => forced ?? { color: browserColorSupport(), blur: blurCapable(sent === null ? null : cameraSourceOf(sent)) }, [forced, sent]);
}

/** Retourner, choisir sa caméra, ou rien (#9094) — relu quand la caméra s'allume et quand un appareil arrive ou part. */
function useCameraSwitch(cameraOn: boolean): CameraSwitch {
  const [cameraSwitch, setCameraSwitch] = useState<CameraSwitch>('flip');
  useEffect(() => {
    const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
    if (media?.enumerateDevices === undefined) return undefined;
    const read = () => void media.enumerateDevices().then((devices) => setCameraSwitch(cameraSwitchOf(devices)), () => undefined);
    read();
    media.addEventListener?.('devicechange', read);
    return () => media.removeEventListener?.('devicechange', read);
  }, [cameraOn]);
  return cameraSwitch;
}

const CallDeclineSheet = lazy(() => import('./call-decline-relay').then((relay) => relay.loadConnectedCallDeclineSheet()));

const browserCanShare = (): boolean => typeof navigator !== 'undefined' && canShareScreen(navigator.mediaDevices);

/** Ce que le navigateur montre en plein écran : la couche d'appel entière (`call-layer.tsx` y pose son hôte, carte d'accord comprise) — sinon l'écran d'appel, sa pilule et ses sous-titres avec lui. */
const fullscreenTarget = (screen: HTMLElement | null): HTMLElement | null => screen?.closest<HTMLElement>('[data-call-fullscreen-host]') ?? screen;

/**
 * Le plein écran de la tuile à la une : l'API Fullscreen sur la couche d'appel, et, sans elle, tout le reste s'efface.
 * Deux niveaux pour un écran partagé à la une d'un groupe (loi 15, #17961) — `full`, `total` —, que la capsule monte
 * et descend : le navigateur n'entre qu'au premier et ne sort qu'au retour à `off`. Changer de scène (un groupe retombé
 * en duo, `isStageFullScreen = false` d'iOS) en sort.
 */
function useImmersive(screen: React.RefObject<HTMLElement | null>, available: boolean, group: boolean): readonly [FullScreenLevel, (level: FullScreenLevel) => void] {
  const [level, setLevel] = useState<FullScreenLevel>('off');
  const scene = useRef(group);
  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement === null) setLevel('off');
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  useEffect(() => {
    const changed = scene.current !== group;
    scene.current = group;
    if ((available && !changed) || level === 'off') return;
    setLevel('off');
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, [available, level, group]);
  const move = (next: FullScreenLevel) => {
    const element = fullscreenTarget(screen.current);
    if (next === 'off' && level !== 'off' && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    if (next !== 'off' && level === 'off' && element !== null && typeof element.requestFullscreen === 'function' && document.fullscreenEnabled) void element.requestFullscreen().catch(() => undefined);
    setLevel(next);
  };
  return [available ? level : 'off', move] as const;
}

type CallScreenProps = {
  readonly call: ActiveCall;
  /** Son rôle dans l'échange avec la capsule (S1.7, S2.1) : l'écran qui repart reste monté, sortant, le temps de son mouvement. */
  readonly motion?: ViewMotion;
  readonly canShare?: boolean;
  /** Les actions sorties dès l'ouverture — pour un rendu sans geste (témoins, captures). */
  readonly initiallyExpanded?: boolean;
  /** Ce que le navigateur sait faire en effets — imposé par les témoins. */
  readonly effectsSupport?: EffectsSupport;
  /** La fenêtre a la place du journal en colonne (#16942) — mesurée, ou imposée par les témoins. */
  readonly wide?: boolean;
};

/** Ce que la pile des bandeaux porte (P16.7) : MON partage, l'indicateur d'enregistrement, la capture, les pastilles de service (E3 · E4, `call-service-pills.ts`), l'avis du cadre en direct — rien tant que l'appel ne vit pas. */
function usePresentBanners(call: ActiveCall, live: boolean, liveFrame: CallLiveFrameState): PresentBanners {
  const recording = useStore(callRecordingStore, recordingBannerPresent);
  return { ...service.of?.(call, live), 'screen-share': live && call.screenSharing, recording: live && recording, capture: live && someoneCaptures(call.members), 'live-frame': live && liveFrameStatusPresent(liveFrame) };
}

/**
 * P16.7 : UNE pile sous l'en-tête, dans l'ordre fixe d'iOS (`CallTopBannerStack.ordered`) — partage, enregistrement, capture, pastilles de service (E3 · E4), cadre —, dont les bannières se rangent au premier toucher (loi 11, R1.6) et que le paysage borne à 560, centrée (`maxWidth`, L1.8). Le bandeau de partage et la capsule de capture se retiennent eux-mêmes le temps de repartir par le haut (`HeldSwap`) ; l'indicateur « Enregistrement en cours » flotte (`call-recording-layer.tsx`) et ne laisse ici que sa case (R2.1) ; la question, l'attente et les avis sont dans la plaque de la barre du bas (#24229). La colonne du journal ouverte, la pile se pose dans la place de la scène (`reserveEnd`, W1.4, W1.21) et la rejoint en glissant (W1.20).
 */
export function CallTopBannerStack({ call, present, language, hidden, liveFrame, reserveEnd, reserve, maxWidth = null }: { readonly reserveEnd?: { readonly paddingInlineEnd?: number }; readonly reserve?: Readonly<Record<`data-${string}`, string>>; readonly call: ActiveCall; readonly present: PresentBanners; readonly language: InterfaceLanguage; readonly hidden: boolean; readonly liveFrame: CallLiveFrameState; readonly maxWidth?: number | null }) {
  const sharedOnce = useRef(false);
  if (present['screen-share'] === true) sharedOnce.current = true;
  /* La pile se referme (ou s'ouvre) en mouvement (S2.6, #17774) : le bandeau qui repart quitte la mise en page (`call-motion.css`), les suivants rejoignent leur place par une translation. */
  const stack = useRef<HTMLDivElement>(null);
  useBannersClose(stack, orderedTopBanners(present).join());
  useFollowInline(stack, reserveEnd?.paddingInlineEnd ?? 0);
  const item: Readonly<Partial<Record<TopBanner, ReactNode>>> = {
    'screen-share': null,
    recording: <div key="recording" aria-hidden style={{ height: RECORDING_SLOT_HEIGHT }} data-call-banner-slot="recording" />,
    /* La capsule de capture, puis les pastilles de service : toujours montées à leur place d'ordre, elles entrent par le haut et y repartent comme le bandeau de partage (R1.6), et se retiennent le temps de repartir. Voisines dans l'ordre, un seul maillon du chunk les pose ; « Vidéo réduite » se range avec les commandes, la capture non (R1) ; « En attente » (le micro repris par le système, #18397) se range de même. */
    capture: (
      <OptionalChunk key="capture">
        <CallServiceBanners call={call} capturing={present.capture === true} hidden={hidden} language={language} />
      </OptionalChunk>
    ),
    'live-frame': <CallLiveFrameStatusSlot key="live-frame" language={language} state={liveFrame} load={loadFrameStudio} />,
  };
  return (
    <div ref={stack} className="relative z-30 flex flex-col items-center gap-2 empty:hidden [&>*]:max-w-[var(--call-banner-max)]" style={maxWidth === null ? reserveEnd : ({ ...reserveEnd, '--call-banner-max': `${maxWidth}px` } as CSSProperties)} data-call-banner-stack="" {...reserve}>
      {sharedOnce.current ? (
        <OptionalChunk>
          <CallScreenShareBanner sharing={present['screen-share'] === true} language={language} hidden={hidden} />
        </OptionalChunk>
      ) : null}
      {orderedTopBanners({ ...present, capture: true }).map((banner) => item[banner])}
    </div>
  );
}

export function CallScreen({ call, motion, canShare = browserCanShare(), initiallyExpanded = false, effectsSupport, wide }: CallScreenProps) {
  useMediaSystemBars();
  const language = currentInterfaceLanguage();
  const t = (key: PlainCallKey): string => translate(language, key);
  const [layer, setLayer] = useState<CallScreenLayer>(initiallyExpanded ? { kind: 'menu' } : IDLE);
  const [selfFull, setSelfFull] = useState(false);
  const [looksStart, setLooksStart] = useState<EffectsCategory>('face');
  const [declineOpen, setDeclineOpen] = useState(false);
  const [audible, setAudible] = useState(false);
  const focusNext = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const middleRow = useRef<HTMLDivElement>(null);
  const controlsPlane = useRef<HTMLDivElement>(null);
  const audioStage = useRef<HTMLDivElement>(null);
  const myPreview = useRef<HTMLVideoElement | null>(null);
  const moderation = useCallModeration(call);
  const liveFrame = useLiveFrameState();
  const phase = call.phase.kind;
  const declineLayer = useLayerPresence(declineOpen && phase === 'incoming' ? true : null);
  const joined = phase === 'connected' || phase === 'reconnecting';
  const statusKey = callStatusKey(call);
  const hintKey = callStatusHintKey(call);
  const layout = joined ? callLayout(call) : 'portrait';
  const live = isLivePhase(phase);
  const rang = useRef(phase === 'incoming');
  if (phase === 'incoming') rang.current = true;
  const endedClock = phase === 'ended' && call.endedDurationSec !== null && call.endedDurationSec > 0 ? formatCallClock(call.endedDurationSec) : null;
  const arrived = layout === 'grid' ? membersInArrival(call.members) : [];
  const [choice, setChoice] = useSpotlightChoice(autoSharer(arrived, call.remoteStreams)?.userId ?? null);
  const spotlight = layout === 'grid' ? resolveSpotlight({ members: arrived, choice, remoteStreams: call.remoteStreams }) : null;
  const sharedScreenShown = layout === 'screen' || spotlight?.screen === true;
  const [fullScreen, moveFullScreen] = useImmersive(root, layout === 'screen' || spotlight !== null, layout === 'grid');
  const immersive = fullScreen !== 'off';
  const videoScene = live && isVideoScene(call);
  /* P9.5, P9.6 : le duo audio dessine l'autre à SA couleur (l'identifiant primant) et l'allume à sa parole — mesurée sur son flux, jamais lue dans les sous-titres. Le portrait n'est monté que dans la disposition `portrait` : la mesure ne court que là. */
  const peerTint = call.peerKey == null ? undefined : speakerColor(call.peerKey, call.title);
  const sharer = layout === 'screen' ? screenSharer(call.members) : null;
  const support = useEffectsSupport(call.localStream, effectsSupport);
  const cameraSwitch = useCameraSwitch(call.cameraOn);
  const set = callControlSet({ ...call, canShare, canEffect: effectsOffered(support), cameraSwitch, videoScene });
  const framed = liveFrameShown(call, liveFrame, live && layer.kind !== 'mode');
  const place = spotlight !== null && spotlight.featured === null ? 'top' : selfZoomPlace({ layout, selfFull, selfTileShown: selfCameraShown(call) && !framed });
  const local = useLocalZoom(call.callId, call.facing);
  const offer: LayerOffer = {
    effects: set.mine.includes('effects'),
    montage: set.call.includes('capture'),
    people: set.call.includes('invite'),
    react: set.call.includes('react'),
    record: set.call.includes('record'),
    /* #19670 : le journal n'a de sens qu'avec les sous-titres — les couper le referme. */
    journal: joined && call.captionsMode !== 'off',
  };
  const shown = live ? layerOffered(layer, offer) : IDLE;
  const chrome = layerChrome(shown);
  /* Le Montage qui repart redescend par le bas avant de se démonter (C1.12) ; Effets se démonte à l'instant. */
  const held = useModeHold(chrome.mode, ['montage', 'effects']);
  const disposition = controlsDisposition({ participantCount: participantCountOf(call, layout), showsGroupGrid: layout === 'grid' });
  const rails = railRows(disposition, set, shown);
  const viewport = useCallViewport();
  const tileCorner = useStore(selfTileStore, (state) => selfTileCornerFor(state, call.callId ?? ''));
  const tileScale = useStore(selfTileStore, (state) => selfTileScaleFor(state, call.callId ?? ''));
  const swipe = useCallSwipeDown({
    root,
    allowed: live && swipeDownAllowed({ joined, layout, layerIdle: shown.kind === 'idle' }),
    canPip: shouldOfferPip(call, browserPipSupport()),
    reducedMotion: prefersReducedMotion(),
    onOutcome: (outcome) => {
      if (outcome === 'pip') requestCallPip();
      callActions.minimize();
    },
  });
  const { visibility, reveal: revealChrome } = useCallChrome({ scene: tapStowsChrome(call) && chrome.mode === null, root, swallowTap: swipe.swallowTap });
  const send = (event: CallLayerEvent) => {
    const next = nextLayer(shown, event);
    focusNext.current = focusTarget(shown, next);
    setLayer(next);
  };
  const { column, panels, reserve, reserveEnd, bleedEnd } = useJournalDock({ wide, available: live && offer.journal && chrome.mode === null, panel: chrome.panel, send });
  const nameOf = (userId: string): string | null => call.members[userId]?.name ?? null;
  const closeGlyph = <GlyphSvg glyph={CALL_VIEW_GLYPHS.x} size={20} />;
  const expanded = layerExpanded(shown);
  const pillPanel = chrome.panel !== null && panelInThePill(chrome.panel) ? chrome.panel : null;
  const grown = unfoldsPill(disposition, shown);

  /* Les icônes d'état se chargent au MONTAGE, avant `live` : un appel sortant qui sonne les a déjà, et le « micro coupé » du premier rendu connecté se peint avec l'écran, comme sur iOS (#24632). */
  useEffect(() => {
    void stateIconRow.load().catch(() => undefined);
    void peerAlerts.load().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!live) return undefined;
    void loadActions().catch(() => undefined);
    void loadRails().catch(() => undefined);
    void loadFloatingPill().catch(() => undefined);
    return whenIdle(prefetchCallChunks);
  }, [live]);

  useEffect(() => {
    if (expanded || grown) prefetchCallChunks();
  }, [expanded, grown]);

  /* Un appel sonne avant de se connecter : la grille d'un groupe (#17650), la vignette du coin d'un duo (#17982) arrivent pendant ce temps. */
  useEffect(() => {
    void (call.isGroup ? callGridView : duoCornerView).load().catch(() => undefined);
  }, [call.isGroup]);

  useEffect(() => {
    if (shown !== layer) setLayer(shown);
  }, [shown.kind, shown.kind === 'panel' ? shown.panel : shown.kind === 'mode' ? shown.mode : '']);

  useLayoutEffect(() => {
    const selector = focusNext.current;
    focusNext.current = null;
    if (selector !== null) root.current?.querySelector<HTMLElement>(selector)?.focus();
  });

  useEscapeFolds({ live, panelOpen: chrome.panel !== null, column, send });

  const hidden = visibility !== 'shown' || immersive;
  /* LES SOUS-TITRES VIVENT DANS LA PILULE (#17343, `call-pill-text.ts`) : au repos
     dans son verre, au-dessus de sa rangée de base ; (…) ouvert les garde
     (#24206), une option de la pilule ou le journal prennent leur place. Ils ne s'effacent JAMAIS
     avec les commandes, et UN SEUL verre les porte (G1.3, #17536) : la pilule
     rangée d'un toucher les garde dans son verre, qui perd sa rangée de base et se
     resserre autour d'eux. Seul un mode, qui n'a pas de pilule, les pose dans un
     verre à eux. */
  const text: CallPillText = live ? callPillText({ captionsOn: call.captionsMode !== 'off', layer: shown, chromeShown: !hidden, hasCaptionLines: call.captions.length > 0 }) : 'none';
  /* P9b (#17529) : le journal ouvert dans la pilule réduit l'avatar du duo audio en en-tête compact, nom et durée à côté ; rangé d'un toucher sur le fond (#17945), il lui rend ses 120 (P9). */
  /* #18488 : la HAUTEUR qui manque la compacte aussi — la pilule entière, (…) compris, doit tenir dans la fenêtre (`CallDuoAudioFit`, Android ; `CallAudioStageLayout.form`, iOS). La sonnerie, sans pilule, garde sa forme pleine. */
  const compactStage = audioStageCompact({ journalOpen: pillCompactsAudioStage(text), height: live ? viewport.height : 0 });
  const stageAvatar = audioAvatarSize({ compact: compactStage, height: viewport.height, joined });
  const lowAudio = live && layout === 'portrait' && isCompactHeight(viewport.height);
  const clock = statusKey === null ? <CallClock call={call} active={joined} /> : endedClock;
  /* P17.2, P17.13 : un appel VIDÉO qui sonne se lit dans l'ordre de la planche — la puce de verre « Appel vidéo entrant » (caméra), le nom, puis la puce « Activer le son » quand l'appelant s'écoute. */
  const videoRinging = phase === 'incoming' && call.media === 'video';
  const exposure = previewExposure(call);
  const status = (
    <span role="status" aria-live="polite">
      {statusKey === null ? null : t(statusKey)}
    </span>
  );
  const identity = (
    <div className={compactStage ? 'flex w-full items-center gap-3 px-6 text-start' : 'flex flex-col items-center gap-3 px-6 text-center'}>
      {videoRinging ? (
        <p className={`${STAGE_CHIP} inline-flex items-center gap-2 font-semibold`} data-call-status="" data-call-stage-label="">
          <GlyphSvg glyph={CALL_SCREEN_GLYPHS.videoCamera} size={14} />
          {status}
        </p>
      ) : null}
      {/* P17 (#16944) : la vidéo de l'appelant tient lieu de portrait pendant la sonnerie. */}
      {phase === 'incoming' && hasVideo(call.preview) ? null : (
        <span data-call-incoming-portrait="">
          <Portrait name={call.title} avatar={call.avatar} size={stageAvatar} pulse={phase === 'incoming' || phase === 'outgoing'} presenceKey={call.peerKey ?? undefined} tint={peerTint}>
            {peerTint === undefined ? null : <PeerSpeechRing color={peerTint} stream={joined ? (call.remoteStreams[call.peerKey ?? ''] ?? null) : null} />}
          </Portrait>
        </span>
      )}
      {/* Le nom et la durée : à côté de l'avatar réduit (P9b), en colonne ; sinon ils s'empilent sous lui, comme avant. */}
      <div className={compactStage ? 'flex min-w-0 flex-col gap-0.5' : 'contents'}>
      <h2 className={compactStage ? 'truncate text-[17px] font-semibold leading-tight' : 'text-[1.6rem] font-bold leading-tight'} style={{ color: INK }} data-call-stage-label="">
        {call.title}
      </h2>
      {phase === 'incoming' ? <CallIncomingNote call={call} language={language} /> : null}
      {phase === 'outgoing' && exposure !== 'nothing' ? (
        <p className={STAGE_CHIP} data-call-previewed="">
          {translate(language, PREVIEW_EXPOSURE_KEY[exposure], { name: call.title })}
        </p>
      ) : null}
      {videoRinging ? null : (
        <p className={compactStage ? 'text-mini tabular-nums' : 'text-body'} style={{ color: INK_2 }} data-call-status="" data-call-stage-label="">
          {status}
          {clock === null ? null : (
            <span data-call-duration="">
              {statusKey === null ? null : ' · '}
              <span className="sr-only">{translateCallControls(language, 'callControls.duration.a11y.label')} </span>
              {clock}
            </span>
          )}
        </p>
      )}
      {hintKey === null ? null : (
        <p className="text-mini" style={{ color: INK_2 }} data-call-status-hint="">
          {translateCallControls(language, hintKey)}
        </p>
      )}
      {videoRinging && call.preview !== null ? (
        <OptionalChunk>
          <CallPreviewSound language={language} kit={PREVIEW_KIT} audible={audible} onAudible={setAudible} />
        </OptionalChunk>
      ) : null}
      </div>
    </div>
  );

  const pillRow = live ? (
    <>
      <OptionalChunk>
        <CallStateIconRow call={call} layout={layout} language={language} />
      </OptionalChunk>
      <OptionalChunk>
        <CallPeerAlerts members={call.members} language={language} />
      </OptionalChunk>
    </>
  ) : null;

  const hasPlaque = useStore(callPlaqueStore, (state) => state.queue.length > 0);
  const present = usePresentBanners(call, live, liveFrame);
  const railsShown = rails.length > 0 && !hidden;
  /* L1.8 (#17965) : couchée, la pile se borne à 560 et se centre ; ma vignette du duo garde son coin à côté d'elle tant qu'elle y tient. */
  const tileAtRest = layout === 'video-duo' ? selfTileFootprint({ layout, cameraOn: selfCameraShown(call), swapped: selfFull, framed, immersive, corner: tileCorner, scale: tileScale, viewport, topInset: 0, bleed: bleedEnd, railsOpen: railsShown }) : null;
  const span = topBannerSpan({ window: viewport, safeHorizontal: 0, selfTile: topBannerNeighborOf(tileAtRest, viewport.width) });
  const bannerStack = live ? <CallTopBannerStack call={call} present={present} language={language} hidden={hidden} liveFrame={liveFrame} reserveEnd={reserveEnd} reserve={reserve} maxWidth={topBannerStackMaxWidth(span)} /> : null;
  const selfTopInset = span.keepsSelfTileBeside ? 0 : selfTileClearance(present);
  /* P11.1 : sur la grille d'un groupe, l'en-tête flotte sur les vignettes du haut ; à la une, en hauteur compacte ou sous un bandeau, la scène reste sous lui (L4, P14, L4.11). Les vignettes rejoignent leur nouvelle place en glissant ; l'en-tête flottant ne prend le doigt que sur ses boutons, et le menu de modération d'une vignette descend sous lui. */
  const groupTop = layout === 'grid' ? groupStageTop({ headerFloats: headerFloatsOverGroupStage({ isGrid: spotlight === null, isCompactHeight: isCompactHeight(viewport.height) }), hasBanners: orderedTopBanners(present).length > 0, isStageFullScreen: immersive }) : null;
  const headerFloats = groupTop === 'safe-area';
  useStageFlip(stageRef, groupTop ?? '');
  const self: SelfView = {
    topInset: selfTopInset,
    railsOpen: railsShown,
    full: selfFull,
    tileHidden: framed && !selfFull,
    onToggle: () => setSelfFull((full) => !full),
    zoom: chrome.selfZoom ? zoomControlIn(place) : null,
    /* La capsule du zoom en plein écran se pose au bord de début, centrée : quand le rail « mon image » y sort, elle se range derrière lui par une translation, jamais d'un saut (#17327). */
    column: (capsule) =>
      capsule === null ? null : (
        <div className="absolute left-3 top-1/2 z-10 -translate-y-1/2" data-call-stow="" aria-hidden={hidden ? true : undefined} data-call-self-column="">
          <div className={`transition-[translate] duration-300 motion-reduce:transition-none ${railsShown ? 'translate-x-[5.75rem] rtl:-translate-x-[5.75rem]' : ''}`}>{capsule}</div>
        </div>
      ),
    local,
  };
  const stage = (
    <CallStage
      call={call}
      layout={layout}
      language={language}
      choice={choice}
      onChoose={setChoice}
      fullScreen={fullScreen}
      onFullScreen={moveFullScreen}
      moderation={moderation}
      self={self}
      chromeVisible={visibility === 'shown'}
      onRevealChrome={revealChrome}
      bleedEnd={bleedEnd}
    />
  );

  const incomingControls = <CallIncomingAnswer call={call} language={language} onAccept={callActions.accept} onDecline={callActions.decline} onDeclineMessage={() => setDeclineOpen(true)} />;

  const endedView = (
    <OptionalChunk>
      <CallEndedControls call={call} language={language} />
    </OptionalChunk>
  );

  const overlayVideo = layout === 'video-duo' || layout === 'screen';
  const stowedWithCaptions = hidden && pillStaysWhenChromeStowed(text);
  /* Toujours montés : c'est `CallCaptionsSlot`, dans son chunk, qui les pose quand
     `visible` et les fait repartir en fondu sinon (#17406) — remplacés par une
     option, éteints, ou laissés seuls quand un mode a pris l'écran. Seuls, ils n'ont pas
     de « Journal » : sans pilule, il n'aurait nulle part où s'ouvrir (#17946,
     `opensJournal: false` d'iOS) ; leur pied garde la paire et le geste. */
  /* G1 (#18357) : « Journal » touché dans le verre d'une pilule rangée rend les contrôles, et le journal avec eux (`togglePanel` d'iOS : `opening(.journal)`, puis `showControls`). */
  const openJournalFromCaptions = () => {
    revealChrome();
    panels.toggle('journal');
  };
  const captionsOf = (slot: 'captions' | 'captionsAlone', visible: boolean): ReactNode => (
    <OptionalChunk>
      <CallCaptionsSlot slot={slot} shown={visible} call={call} language={language} colorOf={colorOf} onOpenJournal={joined && slot === 'captions' ? openJournalFromCaptions : undefined} showsFooter={slot !== 'captions' || !hasPlaque} />
    </OptionalChunk>
  );
  const standaloneCaptions = (): ReactNode => (
    <div className={`${PILL_TEXT_WIDTH_CLASS} relative z-10 mx-auto`} data-call-captions-band="">
      {captionsOf('captionsAlone', text === 'captionsAlone')}
    </div>
  );
  const panelOf = (open: CallPanelKind): ReactNode => {
    const base = {
      id: CALL_PANEL_ID[open],
      closeGlyph,
      language,
      Button: CallButton,
      onClose: () => send({ type: 'close' }),
      back: { label: translateCallControls(language, 'callControls.back'), onPress: () => send({ type: 'back' }) },
    };
    switch (open) {
      case 'react':
        return <CallReactionPalette {...base} />;
      case 'record':
        return <CallRecordChoice {...base} />;
      case 'journal':
        return <CallJournalPanel {...base} callId={call.callId ?? ''} captions={call.captions} notes={call.journalNotes ?? []} colorOf={colorOf} startedAt={call.connectedAt} listening={call.captionsMode !== 'off'} onListen={callActions.toggleCaptions} windowHeight={viewport.height} stage={layout === 'portrait' ? { avatar: stageAvatar, tight: lowAudio } : undefined} />;
      case 'people':
        /* Une feuille se referme sur le menu qu'elle recouvrait (G3.5, `backToMenu` d'iOS), pas sur la pilule de base. */
        return <CallPeopleSheet {...base} onClose={base.back.onPress} members={orderedMembers(call.members)} renderModeration={(member) => <CallModerationSlot member={member} language={language} moderation={moderation} />} />;
    }
  };
  const exitMode = () => {
    setLooksStart('face');
    send({ type: 'exit-mode' });
  };
  /* (+) ou une puce du Montage ouvre Effets sur le genre demandé : la barre et la pile d'effets sont les mêmes (#17903). */
  const openEffectsOn = (genre: EffectsCategory) => {
    setLooksStart(genre);
    send({ type: 'enter-mode', mode: 'effects' });
  };
  const mode =
    held.mode === 'effects' ? (
      <CallEffectsMode
        language={language}
        colorAvailable={support.color}
        blurAvailable={support.blur}
        preview={<StreamVideo stream={call.localStream} mirrored={selfPreviewMirrored(call)} className="size-full" videoRef={myPreview} />}
        selfVideo={() => myPreview.current}
        others={{ ...call, Portrait, colorOf: speakerColor }}
        captions={call.captions}
        onExit={exitMode}
        startOn={looksStart}
        hold={liveFrameHold(call, liveFrame)}
        onOpenFrames={offer.montage ? () => send({ type: 'enter-mode', mode: 'montage' }) : undefined}
        leaving={held.leaving}
        onGone={held.gone}
      />
    ) : held.mode === 'montage' ? (
      <CallMontageMode language={language} onExit={exitMode} stage={() => root.current} call={call} loadFrames={loadFrameStudio} hold={liveFrameHold(call, liveFrame)} leaving={held.leaving} onGone={held.gone} colorAvailable={support.color} blurAvailable={support.blur} onAddLook={offer.effects ? openEffectsOn : undefined} />
    ) : null;
  /* Le mode qui se charge, ou qui ne viendra pas : sa coquille garde « Fermer », car le mode range la pilule et ne doit jamais enfermer (#24632). */
  const modeShell = held.leaving ? null : <CallModePending label={t('call.close')} glyph={closeGlyph} onExit={exitMode} />;
  /* LE CHROME SE RANGE VERS SES BORDS, ET REVIENT PAR LE MÊME CHEMIN (G1.11, G2.8, #17406) : l'en-tête par le haut, la pilule par le bas, les bandeaux en fondu (`data-call-stow`, `call-motion.css`). Il ne retire JAMAIS le doigt à un bouton encore visible (#8735) : rangés d'un toucher, ils deviennent `invisible` à la FIN du mouvement, et reviennent d'un coup. Sous « Réduire les animations » : un fondu court, sans déplacement (`useStowFade`). */
  useStowFade(root, hidden);
  useViewMotion(root, motion);
  useStageMorph(audioStage, compactStage);
  usePublishChrome(hidden || chrome.mode !== null, bleedEnd);
  useFollowInline(stageRef, bleedEnd);
  useFollowInline(middleRow, bleedEnd);
  useFollowInline(controlsPlane, bleedEnd);

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={translate(language, 'call.a11y.screen', { name: call.title })}
      className={`fixed inset-0 z-[200] flex flex-col pb-safe pt-safe ${swipe.dragging ? '' : 'transition-transform duration-300 ease-out motion-reduce:transition-none'}`}
      style={{ background: BACKDROP, color: INK, ...(swipe.allowed ? { touchAction: 'none' } : {}), ...(swipe.offset === 0 ? {} : { transform: `translateY(${swipe.offset}px)` }) }}
      data-call-swipe-down={swipe.allowed ? (swipe.dragging ? 'dragging' : 'ready') : undefined}
      data-call-screen={phase}
      data-call-chrome={hidden ? 'hidden' : 'shown'}
      data-call-layer={shown.kind}
      data-call-journal-dock={column.shown ? 'column' : undefined}
      {...(motion?.leaving ? LEAVING : {})}
    >
      {call.preview === null ? null : (
        <OptionalChunk>
          <CallPreview stream={call.preview} language={language} kit={PREVIEW_KIT} audible={audible} onAudible={setAudible} soundInHeader={videoRinging} />
        </OptionalChunk>
      )}
      {overlayVideo ? (
        <div ref={stageRef} className="absolute inset-0" style={bleedEnd === 0 ? undefined : { insetInlineEnd: bleedEnd }} data-call-stage-surface="" {...reserve}>
          {stage}
        </div>
      ) : null}
      <CallLiveFrameSurfaceSlot shown={framed} state={liveFrame} bleed={bleedEnd} language={language} call={call} stage={() => stageRef.current} load={loadFrameStudio} />
      <CallControlFeedbackSlot language={language} nameOf={nameOf} live={live} />
      <div className={`relative flex min-h-0 flex-1 flex-col ${lowAudio ? 'gap-2' : 'gap-4'}`}>
        <HeldSwap value={chrome.header ? true : null} shape="top" className={headerFloats ? 'pointer-events-none absolute inset-x-0 top-2 z-20 [&_button]:pointer-events-auto' : 'relative z-20'} data-call-stow="top" aria-hidden={hidden ? true : undefined} data-call-plane="" data-call-header-slot="" {...(headerFloats ? { 'data-call-header-floats': '' } : {})}>
          {() => <CallScreenHeader call={call} language={language} joined={joined} prominent={sharedScreenShown} />}
        </HeldSwap>
        {bannerStack}
        {layout === 'grid' ? (
          <>
            {chrome.mode !== null ? null : (
              <div className={headerFloats ? 'pointer-events-none absolute inset-x-0 top-[3.75rem] z-20' : undefined} data-call-stow="top" style={{ '--stow-clearance': '3.75rem' } as CSSProperties} aria-hidden={hidden ? true : undefined}>
                {pillRow}
              </div>
            )}
            <div ref={stageRef} className={`flex min-h-[140px] flex-1 flex-col ${headerFloats ? '[&_[data-call-tile-menu]]:top-14' : ''}`} style={reserveEnd} data-call-stage-surface="" data-call-stage-top={groupTop ?? undefined} {...reserve}>
              {stage}
            </div>
          </>
        ) : overlayVideo ? (
          <div ref={middleRow} className={`flex flex-col items-center gap-2 px-6 ${chrome.mode === null ? '' : 'invisible'}`} data-call-stow="" style={reserveEnd} aria-hidden={hidden || chrome.mode !== null ? true : undefined} {...reserve}>
            {sharer === null ? null : (
              <span className="glass-call-prominent rounded-full px-3 py-1 text-mini" role="status" data-call-screen-banner="">
                {translate(language, 'call.screen.peerSharing', {
                  name: sharer.name,
                })}
              </span>
            )}
            {pillRow}
          </div>
        ) : (
          <div ref={audioStage} className={`flex min-h-0 flex-1 flex-col items-center gap-5 ${compactStage ? 'justify-start' : videoRinging ? 'justify-start pt-12' : 'justify-center'}`} data-call-audio-stage={compactStage ? 'compact' : 'full'}>
            {identity}
            {pillRow}
          </div>
        )}
        {overlayVideo ? <div className="flex-1" /> : null}
        {live ? (
          <div ref={controlsPlane} className={`relative z-20 flex flex-col gap-3 ${lowAudio ? 'pb-2' : 'pb-6'} ${mode === null ? '' : 'min-h-0 [@media(max-height:480px)]:pb-2'}`} style={reserveEnd} data-call-plane="" {...reserve}>
            {mode !== null && text === 'captionsAlone' ? standaloneCaptions() : null}
            <HeldSwap value={chrome.mode === null ? true : null} shape="bottom" appear={rang.current} className="flex flex-col gap-3" {...(stowedWithCaptions ? {} : { 'data-call-stow': 'bottom' })} aria-hidden={hidden && !stowedWithCaptions ? true : undefined} data-call-controls="">
              {() => (
                <>
                  {phase === 'outgoing' && !call.isGroup ? <CallPreviewConsentToggles call={call} language={language} /> : null}
                  <CallControlPill
                    call={call}
                    language={language}
                    rows={pillRows(disposition, set, shown)}
                    expanded={expanded}
                    captioned={captionsBaseRow(shown)}
                    grown={grown}
                    onToggle={() => send({ type: 'toggle-menu' })}
                    prominent={sharedScreenShown}
                    text={text}
                    captions={captionsOf('captions', text === 'captions' || stowedWithCaptions)}
                    panels={panels}
                    kit={ROWS_KIT}
                    panel={pillPanel === null ? null : <OptionalChunk>{panelOf(pillPanel)}</OptionalChunk>}
                    stowed={stowedWithCaptions}
                  />
                </>
              )}
            </HeldSwap>
            {mode === null ? null : <OptionalChunk fallback={modeShell} failed={modeShell}>{mode}</OptionalChunk>}
          </div>
        ) : (
          <div className="pb-6">
            <HeldSwap key={phase} value={phase} shape="bottom" appear data-call-phase-controls="">
              {(held) => (held === 'incoming' ? incomingControls : endedView)}
            </HeldSwap>
          </div>
        )}
        {live && chrome.mode === null ? (
          <OptionalChunk>
            <CallRails
              call={call}
              rails={railsBySide(rails)}
              open={railsShown}
              language={language}
              panels={panels}
              kit={ROWS_KIT}
              Rail={CallActionRail}
              viewport={viewport}
              inset={bleedEnd}
              tile={selfTileFootprint({ layout, cameraOn: selfCameraShown(call), swapped: selfFull, framed, immersive, corner: tileCorner, scale: tileScale, viewport, topInset: selfTopInset, bleed: bleedEnd, railsOpen: railsShown })}
            />
          </OptionalChunk>
        ) : null}
        <HeldSwap value={column.shown ? true : null} shape="end" className="glass-call-prominent absolute z-30 flex flex-col rounded-[28px] p-2 text-on-media" style={JOURNAL_COLUMN_PLACE} data-call-journal-column="" data-call-chrome-keep="">
          {() => (
            <OptionalChunk>
              <CallJournalInColumn id={CALL_PANEL_ID.journal} callId={call.callId ?? ''} language={language} onClose={column.close} captions={call.captions} notes={call.journalNotes ?? []} colorOf={colorOf} startedAt={call.connectedAt} listening={call.captionsMode !== 'off'} onListen={callActions.toggleCaptions} />
            </OptionalChunk>
          )}
        </HeldSwap>
        {chrome.panel !== null && !panelInThePill(chrome.panel) ? <OptionalChunk>{panelOf(chrome.panel)}</OptionalChunk> : null}
        {declineLayer.value === null ? null : (
          <OptionalChunk>
            <CallDeclineSheet call={call} language={language} onClose={() => setDeclineOpen(false)} leaving={declineLayer.leaving} />
          </OptionalChunk>
        )}
      </div>
    </div>
  );
}
